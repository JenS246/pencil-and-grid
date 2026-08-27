# Pencil & Grid

Pencil & Grid is a standalone collaborative crossword maker. Signed-in creators use Gemini to turn a topic or source material into an interconnected crossword, edit it in a workshop, and share either a solo link or multiple named real-time solving links that guests can join without an account.

## How it works

- The Next/React frontend exports to static files and deploys to GitHub Pages.
- A local FastAPI service provides accounts, account-owned puzzles, SQLite storage, and WebSocket collaboration.
- Passwords are Argon2-hashed. Short-lived access tokens and rotating refresh tokens follow the same client-side session approach as the Jeopardy project.
- Every new puzzle is AI-generated: Gemini Flash creates the initial answer/clue pool and Gemini Flash-Lite powers the workshop chat editor. There are no built-in templates or fallback puzzles.
- The Gemini key is saved only in browser local storage and sent directly from the browser to Google; the backend never receives it.
- `backend/crossword.py` performs 64 legal-layout search attempts and selects the most connected, compact grid. AI never controls placement or grid validity.
- Public and unlisted collaborative puzzles can be solved by anyone with the link. Private puzzles and every create/edit endpoint require the owner’s account.
- Each named live link has an independent grid state stored in SQLite and synchronized over WebSockets. Live-link names are editable and default to `Live link 1`, `Live link 2`, and so on. Players remain anonymous, but each connection gets a temporary random color: its active square is strongly tinted and the rest of its selected across/down answer is lightly tinted.
- Opening a live link connects immediately and anonymously. The player shows the connected-user count and anonymous color indicators, never names. The share menu shows each link's filled-square progress and lets its owner rename, copy, open, or delete it.

## URLs and services

- Frontend: https://jens246.github.io/pencil-and-grid/
- API: https://crossword.150-136-117-187.sslip.io
- Health: https://crossword.150-136-117-187.sslip.io/api/health
- Repository: https://github.com/JenS246/pencil-and-grid
- PM2 process: `pencil-grid-local`
- Backend port: `8791`

## Run locally

Requires Node.js 22+ and Python 3.11+.

```bash
cd /config/projects/pencil-and-grid
npm install
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt
npm run dev
```

In a second terminal:

```bash
.venv/bin/uvicorn backend.app:app --host 0.0.0.0 --port 8791
```

The browser app defaults to the public HTTPS API. Set `NEXT_PUBLIC_API_URL` at build time to use a different backend.

## Build and test

```bash
npm run lint
npm run build:static
npm run test:backend
```

The static export is written to `out/`. A GitHub Pages workflow publishes it on every push to `main`.

## Production backend

The PM2 definition deliberately runs one Gunicorn/Uvicorn worker because active presence is in-process; live grid contents are durable in SQLite. Caddy terminates HTTPS and proxies to `0.0.0.0:8791`.

```bash
pm2 startOrReload ecosystem.config.cjs
pm2 save
```

Puzzle/account data lives in ignored `data/pencil-grid.sqlite3`; the JWT signing secret is ignored at `data/jwt-secret`. Back up the SQLite file before migrations or use SQLite’s online backup command.

## Secrets

Never commit `.env` files, passwords, API keys, tokens, SQLite databases, or the JWT secret. Gemini keys belong in the in-app Settings screen and stay in that browser’s local storage.
