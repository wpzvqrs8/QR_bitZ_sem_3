"""Tests for the Mode B encrypted chunk relay API (tokens, manifest 425, 409, 413, idempotency, done, expiry)."""

import os
import sys
import tempfile
import time

from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import relay


def make_relay_client() -> TestClient:
    """Create a TestClient backed by a fresh temporary SQLite file."""
    tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    tmp.close()
    relay.DB = tmp.name
    relay.hits.clear()
    relay.init()
    app = FastAPI()
    app.include_router(relay.router)
    return TestClient(app)


def test_relay_full_lifecycle_and_guards():
    """Covers 403 bad token, 425 before complete, 409 missing chunks, 413 cap, idempotency, and /done cleanup."""
    client = make_relay_client()

    # Over size cap (50 MiB default) -> 413
    r_big = client.post("/api/t", json={"n_chunks": 2, "chunk_size": 262144, "total_bytes": relay.MAX_FILE + 1})
    assert r_big.status_code == 413

    # Create valid 2-chunk transfer (indices 0, 1 + info chunk 2)
    r = client.post("/api/t", json={"n_chunks": 2, "chunk_size": 262144, "total_bytes": 500})
    assert r.status_code == 200
    tid, tok = r.json()["id"], r.json()["upload_token"]
    hdr = {"X-Upload-Token": tok}

    # Wrong token -> 403
    bad = client.put(f"/api/t/{tid}/chunks/0", content=b"abc", headers={"X-Upload-Token": "wrong"})
    assert bad.status_code == 403

    # Manifest before complete -> 425
    assert client.get(f"/api/t/{tid}").status_code == 425

    # Upload chunks 0 and 1, re-send chunk 0 idempotently
    assert client.put(f"/api/t/{tid}/chunks/0", content=b"chunk0", headers=hdr).status_code == 200
    assert client.put(f"/api/t/{tid}/chunks/0", content=b"chunk0-v2", headers=hdr).status_code == 200
    assert client.put(f"/api/t/{tid}/chunks/1", content=b"chunk1", headers=hdr).status_code == 200
    assert client.get(f"/api/t/{tid}/have", headers=hdr).json()["have"] == [0, 1]

    # Complete while info chunk 2 is missing -> 409
    r_miss = client.post(f"/api/t/{tid}/complete", headers=hdr)
    assert r_miss.status_code == 409
    assert 2 in r_miss.json()["detail"]["missing"]

    # Upload info chunk 2 and seal
    assert client.put(f"/api/t/{tid}/chunks/2", content=b"info", headers=hdr).status_code == 200
    assert client.post(f"/api/t/{tid}/complete", headers=hdr).status_code == 200

    # Manifest and chunk retrieval return hashes
    m = client.get(f"/api/t/{tid}")
    assert m.status_code == 200
    assert len(m.json()["hashes"]) == 3
    c0 = client.get(f"/api/t/{tid}/chunks/0")
    assert c0.status_code == 200
    assert c0.content == b"chunk0-v2"
    assert c0.headers["x-chunk-sha256"] == m.json()["hashes"][0]

    # /done deletes rows immediately
    assert client.post(f"/api/t/{tid}/done").status_code == 200
    assert client.get(f"/api/t/{tid}").status_code == 404
    with relay.db() as con:
        assert con.execute("SELECT COUNT(*) FROM chunks WHERE transfer_id=?", (tid,)).fetchone()[0] == 0


def test_relay_expiry_and_cleanup():
    """Expired transfers return 404 and cleanup() deletes both transfer and chunk rows."""
    client = make_relay_client()
    r = client.post("/api/t", json={"n_chunks": 1, "chunk_size": 262144, "total_bytes": 100})
    tid, tok = r.json()["id"], r.json()["upload_token"]
    hdr = {"X-Upload-Token": tok}
    assert client.put(f"/api/t/{tid}/chunks/0", content=b"x", headers=hdr).status_code == 200
    assert client.put(f"/api/t/{tid}/chunks/1", content=b"y", headers=hdr).status_code == 200
    with relay.db() as con:
        con.execute("UPDATE transfers SET expires=? WHERE id=?", (time.time() - 5, tid))
    assert client.get(f"/api/t/{tid}").status_code == 404
    removed = relay.cleanup()
    assert removed == 1
    with relay.db() as con:
        assert con.execute("SELECT COUNT(*) FROM chunks WHERE transfer_id=?", (tid,)).fetchone()[0] == 0
