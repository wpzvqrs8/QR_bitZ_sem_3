import asyncio, hashlib, os, secrets, sqlite3, time
from contextlib import asynccontextmanager
from fastapi import APIRouter, Header, HTTPException, Request, Response

DB = os.environ.get("QRBITZ_DB", "qrbitz.db")                      # a path you control; free hosts wipe it on restart
MAX_FILE = int(os.environ.get("QRBITZ_MAX_MB", "50")) * 2**20       # one transfer
MAX_ALL = int(os.environ.get("QRBITZ_MAX_TOTAL_MB", "500")) * 2**20  # everything stored at once
TTL, TTL_MAX = 30 * 60, 2 * 3600                                    # idle lifetime, absolute lifetime
CHUNK_MAX = 300 * 1024                                              # 256 KB of data + 16 byte GCM tag + slack
SCHEMA = """
CREATE TABLE IF NOT EXISTS transfers(id TEXT PRIMARY KEY, created REAL, expires REAL, n_chunks INT, chunk_size INT,
  total_bytes INT, complete INT DEFAULT 0, token_hash TEXT);
CREATE TABLE IF NOT EXISTS chunks(transfer_id TEXT, idx INT, data BLOB, sha256 TEXT, PRIMARY KEY(transfer_id, idx));
CREATE TABLE IF NOT EXISTS stats(day TEXT, mode TEXT, transfers INT, bytes INT, PRIMARY KEY(day, mode));
"""                                                                 # stats holds counts only: no names, no IPs

def db() -> sqlite3.Connection:
    """One short-lived connection per request; WAL lets readers and the writer work together."""
    con = sqlite3.connect(DB, timeout=10)
    con.execute("PRAGMA journal_mode=WAL")
    return con

def init() -> None:
    """Create the tables on start-up."""
    with db() as con:
        con.executescript(SCHEMA)

def cleanup() -> int:
    """Delete expired transfers and their chunks. Returns how many transfers were removed."""
    with db() as con:
        old = [r[0] for r in con.execute("SELECT id FROM transfers WHERE expires < ?", (time.time(),))]
        for t in old:
            con.execute("DELETE FROM chunks WHERE transfer_id=?", (t,))
            con.execute("DELETE FROM transfers WHERE id=?", (t,))
    return len(old)

def live(con: sqlite3.Connection, tid: str) -> tuple:
    """The transfer row, or HTTP 404 if it never existed or has expired (the client shows 'expired')."""
    row = con.execute("SELECT n_chunks, chunk_size, total_bytes, complete, token_hash, created, expires FROM transfers WHERE id=?", (tid,)).fetchone()
    if not row or row[6] < time.time():
        raise HTTPException(404, "transfer expired or unknown")
    return row

def check_token(row: tuple, token: str) -> None:
    """Only the uploader (who holds the token) may write or delete."""
    if not secrets.compare_digest(hashlib.sha256(token.encode()).hexdigest(), row[4]):
        raise HTTPException(403, "bad upload token")

def touch(con: sqlite3.Connection, tid: str, row: tuple) -> None:
    """Activity extends the life of a transfer, up to TTL_MAX after creation."""
    con.execute("UPDATE transfers SET expires=? WHERE id=?", (min(time.time() + TTL, row[5] + TTL_MAX), tid))

def bump(con: sqlite3.Connection, mode: str, nbytes: int) -> None:
    """Add one finished transfer to today's anonymous counters ('qr' or 'relay'). Counts and bytes only."""
    con.execute("INSERT INTO stats VALUES(?,?,1,?) ON CONFLICT(day, mode) DO UPDATE SET transfers=transfers+1, bytes=bytes+?",
                (time.strftime("%Y-%m-%d"), mode, nbytes, nbytes))

hits: dict[str, list[float]] = {}                                   # tiny per-IP limiter, in memory only

def limit(ip: str, n: int = 30) -> None:
    """Allow n new transfers per IP per hour."""
    now = time.time(); hits[ip] = [t for t in hits.get(ip, []) if now - t < 3600]
    if len(hits[ip]) >= n: raise HTTPException(429, "too many transfers, try later")
    hits[ip].append(now)

@asynccontextmanager
async def lifespan(app):
    """Start the database and a once-a-minute cleaner."""
    init()
    async def loop():
        while True:
            await asyncio.sleep(60); cleanup()
    task = asyncio.create_task(loop())
    yield
    task.cancel()

router = APIRouter(prefix="/api")

@router.post("/t")
async def create(req: Request):
    """Start a transfer: the client says how many encrypted chunks (n_chunks) it will send, plus one for the info chunk."""
    body = await req.json(); limit(req.client.host)
    n, size, total = int(body["n_chunks"]), int(body["chunk_size"]), int(body["total_bytes"])
    if not (0 < n <= 4096 and 0 < total <= MAX_FILE): raise HTTPException(413, f"limit is {MAX_FILE >> 20} MB")
    tid, token, now = secrets.token_urlsafe(12), secrets.token_urlsafe(16), time.time()
    with db() as con:
        used = con.execute("SELECT COALESCE(SUM(total_bytes),0) FROM transfers").fetchone()[0]
        if used + total > MAX_ALL: raise HTTPException(503, "server is full, try again in a few minutes")
        con.execute("INSERT INTO transfers VALUES(?,?,?,?,?,?,0,?)",
                    (tid, now, now + TTL, n, size, total, hashlib.sha256(token.encode()).hexdigest()))
    return {"id": tid, "upload_token": token, "expires_in": TTL}

@router.put("/t/{tid}/chunks/{idx}")
async def put_chunk(tid: str, idx: int, req: Request, x_upload_token: str = Header()):
    """Store one encrypted chunk. Sending the same index again just replaces it, so retries are safe."""
    data = await req.body()
    if len(data) > CHUNK_MAX: raise HTTPException(413, "chunk too large")
    with db() as con:
        row = live(con, tid); check_token(row, x_upload_token)
        if not 0 <= idx <= row[0]: raise HTTPException(400, "bad chunk index")     # n_chunks itself is the info chunk
        con.execute("INSERT OR REPLACE INTO chunks VALUES(?,?,?,?)", (tid, idx, data, hashlib.sha256(data).hexdigest()))
        touch(con, tid, row)
    return {"ok": True}

@router.get("/t/{tid}/have")
async def have(tid: str, x_upload_token: str = Header()):
    """Which chunks are already stored. The uploader asks this after a dropped connection."""
    with db() as con:
        row = live(con, tid); check_token(row, x_upload_token)
        return {"have": [r[0] for r in con.execute("SELECT idx FROM chunks WHERE transfer_id=? ORDER BY idx", (tid,))]}

@router.post("/t/{tid}/complete")
async def complete(tid: str, x_upload_token: str = Header()):
    """Seal the transfer once every chunk is stored; the phone can only download after this."""
    with db() as con:
        row = live(con, tid); check_token(row, x_upload_token)
        got = {r[0] for r in con.execute("SELECT idx FROM chunks WHERE transfer_id=?", (tid,))}
        missing = sorted(set(range(row[0] + 1)) - got)
        if missing: raise HTTPException(409, {"missing": missing[:50]})
        con.execute("UPDATE transfers SET complete=1 WHERE id=?", (tid,)); touch(con, tid, row)
        bump(con, "relay", row[2])
    return {"ok": True}

@router.get("/t/{tid}")
async def manifest(tid: str):
    """What the phone needs first: chunk count and the SHA-256 of every encrypted chunk."""
    with db() as con:
        row = live(con, tid)
        if not row[3]: raise HTTPException(425, "sender is still uploading")
        hashes = [r[0] for r in con.execute("SELECT sha256 FROM chunks WHERE transfer_id=? ORDER BY idx", (tid,))]
        touch(con, tid, row)
    return {"n_chunks": row[0], "chunk_size": row[1], "total_bytes": row[2], "hashes": hashes}

@router.get("/t/{tid}/chunks/{idx}")
async def get_chunk(tid: str, idx: int):
    """Send one encrypted chunk with its hash in a header so the phone can verify before saving it."""
    with db() as con:
        row = live(con, tid)
        c = con.execute("SELECT data, sha256 FROM chunks WHERE transfer_id=? AND idx=?", (tid, idx)).fetchone()
        if not c: raise HTTPException(404, "no such chunk")
        touch(con, tid, row)
    return Response(c[0], media_type="application/octet-stream", headers={"X-Chunk-Sha256": c[1]})

@router.post("/t/{tid}/done")
async def done(tid: str):
    """The phone has everything and has verified it: delete the ciphertext now."""
    with db() as con:
        con.execute("DELETE FROM chunks WHERE transfer_id=?", (tid,)); con.execute("DELETE FROM transfers WHERE id=?", (tid,))
    return {"ok": True}

@router.get("/stats")
async def stats():
    """Anonymous totals per day and mode. Nothing here can identify a person or a file."""
    with db() as con:
        return [{"day": d, "mode": m, "transfers": t, "bytes": b} for d, m, t, b in con.execute("SELECT * FROM stats ORDER BY day DESC LIMIT 30")]
