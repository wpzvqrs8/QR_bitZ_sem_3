"""Tests for packer.py, dictionary selection, /api/encode limits, traversal, and .ipynb stripping."""

import io
import json
import os
import sys
import tempfile
import time
import zlib

from fastapi import FastAPI
from fastapi.testclient import TestClient

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
import encode, packer, relay


def make_test_app() -> TestClient:
    """Create a FastAPI TestClient using an isolated temporary SQLite DB."""
    tmp = tempfile.NamedTemporaryFile(suffix=".db", delete=False)
    tmp.close()
    relay.DB = tmp.name
    relay.init()
    app = FastAPI()
    app.include_router(encode.router)
    app.include_router(relay.router)
    return TestClient(app)


def test_keep_cases():
    """Junk folders/files are rejected while similarly named real files are kept."""
    assert not packer.keep("app/node_modules/pkg/index.js")
    assert not packer.keep(".git/config")
    assert not packer.keep("src/__pycache__/a.pyc")
    assert not packer.keep("dir/foo.pyc")
    assert not packer.keep("sub/.DS_Store")
    assert not packer.keep("dist/bundle.js")
    assert not packer.keep("build/output.css")
    assert not packer.keep(".ipynb_checkpoints/lab-checkpoint.ipynb")
    assert packer.keep("src/distance.py")
    assert packer.keep("web/index.html")
    assert packer.keep("src/builder.js")


def test_detect_stack():
    """Stack detection matches extension majority and detects MERN projects."""
    assert packer.detect_stack(["a.py", "b.ipynb"]) == "py"
    assert packer.detect_stack(["index.html", "app.js", "styles.css"]) == "web"
    assert packer.detect_stack(["package.json", "src/App.jsx", "index.html"]) == "mern"
    assert packer.detect_stack(["Main.java", "pom.xml"]) == "java"
    assert packer.detect_stack(["data.bin", "photo.jpg"]) == "none"


def test_choose_five_percent_rule_and_roundtrip():
    """Dictionary is used only if >= 5% smaller, and both branches inflate back byte-for-byte."""
    dict_dir = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "..", "frontend", "dicts"))
    py_sample = (
        'import numpy as np\nimport pandas as pd\n'
        'def run(df: pd.DataFrame, column: str):\n'
        '    values = df[column].to_numpy(dtype=float)\n'
        '    return float(np.mean(values)), float(np.std(values))\n'
    ).encode()
    chosen, did = packer.choose(py_sample, "py", dict_dir=dict_dir)
    plain = packer.deflate(py_sample)
    if did:
        assert len(chosen) <= len(plain) * 0.95
        with open(os.path.join(dict_dir, "dict-py.bin"), "rb") as f:
            zdict = f.read()
        assert zlib.decompressobj(zdict=zdict).decompress(chosen) == py_sample
    else:
        assert chosen == plain
        assert zlib.decompress(chosen) == py_sample

    # Random incompressible bytes must fall back to plain (dict_id == 0).
    noise = os.urandom(4096)
    chosen_noise, did_noise = packer.choose(noise, "py", dict_dir=dict_dir)
    assert did_noise == 0
    assert zlib.decompress(chosen_noise) == noise


def test_ipynb_stripping_keeps_valid_json():
    """Stripping removes outputs, execution_count, and metadata.widgets cleanly."""
    nb = {
        "cells": [
            {"cell_type": "markdown", "source": ["# Lab"]},
            {"cell_type": "code", "execution_count": 7, "outputs": [{"text": ["x" * 2000]}], "source": ["print(1)"]},
        ],
        "metadata": {"widgets": {"state": {"a": 1}}, "kernelspec": {"name": "python3"}},
        "nbformat": 4,
    }
    raw = json.dumps(nb).encode()
    cleaned, saved = packer.strip_ipynb(raw)
    assert saved > 1500
    parsed = json.loads(cleaned.decode())
    assert parsed["cells"][1]["outputs"] == []
    assert parsed["cells"][1]["execution_count"] is None
    assert "widgets" not in parsed["metadata"]
    assert parsed["metadata"]["kernelspec"]["name"] == "python3"


def test_encode_limits_traversal_and_speed():
    """Reject >5 MiB naming network mode, reject path traversal, and encode ~1 MB in <2 s."""
    client = make_test_app()
    # Over 2 MiB + 1 byte
    big = b"a" * (2 * 2**20 + 1)
    r = client.post("/api/encode", files=[("files", ("big.txt", io.BytesIO(big), "text/plain"))])
    assert r.status_code == 413
    assert "cloud transfer" in r.text.lower()

    # Path traversal
    r = client.post(
        "/api/encode",
        files=[("files", ("evil.py", io.BytesIO(b"print(1)"), "text/plain"))],
        data={"paths": ["../evil.py"]},
    )
    assert r.status_code == 400

    # Empty / all skipped
    r = client.post(
        "/api/encode",
        files=[("files", ("x.pyc", io.BytesIO(b"123"), "application/octet-stream"))],
        data={"paths": ["pkg/__pycache__/x.pyc"]},
    )
    assert r.status_code == 400

    # ~1 MB folder encodes quickly (under 2 seconds)
    chunk = (b"def lab_fn(x):\n    return x * 2 + 1\n" * 29000)
    t0 = time.perf_counter()
    r = client.post(
        "/api/encode",
        files=[
            ("files", ("a.py", io.BytesIO(chunk), "text/plain")),
            ("files", ("b.pyc", io.BytesIO(b"junk"), "application/octet-stream")),
        ],
        data={"paths": ["proj/a.py", "proj/__pycache__/b.pyc"], "block": "300"},
    )
    elapsed = time.perf_counter() - t0
    assert r.status_code == 200
    body = r.json()
    assert body["excluded"]["count"] == 1
    assert body["name"] == "proj.zip"
    assert len(body["packets"]) >= max(3 * body["K"], 60)
    assert elapsed < 2.0, f"Encoding 1 MB took {elapsed:.2f}s"
