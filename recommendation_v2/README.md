# MarketNest Recommendation V2 — T05

Independent Python package. Commerce and `recommendation/` remain unchanged.
Supported target: **CPython 3.14 x64, standard GIL**. Verified with 3.14.11 on
Windows AMD64. No database connection, ingestion, training, inference or model
promotion is implemented here. `/health` is process liveness, not model readiness.

## Reproduce local setup

Run PowerShell from the repository root. Substitute your real Python 3.14 path;
do not rely on WindowsApps aliases or change PATH. No activation is required.

```powershell
& 'C:\Users\luuvu\AppData\Local\Programs\Python\Python314\python.exe' -m venv recommendation_v2/.venv
& './recommendation_v2/.venv/Scripts/python.exe' -m pip install --only-binary=:all: --index-url https://pypi.org/simple -r recommendation_v2/requirements-t05.lock
& './recommendation_v2/.venv/Scripts/python.exe' -m pip install --no-deps --no-build-isolation -e ./recommendation_v2
& './recommendation_v2/.venv/Scripts/python.exe' -m pip check
& './recommendation_v2/.venv/Scripts/python.exe' -m pytest recommendation_v2/tests -q
```

The lock includes all verified transitive, test and packaging dependencies.
Editable installation builds only this local pure-Python package; downloaded
dependencies must be wheels. No native source compilation is required.
The application metadata pins runtime dependencies; `[test]` declares test tools.

## Start and check

```powershell
$env:RECS_V2_ENV = 'development'
& './recommendation_v2/.venv/Scripts/python.exe' -m uvicorn marketnest_recs.app:app --host 127.0.0.1 --port 8010
# In another terminal:
Invoke-RestMethod http://127.0.0.1:8010/health
```

Expected JSON:
`{"status":"ok","service":"marketnest-recommendation-v2","version":"0.1.0"}`.
Stop with Ctrl+C. Changes to code/configuration require a restart. Settings are
read from process environment; `.env.example` is documentation, not auto-loaded.
`RECS_V2_ENV` accepts `development`, `test`, `production`; invalid values fail fast.
Do not expose this initialization app publicly; service authentication will be
implemented with later serving/integration tasks.

## Separate compatibility smoke test

Only when repeating full-stack verification, use a disposable environment:

```powershell
& './recommendation_v2/.venv/Scripts/python.exe' -m venv recommendation_v2/.compat-venv
& './recommendation_v2/.compat-venv/Scripts/python.exe' -m pip install --only-binary=:all: --index-url https://pypi.org/simple -r recommendation_v2/requirements-compat.lock
& './recommendation_v2/.compat-venv/Scripts/python.exe' -m pip check
& './recommendation_v2/.compat-venv/Scripts/python.exe' recommendation_v2/scripts/verify_ml_stack.py
```

The script uses only tiny in-memory artificial arrays: imports, NumPy/SciPy,
Pandas, TF-IDF/cosine, CPU ALS fit/recommend, and Psycopg binary import. It never
connects to PostgreSQL or reads/writes commerce data. This is compatibility
evidence, not production algorithms or recommendation-quality evaluation.
Remove only the disposable `.compat-venv` after verification; do not put its ML
dependencies into `.venv`. `requirements-compat.lock` records the tested set.

Known verification limitation: Windows asyncio socket-pair initialization hung
inside the execution sandbox; tests passed outside that sandbox. Starlette emits
a deprecation warning for HTTPX-backed TestClient. The current pinned combination
passed; no switch to HTTPX2 is made in T05.

## Boundaries

- Future data extraction is offline and read-only, with immutable snapshots.
- Future training/promotion is manual and model loading is restart-based.
- No Kafka, Redis, MLflow server, RAG or live commerce integration.
- Secrets, venvs, caches, datasets and model artifacts are Git-ignored locally.
- Do not commit real customer data or credentials, including to test fixtures.
