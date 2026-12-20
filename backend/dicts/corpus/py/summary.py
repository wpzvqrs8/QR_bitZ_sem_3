import json
import numpy as np
import pandas as pd


def load_records(path: str) -> list[dict]:
    with open(path, "r", encoding="utf-8") as f:
        return json.load(f)


def summarize(records: list[dict]) -> dict:
    df = pd.DataFrame(records)
    return {"count": int(len(df)), "mean": float(np.mean(df["score"]))}


if __name__ == "__main__":
    print(summarize([{"score": 80}, {"score": 90}]))
