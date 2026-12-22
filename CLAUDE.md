# CLAUDE.md

Guidance for working in this repository. Cloud PDF Reader (deployed as "readkar") is a PDF reader with annotations, Google Drive sync, and an AI copilot that answers questions about indexed books.

- `frontend/`: React 19 + Vite + TypeScript + Tailwind v4 + Zustand, with pdf.js for rendering.
- `backend/`: FastAPI + SQLAlchemy (Postgres on Neon), Redis sessions, a Kafka indexing pipeline, ChromaDB vectors, NVIDIA embeddings and reranking, and Google ADK agents.

`README.md` is out of date: it describes the old `app/api/` layout and leaves out the pipeline and the agents. For the current picture, read `DESCRIPTION.md` (features, directory map), `FLOW.md` (Mermaid flows), `RAG_PIPELINE_GUIDE.md` (indexing stages and statuses) and `ENVIRONMENT_SETUP.md` (dev and prod env files).

## Commands

Backend (run from `backend/`, venv in `backend/.venv`; the bytecode in the repo is from Python 3.14):

```powershell
docker compose up -d                       # from repo root: redis, chromadb, kafka, kafka-ui, otel, zipkin
.venv\Scripts\pip install -r requirements.txt
.venv\Scripts\uvicorn app.main:app --host 0.0.0.0 --port 8000 --reload
.venv\Scripts\python -m unittest discover -s tests -v          # all tests
.venv\Scripts\python -m unittest tests.test_indexing -v        # one module
.venv\Scripts\python -m unittest tests.test_indexing.<Class>.<test> -v
.venv\Scripts\python -m app.pipeline.runner                     # workers as their own process
.venv\Scripts\alembic upgrade head                               # migrations (reads DB env var)
```

Frontend (run from `frontend/`):

```powershell
npm run dev      # Vite on :3000, proxies /api to VITE_BACKEND_PROXY_URL or http://localhost:8000
npm run build
npm run lint     # tsc --noEmit; this is the only check, there is no frontend test suite
```

The tests in `backend/tests/` need no external services. They use SQLite, an in-memory ChromaDB, a fake Drive behind httpx, fake embeddings and a fake LLM, and an in-process queue that drives the real workers. `scripts/test_pipeline.py` runs against the configured real services. `backend/test_pipeline.py` and `backend/inspect_pipeline.py` belong to the old Celery pipeline and are broken.

## Backend architecture

`app/main.py` builds the app. Requests go through the layers below:

- **routes/** (`*_router.py`) → **controllers/** (logic) → **services/** (Drive, Chroma, embedding, query, sessions).
- `routes/__init__.py` splits routers into `public_router` and `private_router`. The private one depends on `get_current_user_and_token`, and everything is mounted under `/api`.
- `middlewares/auth.py` (`AuthenticationMiddleware`) takes the token from a cookie, a Bearer header or a query param, looks the session up in Redis (15-day sliding TTL), refreshes expired Google access tokens on its own, and sets `request.state.user` and `request.state.access_token`. A new public route must also be added to `PUBLIC_EXEMPT_PATHS` or `is_public_path`, otherwise the middleware returns 401 before the router runs.
- CORS has to stay the last middleware added, which makes it the outermost. That way 401 responses still carry CORS headers. The CORS config also exposes the Range headers that pdf.js needs.

Models and schemas:

- `app/models/` holds the SQLAlchemy models. The package shadows the legacy `app/models.py`, which goes with `app/db.py` and `app/migrate.py`.
- `app/schema/` holds per-entity Pydantic models. `app/schemas.py` holds the older shared ones, such as `User`, and is still imported.
- DB engine: `app/configs/db/config.py` reads `NEON_DATABASE_URL`, then `DATABASE_URL`, then `DB`, and falls back to DNS-over-HTTPS when local DNS fails. Migrations live in `alembic/versions/`.

Configuration:

- `app/configs/env_loader.py` loads `backend/.env` first, then `.env.{APP_ENV}` with override.
- App settings live in `app/config.py`. Infra settings live in `app/configs/{chroma,db,kafka,redis,promethus}/config.py`. The `promethus` spelling is the real directory name.

### Indexing pipeline (Kafka)

`POST /api/books/{id}/index` publishes to `pdf.index.requested`. Five stage workers then pass the job along these topics: fetch → `pdf.fetched` → parse → `pdf.parsed` → chunk → `pdf.chunked` → embed → `pdf.embedded` → store. A DLQ worker handles `pdf.indexing.dlq`.

- The workers are in `app/pipeline/workers/` and share the consumer loop in `workers/base.py`. That loop reconnects with backoff and commits after each handled message, so **handlers must be idempotent**.
- By default the workers run inside the API process (`ENABLE_IN_APP_PIPELINE_WORKERS=true`). `app/pipeline/runner.py` can also run them standalone.
- `app/pipeline/state.py` tracks each run by an id derived from `DocumentProcessing.started_at`. Workers drop stale events from earlier, unindexed or deleted runs. Its DB calls block, so call them through `asyncio.to_thread`.
- Stage artifacts are cached in `backend/storage/documents/{user_id}/{document_id}/` as `source.pdf`, `parsed.md` and `embeddings/*.npy`. Vectors go into one ChromaDB collection, `document_chunks`, with ids of the form `{document_id}:{index}`.
- `services/index_status_service.py` is the single source of truth for a book's status: `UPLOADED`, `PROCESSING`, `INDEXED`, `NEEDS_REINDEX` or `FAILED`. It combines DB state, ChromaDB contents and the Drive MD5. Reading a status never changes it.
- Search lives in `services/query_service.py`: 30 vector candidates are reranked by `reranking_service`, and the top `RAG_RERANK_TOP_N` are kept.
- Ports: compose maps Chroma to host **8002**, but `CHROMA_PORT` defaults to **8001**, so set it to match your setup. If every book shows "Restore index", the app is probably talking to the wrong or an empty Chroma instance.

### Agents (Google ADK)

`app/agents/orchestrator.py` runs a `root_agent` that hands document Q&A to `chat_agent` (tools: `retrieve_document_context`, `search_conversation_memory`). It calls `p5js_agent` (animations, using the skill in `agents/skills/p5js/` via `SkillToolset`) and `pdf_notes_agent` (HTML notes rendered to PDF by `services/pdf_generator.py`) as `AgentTool`s.

- Models are reached through LiteLLM against NVIDIA endpoints (`LLM_MODEL`, `LLM_URL`, `NVIDIA_API_KEY`).
- Chat streams over SSE with `thought`, `status` and text events. The history lives in Postgres and is rehydrated into ADK sessions.
- `pdf_generator.py` imports Playwright lazily, and Playwright is not in `requirements.txt`.

### Legacy code (not wired into `main.py`)

`app/api/`, `app/tasks/`, `celery_app.py`, `app/models.py`, `app/db.py`, `app/migrate.py`, `services/rag_service.py`, `services/notes_service.py` and `services/parse_pdf.py`. Don't extend these. Make changes in routes/controllers/services instead.

## Frontend architecture

- `src/App.tsx` shows `SignInScreen` until the user is authenticated, then `MainApp`/`MainDashboard`.
- Global state is a single Zustand store in `src/store/index.ts`. Hooks in `src/hooks/` wrap it.
- All HTTP goes through `src/lib/api.ts`, an axios client. It sends `withCredentials` and attaches the Bearer token from `localStorage['cloud_pdf_session_token']`. `VITE_API_URL` overrides the base URL. Shared types live in `src/types.ts`.
- The reader is made of `PDFReader.tsx` (toolbar, virtualization, scroll restore) and `PDFPageItem.tsx` (canvas, pdf.js `TextLayer`, annotation overlay). These are tuned for performance: `PDFPageItem` uses `React.memo` with stable callbacks, render tasks are cancelled per page, canvases are evicted outside the window, and DPR is adaptive. See `FLOW.md` §5 for the invariants before changing them.
- AI UI: `chat/ChatDrawer.tsx`, `BookAIPanel.tsx`, `P5Renderer.tsx` (sandboxed iframe for ```p5js blocks) and `animation/`.
- The `@` alias points at `frontend/`. Don't change the `DISABLE_HMR` handling in `vite.config.ts`.

## Repo rules

- **Docs maintenance** (`.agents/rules/`): any change to routes, models, workers, Kafka topics, components or flows must also update `DESCRIPTION.md` and `FLOW.md` in the same task.
- **Git** (`docs/GIT_CONVENTIONS.md`): branches are named `<type>/<kebab-desc>` and never committed to `main` directly. Commits follow Conventional Commits with scopes such as `backend`, `frontend`, `agents` or `docs`. PRs target `main` and are squash-merged. Don't commit `.env*`, `.claude/` or `.mcp.json`.
