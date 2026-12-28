"""Disposable-environment compatibility smoke test, not a production model.

Never connects to PostgreSQL or reads commerce data. Run with the temporary
compatibility environment, not with the minimal T05 application environment.
"""

import json
import os
from importlib.metadata import version

os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"

import fastapi
import httpx
import numpy as np
import pandas as pd
import psycopg
import pytest
import scipy
import uvicorn
from implicit.als import AlternatingLeastSquares
from scipy.sparse import csr_matrix
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity


def main() -> None:
    np.testing.assert_array_equal(np.array([1, 2, 3]) * 2, [2, 4, 6])
    sparse = csr_matrix([[1.0, 0.0], [0.0, 2.0]])
    np.testing.assert_array_equal(sparse @ np.ones(2), [1.0, 2.0])
    frame = pd.DataFrame({"category": ["a", "a"], "quantity": [1, 2]})
    assert frame.groupby("category")["quantity"].sum().iloc[0] == 3
    features = TfidfVectorizer().fit_transform(["red shoes", "blue shoes", "wood table"])
    similarity = cosine_similarity(features)
    assert similarity.shape == (3, 3)
    assert similarity[0, 1] > similarity[0, 2]

    # Four artificial users and five items, entirely in memory.
    interactions = csr_matrix(
        [[1, 0, 1, 0, 0], [0, 1, 1, 0, 0], [1, 0, 0, 1, 0], [0, 1, 0, 1, 1]],
        dtype=np.float32,
    )
    model = AlternatingLeastSquares(
        factors=2, iterations=3, regularization=0.1,
        random_state=42, num_threads=1, use_gpu=False,
    )
    model.fit(interactions, show_progress=False)
    ids, scores = model.recommend(0, interactions[0], N=2)
    assert model.user_factors.shape == (4, 2)
    assert model.item_factors.shape == (5, 2)
    assert len(ids) == 2 and len(set(ids)) == 2
    assert not set(ids).intersection({0, 2})
    assert np.isfinite(scores).all()
    assert psycopg.pq.__impl__ == "binary"

    packages = [
        "fastapi", "uvicorn", "pytest", "httpx", "numpy", "scipy", "pandas",
        "scikit-learn", "implicit", "psycopg", "psycopg-binary",
    ]
    print(json.dumps({
        "versions": {name: version(name) for name in packages},
        "checks": "imports, NumPy, SciPy sparse, Pandas, TF-IDF/cosine, CPU ALS fit/recommend: PASS",
        "psycopg_implementation": psycopg.pq.__impl__,
        "database_connections": 0,
    }, indent=2))


if __name__ == "__main__":
    main()
