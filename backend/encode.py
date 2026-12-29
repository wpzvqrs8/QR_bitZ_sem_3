import os, secrets
from fastapi import APIRouter, File, Form, HTTPException, UploadFile
import codec, packer, relay

MAX_QR = 2 * 2**20
DICT_DIR = os.path.join(os.path.dirname(__file__), "..", "frontend", "dicts")
DICT_NAMES = {v: k for k, v in packer.DICT_IDS.items()}

router = APIRouter(prefix="/api")

@router.post("/encode")
async def encode_bundle(
    files: list[UploadFile] = File(...),
    paths: list[str] = Form(default=[]),
    strip_outputs: bool = Form(default=True),
    block: int = Form(default=300),
):
    """Filter, pack, compress (with optional stack dictionary), and fountain-encode files in memory."""
    if not files:
        raise HTTPException(400, "No files selected.")
    if not (150 <= block <= 500):
        raise HTTPException(400, "Block size must be between 150 and 500 bytes.")

    raw_bytes = 0
    clean_bytes = 0
    skipped_count = 0
    skipped_bytes = 0
    kept: list[tuple[str, bytes]] = []

    for idx, up in enumerate(files):
        raw_path = paths[idx] if idx < len(paths) and paths[idx] else (up.filename or f"file_{idx}")
        try:
            rel = packer.safe_path(raw_path)
        except ValueError as err:
            raise HTTPException(400, str(err)) from err
        data = await up.read()
        raw_bytes += len(data)
        if not packer.keep(rel):
            skipped_count += 1
            skipped_bytes += len(data)
            continue
        clean_bytes += len(data)
        if clean_bytes > MAX_QR:
            raise HTTPException(413, "File exceeds 2 MiB limit for QR Stream. Switch to Cloud Transfer instead.")
        kept.append((rel, data))

    if not kept:
        raise HTTPException(400, "All selected files were skipped by the junk filter.")

    name, payload, strip_saved = packer.pack_files(kept, strip_outputs=strip_outputs)
    container = packer.build_container(name, payload)
    stack = packer.detect_stack([p for p, _ in kept])
    plain_bytes = len(packer.deflate(container))
    stream, dict_id = packer.choose(container, stack, dict_dir=DICT_DIR)

    sid = secrets.randbelow(65536)
    packets = codec.make_packets(stream, sid=sid, B=block, dict_id=dict_id, name=name, orig=len(payload))
    K = -(-len(stream) // block)

    relay.init()
    with relay.db() as con:
        relay.bump(con, "qr", clean_bytes)

    return {
        "sid": sid,
        "name": name,
        "K": K,
        "block": block,
        "raw_bytes": raw_bytes,
        "clean_bytes": clean_bytes,
        "excluded": {"count": skipped_count, "bytes": skipped_bytes},
        "stream_bytes": len(stream),
        "plain_bytes": plain_bytes,
        "dict": DICT_NAMES.get(dict_id, "none"),
        "dict_id": dict_id,
        "strip_saved": strip_saved,
        "packets": packets,
    }
