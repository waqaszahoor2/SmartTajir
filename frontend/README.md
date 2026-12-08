# SMART TAJIR frontend

`index.html` is the single-file demo prototype. Open it in a browser; no
build step or server is required, and its demo data lives in the page.

The React + TypeScript application is in `client/`. It calls the same-origin
FastAPI API and does not keep mock business data. From `frontend/client`, run
`npm install` once, then `npm run dev`. Vite proxies `/api` to
`http://127.0.0.1:8000`. Run `npm run build` to generate `frontend/dist`;
FastAPI serves that build at `/` and its bundled assets at `/assets`.

The production frontend currently requires a network connection. Offline
authorization and synchronization are documented as future work in
`../docs/API_CONTRACT.md`.

## Desktop app

The Electron desktop build bundles the FastAPI service and the built frontend.
The service binds only to `127.0.0.1`, runs Alembic migrations on startup, and
serves the UI and API on one local origin. It uses a separate SQLite database;
it does not sync with a hosted or browser installation.

From the repository root, create a Python environment and install the backend
packaging dependencies:

```powershell
python -m venv backend\.venv
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements-desktop.txt
```

On macOS/Linux, use `python3 -m venv backend/.venv` and
`backend/.venv/bin/python -m pip install -r backend/requirements-desktop.txt`.
Then from `frontend/client`, run `npm ci` and `npm run desktop:portable`.
Windows produces a portable `.exe`, macOS a `.zip` containing the app, and
Linux an `.AppImage`. The portable app stores its database, backups, and logs
in the operating system's per-user app-data directory, not beside the binary.
The `workflow_dispatch` GitHub Actions workflow builds artifacts on all three
operating systems. macOS signing/notarization is not configured.
