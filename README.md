# QR-BitZ

Dual-mode code transfer from a lab computer to a phone with no login and no user data.

- **Mode A (QR stream, up to 5 MiB):** packs and compresses repetitive student code with a per-stack zlib preset dictionary, encodes chunks with an LT fountain code + CRC32 + Base45, and streams looping QR frames. Decodes completely offline on the phone after first load.
- **Mode B (network relay, 5 MiB to 50 MiB):** packs an uncompressed zip in the browser, encrypts every 256 KB chunk with AES-256-GCM before upload, stores only ciphertext and SHA-256 hashes in SQLite (WAL), and resumes interrupted downloads from IndexedDB. The key stays in the URL `#fragment`, never sent to the server.

## Quick start

```bash
cd qr-bitz
pip install fastapi uvicorn python-multipart pytest httpx matplotlib
python -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000 --no-access-log
```

Open `http://127.0.0.1:8000` (sender) and `http://127.0.0.1:8000/receive.html` (receiver). Camera access and Web Crypto require `localhost` or HTTPS.

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `QRBITZ_DB` | `qrbitz.db` | SQLite database file path |
| `QRBITZ_MAX_MB` | `50` | Maximum Mode B transfer size (MiB) |
| `QRBITZ_MAX_TOTAL_MB` | `500` | Maximum combined ciphertext stored on disk (MiB) |
| `QRBITZ_ORIGINS` | empty | Optional comma-separated CORS origins for split hosting |

## Mode A wire protocol

```
files -> container -> zlib (+ stack dict) -> K blocks of B bytes -> LT fountain -> header+CRC -> Base45 -> QR (alphanumeric)
```

| Bytes | Field |
|---|---|
| 0 | flags: bits 0–2 = dictionary id (`0` none, `1` web, `2` py, `3` java, `4` mern), bit 7 = info packet |
| 1–2 | `sid` (random session id) |
| 3–4 | `K` (number of blocks) |
| 5–8 | compressed stream byte length |
| 9–12 | `seed` (`0xFFFFFFFF` for info packets) |
| 13 | `degree` (`0` for info packets) |
| 14… | payload (`B` bytes) |
| last 4 | CRC32 of everything before it |

Info packets (`{"n": name, "s": orig, "k": K, "b": B, "d": dict_id}`, zero-padded) are inserted before packet 0 and after every 25 data packets so the receiver shows the filename even when joining mid-loop.

## Privacy

- **Mode A:** the server receives the upload once in memory, returns the encoded packets, and discards the file. Only anonymous daily counters (`day`, `mode`, `transfers`, `bytes`) are stored. Access logging is disabled with `--no-access-log`.
- **Mode B:** every chunk is encrypted with AES-256-GCM in the sender browser before upload, with the chunk index bound in both the IV and authenticated data. The decryption key lives only in `#t=<id>&k=<key>`. `Referrer-Policy: no-referrer` is sent on all responses. Ciphertext is deleted immediately on `POST /api/t/{id}/done`, after 30 minutes of inactivity, or at most 2 hours after creation.

## Free hosting note

On free tiers (such as Render) the ephemeral disk wipes on restart and idle instances sleep. Set `QRBITZ_DB` to a writable path (or attach a persistent disk for crash-safe persistence), open the sender page a couple of minutes before a demo so `/health` wakes it, and keep the friendly expired state in mind.

## Dictionaries and benchmark

Seed corpora live in `backend/dicts/corpus/{web,py,java,mern}/`. Add real lab files to improve compression on unseen projects:

```bash
python backend/dicts/build_dict.py
python backend/benchmark.py
```

The encoder uses a dictionary only when it is at least 5% smaller than plain zlib. The small seeded corpus shows large savings on tiny matching boilerplate files; gains narrow on large files.

## Tests

```bash
python -m pytest backend/tests -v
node tests/protocol.test.mjs
# With uvicorn running against QRBITZ_DB=backend/test_e2e.db:
QRBITZ_TEST_URL=http://127.0.0.1:8765 QRBITZ_TEST_DB=backend/test_e2e.db node tests/relay_e2e.mjs
```

## Demo script (4 minutes)

1. Show `python backend/benchmark.py` table and `backend/benchmark.png`.
2. Drop a project folder containing `node_modules` or `__pycache__` to show the skipped-file summary and clean size guard.
3. Mode A: start streaming, scan with a phone, watch the punched card fill. Cover the screen for 2 seconds and let the fountain code finish anyway.
4. Show the checksum swipe, preview, download, and zero network requests during scanning.
5. Drop a file over 5 MiB: the ticket flips to Network relay automatically. Scan the link QR, toggle phone Wi-Fi off mid-download and back on to resume with only missing chunks fetched.
6. Inspect `qrbitz.db`: only unreadable ciphertext blobs and anonymous daily counters.
