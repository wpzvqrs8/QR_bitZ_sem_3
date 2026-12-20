import fnmatch, hashlib, io, json, os, zipfile, zlib

DICT_IDS = {"none": 0, "web": 1, "py": 2, "java": 3, "mern": 4}      # goes into the low 3 bits of the flags byte
SKIP_DIRS = {"node_modules", ".git", "__pycache__", ".venv", "venv", "dist", "build", ".next", "target",
             ".idea", ".vscode", ".ipynb_checkpoints"}
SKIP_FILES = ["*.pyc", ".DS_Store", "Thumbs.db"]
EXT = {"web": {".html", ".css", ".js", ".json", ".svg"}, "py": {".py", ".ipynb", ".txt", ".md"},
       "java": {".java", ".xml", ".gradle", ".properties"}}

def keep(path: str) -> bool:
    """False for junk folders and files (dependencies, build output, editor files). Same rule runs in the browser."""
    parts = path.replace("\\", "/").split("/")
    if any(p in SKIP_DIRS for p in parts[:-1]):
        return False
    return not any(fnmatch.fnmatch(parts[-1], pat) for pat in SKIP_FILES)

def detect_stack(names: list[str]) -> str:
    """The stack whose extensions cover most files; React/Express projects (package.json + jsx) count as mern."""
    low = [n.lower() for n in names]
    counts = {s: sum(any(n.endswith(e) for e in exts) for n in low) for s, exts in EXT.items()}
    best = max(counts, key=counts.get)
    if counts[best] == 0:
        return "none"
    if best == "web" and any(n.endswith("package.json") for n in low) and any(n.endswith((".jsx", ".tsx")) for n in low):
        return "mern"
    return best

def deflate(data: bytes, zdict: bytes | None = None) -> bytes:
    """zlib level 9, optionally primed with a preset dictionary (the browser inflates with the same bytes)."""
    co = zlib.compressobj(9, zlib.DEFLATED, 15, 9, zlib.Z_DEFAULT_STRATEGY, zdict) if zdict else zlib.compressobj(9)
    return co.compress(data) + co.flush()

def choose(data: bytes, stack: str, dict_dir: str = "dicts") -> tuple[bytes, int]:
    """Compress with and without the stack dictionary. Use the dictionary only if it saves at least 5%."""
    plain = deflate(data)
    path = os.path.join(dict_dir, f"dict-{stack}.bin")
    if stack == "none" or not os.path.exists(path):
        return plain, 0
    with open(path, "rb") as f:
        zdict = f.read()
    with_dict = deflate(data, zdict)
    return (with_dict, DICT_IDS[stack]) if len(with_dict) <= len(plain) * 0.95 else (plain, 0)

def safe_path(path: str) -> str:
    """Normalize a relative path and reject traversal, absolute paths, or drive prefixes."""
    if "\0" in path:
        raise ValueError("invalid path")
    norm = path.replace("\\", "/")
    if norm.startswith("/") or (len(norm) >= 2 and norm[1] == ":" and norm[0].isalpha()):
        raise ValueError("absolute path rejected")
    parts = [p for p in norm.split("/") if p not in ("", ".")]
    if not parts or any(p == ".." for p in parts):
        raise ValueError("path traversal rejected")
    return "/".join(parts)

def strip_ipynb(data: bytes) -> tuple[bytes, int]:
    """Clear notebook cell outputs, execution counts, and widget metadata while keeping valid JSON."""
    try:
        nb = json.loads(data.decode("utf-8"))
        if not isinstance(nb, dict) or not isinstance(nb.get("cells"), list):
            return data, 0
        for cell in nb["cells"]:
            if isinstance(cell, dict) and cell.get("cell_type") == "code":
                cell["outputs"] = []
                cell["execution_count"] = None
        if isinstance(nb.get("metadata"), dict):
            nb["metadata"].pop("widgets", None)
        cleaned = json.dumps(nb, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if len(cleaned) < len(data):
            return cleaned, len(data) - len(cleaned)
        return cleaned, 0
    except (UnicodeDecodeError, json.JSONDecodeError):
        return data, 0

def pack_files(items: list[tuple[str, bytes]], strip_outputs: bool = True) -> tuple[str, bytes, int]:
    """Pack one file directly or multiple files into an uncompressed ZIP_STORED archive."""
    strip_saved = 0
    processed: list[tuple[str, bytes]] = []
    for rel, raw in items:
        if strip_outputs and rel.lower().endswith(".ipynb"):
            raw, saved = strip_ipynb(raw)
            strip_saved += saved
        processed.append((rel, raw))
    if len(processed) == 1 and "/" not in processed[0][0]:
        return processed[0][0], processed[0][1], strip_saved
    roots = {p.split("/", 1)[0] for p, _ in processed if "/" in p}
    zip_name = f"{next(iter(roots))}.zip" if len(roots) == 1 else "qr-bitz-bundle.zip"
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_STORED) as zf:
        for rel, raw in processed:
            zf.writestr(rel, raw)
    return zip_name, buf.getvalue(), strip_saved

def build_container(name: str, data: bytes) -> bytes:
    """Wrap payload with SHA-256 (32B), filename length (1B), UTF-8 name, and raw bytes."""
    name_bytes = name.encode("utf-8")[:255].decode("utf-8", errors="ignore").encode("utf-8")
    return hashlib.sha256(data).digest() + bytes([len(name_bytes)]) + name_bytes + data
