"""Benchmark plain zlib vs stack-dictionary zlib for all four student stacks."""

import math, os, sys
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import packer

DICT_DIR = os.path.normpath(os.path.join(os.path.dirname(__file__), "..", "frontend", "dicts"))
BLOCK = 300
FPS = 10

SAMPLES = {
    "web": (
        '<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n'
        '  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n'
        '  <title>Quiz App</title>\n  <link rel="stylesheet" href="styles.css">\n</head>\n'
        '<body>\n  <header class="container"><h1>Quiz Lab</h1></header>\n'
        '  <main class="container">\n    <form id="quiz-form">\n'
        '      <label for="answer">Answer</label>\n'
        '      <input id="answer" name="answer" type="text" required>\n'
        '      <button type="submit" class="btn">Submit</button>\n    </form>\n'
        '    <ul id="quiz-list"></ul>\n  </main>\n  <script src="app.js"></script>\n</body>\n</html>\n'
    ).encode(),
    "py": (
        'import numpy as np\nimport pandas as pd\n\n\n'
        'def evaluate_scores(df: pd.DataFrame, column: str) -> dict:\n'
        '    values = df[column].to_numpy(dtype=float)\n'
        '    return {"mean": float(np.mean(values)), "std": float(np.std(values))}\n\n\n'
        'if __name__ == "__main__":\n'
        '    sample = pd.DataFrame({"score": [70, 82, 95, 68, 88]})\n'
        '    print(evaluate_scores(sample, "score"))\n'
    ).encode(),
    "java": (
        'import java.util.ArrayList;\nimport java.util.List;\n\n'
        'public class LabRoster {\n    private final List<String> names = new ArrayList<>();\n\n'
        '    public void addName(String name) {\n        names.add(name.trim());\n    }\n\n'
        '    public static void main(String[] args) {\n'
        '        LabRoster roster = new LabRoster();\n        roster.addName("Meera");\n'
        '        System.out.println("Students: " + roster.names.size());\n    }\n}\n'
    ).encode(),
    "mern": (
        'import React, { useState, useEffect } from "react";\n\n'
        'export function MarksPage() {\n  const [items, setItems] = useState([]);\n'
        '  const [text, setText] = useState("");\n\n  useEffect(() => {\n'
        '    fetch("/api/marks")\n      .then((res) => res.json())\n'
        '      .then((data) => setItems(data))\n      .catch((err) => console.error(err));\n  }, []);\n\n'
        '  return (\n    <div className="container">\n      <h1>Marks</h1>\n'
        '      <form><input value={text} onChange={(e) => setText(e.target.value)} />\n'
        '      <button type="submit">Save</button></form>\n'
        '      <ul>{items.map((item) => <li key={item._id}>{item.title}</li>)}</ul>\n'
        '    </div>\n  );\n}\nexport default MarksPage;\n'
    ).encode(),
}

def main() -> None:
    """Print comparison table and save benchmark.png."""
    rows = []
    print(f"{'Stack':<6} {'Orig':>7} {'Plain':>7} {'Dict':>7} {'Gain':>7} {'Used':>5} {'Pkts':>5} {'Est(s)':>7}")
    print("-" * 60)
    for stack, data in SAMPLES.items():
        plain = packer.deflate(data)
        dpath = os.path.join(DICT_DIR, f"dict-{stack}.bin")
        with open(dpath, "rb") as f:
            zdict = f.read()
        with_dict = packer.deflate(data, zdict)
        chosen, did = packer.choose(data, stack, dict_dir=DICT_DIR)
        gain = (len(plain) - len(with_dict)) / len(plain) * 100
        K = max(1, math.ceil(len(chosen) / BLOCK))
        est = K * 1.5 / FPS
        rows.append((stack, len(data), len(plain), len(with_dict), gain, did != 0, K, est))
        print(f"{stack:<6} {len(data):>6}B {len(plain):>6}B {len(with_dict):>6}B {gain:>6.1f}% {'yes' if did else 'no':>5} {K:>5} {est:>6.1f}s")

    labels = [r[0] for r in rows]
    plain_sz = [r[2] for r in rows]
    dict_sz = [r[3] for r in rows]
    x = range(len(labels))
    w = 0.36
    fig, ax = plt.subplots(figsize=(7.2, 4.2))
    fig.patch.set_facecolor("#F4EAD0")
    ax.set_facecolor("#F4EAD0")
    ax.bar([i - w / 2 for i in x], plain_sz, w, label="Plain zlib", color="#6D6250")
    ax.bar([i + w / 2 for i in x], dict_sz, w, label="Stack dictionary zlib", color="#1B1612")
    ax.set_xticks(list(x))
    ax.set_xticklabels(labels)
    ax.set_ylabel("Compressed bytes (lower is better)")
    ax.set_title("QR-BitZ compression: plain vs preset dictionary")
    ax.legend(frameon=False)
    for spine in ("top", "right"):
        ax.spines[spine].set_visible(False)
    ax.grid(axis="y", color="#D9CCA9", linestyle="-", linewidth=0.8)
    ax.set_axisbelow(True)
    out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "benchmark.png")
    plt.tight_layout()
    plt.savefig(out, dpi=150)
    print(f"\nSaved chart to {out}")

if __name__ == "__main__":
    main()
