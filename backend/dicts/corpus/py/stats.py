import numpy as np
import pandas as pd


def compute_stats(df: pd.DataFrame, column: str) -> dict:
    values = df[column].to_numpy(dtype=float)
    return {
        "mean": float(np.mean(values)),
        "median": float(np.median(values)),
        "std": float(np.std(values)),
    }


def filter_rows(df: pd.DataFrame, column: str, threshold: float) -> pd.DataFrame:
    return df[df[column] >= threshold].copy()


if __name__ == "__main__":
    sample = pd.DataFrame({"score": [72, 85, 91, 64, 78]})
    print(compute_stats(sample, "score"))
