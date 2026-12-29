import asyncio, hashlib, os, secrets, sqlite3, time
from contextlib import asynccontextmanager
from fastapi import APIRouter, Header, HTTPException, Request, Response

DB = os.environ.get("QRBITZ_DB", "qrbitz.db")                      # a path you control; free hosts wipe it on restart
MAX_FILE = int(os.environ.get("QRBITZ_MAX_MB", "50")) * 2**20       # one transfer
MAX_ALL = int(os.environ.get("QRBITZ_MAX_TOTAL_MB", "500")) * 2**20  # everything stored at once
TTL, TTL_MAX = 10 * 60, 10 * 60                                     # strict 10-minute lifetime for Cloud Transfer
CHUNK_MAX = 300 * 1024                                              # 256 KB of data + 16 byte GCM tag + slack
CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"                     # unambiguous 6-char alphanumeric share code
SCHEMA = """
CREATE TABLE IF NOT EXISTS transfers(id TEXT PRIMARY KEY, created REAL, expires REAL, n_chunks INT, chunk_size INT,
  total_bytes INT, complete INT DEFAULT 0, token_hash TEXT, code TEXT UNIQUE, multi_use INT DEFAULT 0, share_key TEXT);
CREATE TABLE IF NOT EXISTS chunks(transfer_id TEXT, idx INT, data BLOB, sha256 TEXT, PRIMARY KEY(transfer_id, idx));
CREATE TABLE IF NOT EXISTS stats(day TEXT, mode TEXT, transfers INT, bytes INT, PRIMARY KEY(day, mode));
CREATE INDEX IF NOT EXISTS idx_transfers_expires ON transfers(expires);
"""                                                                 # stats holds counts only: no names, no IPs

def db() -> sqlite3.Connection:
    """One short-lived connection per request; WAL lets readers and the writer work together."""
    con = sqlite3.connect(DB, timeout=10)
    con.execute("PRAGMA journal_mode=WAL")
    return con

def init() -> None:
    """Create tables and safely add new columns if upgrading an existing database."""
    with db() as con:
        con.executescript(SCHEMA)
        cols = {r[1] for r in con.execute("PRAGMA table_info(transfers)")}
        for col, ddl in (("code", "TEXT"), ("multi_use", "INT DEFAULT 0"), ("share_key", "TEXT")):
            if col not in cols:
                con.execute(f"ALTER TABLE transfers ADD COLUMN {col} {ddl}")

def cleanup() -> int:
    """Delete expired transfers and their chunks immediately (also runs on startup and wake-up requests)."""
    with db() as con:
        old = [r[0] for r in con.execute("SELECT id FROM transfers WHERE expires < ?", (time.time(),))]
        for t in old:
            con.execute("DELETE FROM chunks WHERE transfer_id=?", (t,))
            con.execute("DELETE FROM transfers WHERE id=?", (t,))
    return len(old)

def new_code(con: sqlite3.Connection) -> str:
    """Generate a unique 6-character uppercase alphanumeric share code."""
    for _ in range(20):
        code = "".join(secrets.choice(CODE_CHARS) for _ in range(6))
        if not con.execute("SELECT 1 FROM transfers WHERE code=?", (code,)).fetchone():
            return code
    raise HTTPException(503, "could not allocate share code, try again")

def live(con: sqlite3.Connection, tid: str) -> tuple:
    """The transfer row, or HTTP 404 if unknown or expired (deletes expired row on sight)."""
    row = con.execute(
        "SELECT n_chunks, chunk_size, total_bytes, complete, token_hash, created, expires, code, multi_use, share_key "
        "FROM transfers WHERE id=?", (tid,)
    ).fetchone()
    if not row:
        raise HTTPException(404, "transfer expired or unknown")
    if row[6] < time.time():
        con.execute("DELETE FROM chunks WHERE transfer_id=?", (tid,))
        con.execute("DELETE FROM transfers WHERE id=?", (tid,))
        raise HTTPException(404, "transfer expired or unknown")
    return row

def check_token(row: tuple, token: str) -> None:
    """Only the uploader (who holds the token) may write or seal chunks."""
    if not secrets.compare_digest(hashlib.sha256(token.encode()).hexdigest(), row[4]):
        raise HTTPException(403, "bad upload token")

def touch(con: sqlite3.Connection, tid: str, row: tuple) -> None:
    """Keep expiry capped at TTL_MAX (10 minutes from creation)."""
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
    """Initialize DB, purge anything expired while paused, and start the once-a-minute cleaner."""
    init()
    cleanup()
    async def loop():
        while True:
            await asyncio.sleep(60); cleanup()
    task = asyncio.create_task(loop())
    yield
    task.cancel()

router = APIRouter(prefix="/api")

@router.post("/t")
async def create(req: Request):
    """Start a 10-minute Cloud Transfer slot with a 6-char share code and single/multi-device flag."""
    cleanup()
    body = await req.json(); limit(req.client.host)
    n, size, total = int(body["n_chunks"]), int(body["chunk_size"]), int(body["total_bytes"])
    multi_use = 1 if body.get("multi_use") else 0
    share_key = body.get("share_key")
    if share_key is not None:
        share_key = str(share_key).strip()[:128] or None
    if not (0 < n <= 4096 and 0 < total <= MAX_FILE): raise HTTPException(413, f"limit is {MAX_FILE >> 20} MB")
    tid, token, now = secrets.token_urlsafe(12), secrets.token_urlsafe(16), time.time()
    expires = now + TTL
    with db() as con:
        used = con.execute("SELECT COALESCE(SUM(total_bytes),0) FROM transfers").fetchone()[0]
        if used + total > MAX_ALL: raise HTTPException(503, "server is full, try again in a few minutes")
        code = new_code(con)
        con.execute("INSERT INTO transfers(id,created,expires,n_chunks,chunk_size,total_bytes,complete,token_hash,code,multi_use,share_key) "
                    "VALUES(?,?,?,?,?,?,0,?,?,?,?)",
                    (tid, now, expires, n, size, total, hashlib.sha256(token.encode()).hexdigest(), code, multi_use, share_key))
    return {"id": tid, "code": code, "upload_token": token, "expires_in": TTL, "expires_at": expires, "multi_use": bool(multi_use)}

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
    """Seal the transfer once every chunk is stored; receivers can only download after this."""
    with db() as con:
        row = live(con, tid); check_token(row, x_upload_token)
        got = {r[0] for r in con.execute("SELECT idx FROM chunks WHERE transfer_id=?", (tid,))}
        missing = sorted(set(range(row[0] + 1)) - got)
        if missing: raise HTTPException(409, {"missing": missing[:50]})
        con.execute("UPDATE transfers SET complete=1 WHERE id=?", (tid,)); touch(con, tid, row)
        bump(con, "relay", row[2])
    return {"ok": True, "code": row[7], "expires_at": row[6]}

@router.get("/code/{code}")
async def lookup_code(code: str):
    """Resolve a 6-character share code to its active transfer id and key (if still valid)."""
    cleanup()
    clean = code.strip().upper()
    if len(clean) != 6 or not clean.isalnum():
        raise HTTPException(400, "enter a valid 6-character code")
    with db() as con:
        row = con.execute("SELECT id, complete, expires, multi_use, share_key FROM transfers WHERE code=?", (clean,)).fetchone()
        if not row:
            raise HTTPException(404, "code not found, expired, or already claimed")
        tid, complete_flag, expires, multi_use, share_key = row
        if expires < time.time():
            con.execute("DELETE FROM chunks WHERE transfer_id=?", (tid,))
            con.execute("DELETE FROM transfers WHERE id=?", (tid,))
            raise HTTPException(404, "code expired")
        if not complete_flag:
            raise HTTPException(425, "sender is still uploading")
        if not share_key:
            raise HTTPException(404, "code has no direct key; scan the QR link instead")
    return {"id": tid, "key": share_key, "multi_use": bool(multi_use), "expires_at": expires, "remaining_sec": max(0, int(expires - time.time()))}

@router.get("/t/{tid}")
async def manifest(tid: str):
    """What the receiver needs first: chunk count, SHA-256 hashes, expiry, and multi-device flag."""
    cleanup()
    with db() as con:
        row = live(con, tid)
        if not row[3]: raise HTTPException(425, "sender is still uploading")
        hashes = [r[0] for r in con.execute("SELECT sha256 FROM chunks WHERE transfer_id=? ORDER BY idx", (tid,))]
        touch(con, tid, row)
    return {
        "n_chunks": row[0], "chunk_size": row[1], "total_bytes": row[2], "hashes": hashes,
        "multi_use": bool(row[8]), "expires_at": row[6], "remaining_sec": max(0, int(row[6] - time.time())),
    }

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
    """After verified download: delete immediately for single-device transfers, or keep until expiry for multi-device."""
    with db() as con:
        row = con.execute("SELECT multi_use FROM transfers WHERE id=?", (tid,)).fetchone()
        if row and row[0]:
            return {"ok": True, "deleted": False, "multi_use": True}
        con.execute("DELETE FROM chunks WHERE transfer_id=?", (tid,))
        con.execute("DELETE FROM transfers WHERE id=?", (tid,))
    return {"ok": True, "deleted": True, "multi_use": False}

@router.get("/stats")
async def stats():
    """Anonymous totals per day and mode. Nothing here can identify a person or a file."""
    with db() as con:
        return [{"day": d, "mode": m, "transfers": t, "bytes": b} for d, m, t, b in con.execute("SELECT * FROM stats ORDER BY day DESC LIMIT 30")]
