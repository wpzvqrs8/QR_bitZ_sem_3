import json
import math
import numpy as np
import pandas as pd


def load_dataset(path: str) -> pd.DataFrame:
    df = pd.read_csv(path)
    df = df.dropna()
    return df


def normalize_column(values: np.ndarray) -> np.ndarray:
    mean = np.mean(values)
    std = np.std(values)
    return (values - mean) / std if std > 0 else values


def main() -> None:
    data = np.array([10.0, 20.0, 30.0, 40.0, 50.0])
    print("Mean:", np.mean(data), "Std:", np.std(data))
    print("Norm:", normalize_column(data))


if __name__ == "__main__":
    main()
