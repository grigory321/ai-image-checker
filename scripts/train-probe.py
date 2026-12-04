"""Trains a classifier on feature vectors and exports it.

python3 scripts/train-probe.py <features.jsonl ...> --name featureProbe --onnx public/models/probe.onnx
python3 scripts/train-probe.py <features.jsonl ...> --name statisticsProbe --hidden 64 \
    --weights src/core/forensics/weights.ts

Each input row holds path, kind, label, source and features (base64 float32, as returned by embed
or statistics). The scores file receives one out-of-fold value per row, for
scripts/train-forensics.ts.
"""

import argparse
import base64
import hashlib
import json
from pathlib import Path

import numpy as np
import torch
from torch import nn

FOLDS = 5
EPOCHS = 60
ERROR = 0.01


class Probe(nn.Module):
    def __init__(self, mean: np.ndarray, spread: np.ndarray, hidden: int):
        super().__init__()
        self.register_buffer("mean", torch.tensor(mean))
        self.register_buffer("spread", torch.tensor(spread))
        self.layers = nn.Sequential(
            nn.Linear(len(mean), hidden), nn.ReLU(), nn.Dropout(0.3), nn.Linear(hidden, 1)
        )

    def forward(self, features: torch.Tensor) -> torch.Tensor:
        return self.layers((features - self.mean) / self.spread)


def fit(features: np.ndarray, labels: np.ndarray, hidden: int) -> Probe:
    torch.manual_seed(0)
    model = Probe(features.mean(0), features.std(0) + 1e-6, hidden)
    x = torch.tensor(features)
    y = torch.tensor(labels, dtype=torch.float32)
    weight = torch.where(y == 1, 0.5 / y.mean(), 0.5 / (1 - y.mean()))
    optimiser = torch.optim.AdamW(model.parameters(), lr=1e-3, weight_decay=1e-2)

    for _ in range(EPOCHS):
        order = torch.randperm(len(x))
        for start in range(0, len(x), 256):
            batch = order[start : start + 256]
            optimiser.zero_grad()
            loss = nn.functional.binary_cross_entropy_with_logits(
                model(x[batch])[:, 0], y[batch], weight=weight[batch]
            )
            loss.backward()
            optimiser.step()

    return model.eval()


def score(model: Probe, features: np.ndarray) -> np.ndarray:
    with torch.no_grad():
        return model(torch.tensor(features))[:, 0].numpy()


def auc(scores: np.ndarray, labels: np.ndarray) -> float:
    ranked = labels[np.argsort(scores)]
    positives = ranked.sum()

    return float(np.cumsum(1 - ranked)[ranked == 1].sum() / (positives * (len(ranked) - positives)))


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("inputs", nargs="+")
    parser.add_argument("--name", required=True)
    parser.add_argument("--scores", required=True)
    parser.add_argument("--hidden", type=int, default=128)
    parser.add_argument("--onnx")
    parser.add_argument("--weights")
    args = parser.parse_args()

    rows = [
        row
        for path in args.inputs
        for row in map(json.loads, Path(path).read_text().splitlines())
        if row.get("ok")
    ]
    features = np.nan_to_num(
        np.stack(
            [np.frombuffer(base64.b64decode(row["features"]), dtype=np.float32) for row in rows]
        )
    )
    labels = np.array([row["label"] for row in rows])
    sources = np.array([row["source"] for row in rows])
    folds = np.array(
        [int(hashlib.md5(row["path"].encode()).hexdigest()[:8], 16) % FOLDS for row in rows]
    )
    scores = np.zeros(len(rows), dtype=np.float32)

    for fold in range(FOLDS):
        inside = folds == fold
        scores[inside] = score(fit(features[~inside], labels[~inside], args.hidden), features[inside])

    high = np.quantile(scores[labels == 0], 1 - ERROR)
    low = np.quantile(scores[labels == 1], ERROR)
    print(f"{len(rows)} rows, {int((labels == 0).sum())} photos, {int(labels.sum())} generated")
    print(f"out of fold: AUC {auc(scores, labels):.3f}")
    print(f"  generated above the photo limit: {np.mean(scores[labels == 1] > high):.1%}")
    print(f"  photos below the generated limit: {np.mean(scores[labels == 0] < low):.1%}")

    for source in sorted(set(sources)):
        inside = sources == source
        unseen = score(fit(features[~inside], labels[~inside], args.hidden), features[inside])
        print(
            f"without {source} ({int(inside.sum())}):",
            f"generated side {np.mean(unseen > high):.1%}, photo side {np.mean(unseen < low):.1%}",
        )

    Path(args.scores).write_text(
        "".join(
            json.dumps({"path": row["path"], "kind": row["kind"], args.name: float(value)})
            + "\n"
            for row, value in zip(rows, scores)
        )
    )
    model = fit(features, labels, args.hidden)

    if args.onnx:
        torch.onnx.export(
            model,
            torch.zeros(1, features.shape[1]),
            args.onnx,
            input_names=["features"],
            output_names=["score"],
            opset_version=17,
            dynamo=False,
        )

    if args.weights:
        first, second = model.layers[0], model.layers[3]
        parts = {
            "mean": model.mean,
            "spread": model.spread,
            "first": first.weight,
            "firstBias": first.bias,
            "second": second.weight,
            "secondBias": second.bias,
        }
        lines = [
            f"  {key}: '{base64.b64encode(value.detach().numpy().astype(np.float32).tobytes()).decode()}',"
            for key, value in parts.items()
        ]
        Path(args.weights).write_text("export const WEIGHTS = {\n" + "\n".join(lines) + "\n};\n")


if __name__ == "__main__":
    main()
