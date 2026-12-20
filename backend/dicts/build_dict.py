"""Train 32 KB zlib preset dictionaries from backend/dicts/corpus/<stack>/."""

import os, re
from collections import Counter

TARGET_BYTES = 32768
TOKEN_RE = re.compile(r"[A-Za-z0-9_<>/.\"'()\[\]{}:=;,+\-\s]{4,80}")
HERE = os.path.dirname(os.path.abspath(__file__))
CORPUS_ROOT = os.path.join(HERE, "corpus")
OUT_ROOT = os.path.normpath(os.path.join(HERE, "..", "..", "frontend", "dicts"))

def extract_candidates(text: str) -> set[str]:
    """Collect distinct lines and compact syntax tokens between 4 and 80 chars."""
    found: set[str] = set()
    for line in text.splitlines():
        s = line.strip()
        if 4 <= len(s) <= 80:
            found.add(s + "\n")
        for m in TOKEN_RE.findall(line):
            t = m.strip()
            if 4 <= len(t) <= 80:
                found.add(t)
    return found

def build_stack_dict(stack: str) -> tuple[str, int]:
    """Score substrings appearing across multiple files as (files - 1) * length; put best strings last."""
    stack_dir = os.path.join(CORPUS_ROOT, stack)
    file_counts: Counter[str] = Counter()
    for root, _, files in os.walk(stack_dir):
        for fname in files:
            fpath = os.path.join(root, fname)
            with open(fpath, "r", encoding="utf-8", errors="ignore") as f:
                for tok in extract_candidates(f.read()):
                    file_counts[tok] += 1

    # Multi-file tokens score highest (placed last in the dict); single-file idioms fill remaining budget.
    scored = [
        ((cnt - 1) * len(tok) if cnt >= 2 else 0, cnt, len(tok), tok)
        for tok, cnt in file_counts.items()
    ]
    scored.sort(key=lambda item: (-item[0], -item[1], -item[2], item[3]))

    selected: list[bytes] = []
    used = 0
    seen_blob = b""
    for _, _, _, tok in scored:
        raw = tok.encode("utf-8")
        if len(raw) > 120 or used + len(raw) > TARGET_BYTES:
            continue
        if raw in seen_blob:
            continue
        selected.append(raw)
        seen_blob += raw
        used += len(raw)
        if used >= TARGET_BYTES - 16:
            break

    # Put highest-scoring strings last because zlib back-references cost least near the end of the dict.
    ordered = b"".join(reversed(selected))
    os.makedirs(OUT_ROOT, exist_ok=True)
    out_path = os.path.join(OUT_ROOT, f"dict-{stack}.bin")
    with open(out_path, "wb") as f:
        f.write(ordered)
    return out_path, len(ordered)

def main() -> None:
    """Build dictionaries for web, py, java, and mern stacks."""
    for stack in ("web", "py", "java", "mern"):
        out_path, size = build_stack_dict(stack)
        print(f"Built {out_path} ({size} bytes)")

if __name__ == "__main__":
    main()
