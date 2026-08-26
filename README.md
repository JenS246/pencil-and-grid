# Pencil & Grid

Pencil & Grid is a standalone collaborative crossword maker. It turns a topic, vocabulary list, or pasted source material into a real interconnected crossword, then provides a workshop for editing and publishing it and a fast keyboard/touch player for solving it.

## How it works

- The browser app is a Next/React client exported as static files and deployed to GitHub Pages.
- The local FastAPI service generates and validates crossword grids, stores structured puzzle JSON in SQLite, serves public/unlisted puzzles, and synchronizes collaborative boards over WebSockets.
- The deterministic builder in `backend/crossword.py` owns placement, numbering, crossings, and validation. AI can suggest candidate answers and clues but never controls grid integrity.
- Anonymous creators receive an unguessable edit token stored in their browser. Accounts are not required to make, edit, play, or share a puzzle.
- If `GEMINI_API_KEY` is set for the backend, candidate generation uses Gemini Flash-Lite. Without a key, curated topic packs and local text/word extraction keep the app usable.

## Important URLs and services

- Static frontend: https://jens246.github.io/pencil-and-grid/
- Local HTTPS API: https://crossword.150-136-117-187.sslip.io
- API health: https://crossword.150-136-117-187.sslip.io/api/health
- GitHub repository: https://github.com/JenS246/pencil-and-grid
- PM2 service: `pencil-grid-local`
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

The frontend defaults to the public HTTPS API. For another backend, set `NEXT_PUBLIC_API_URL` before building.

## Build and test

```bash
npm run build:static
npm run build
npm run lint
npm run test:backend
```

The static export is written to `out/`. The GitHub Pages workflow builds and publishes it on every push to `main`.

## Production backend

The checked-in PM2 definition runs Gunicorn/Uvicorn on `0.0.0.0:8791`. Caddy terminates HTTPS and proxies `crossword.150-136-117-187.sslip.io` to the service.

```bash
pm2 startOrReload ecosystem.config.cjs
pm2 save
```

Puzzle data lives in ignored `data/pencil-grid.sqlite3`. Back up that file while the service is stopped, or use SQLite's online backup command.

## Secrets

Never commit `.env` files, API keys, tokens, or the SQLite database. Optional Gemini configuration belongs in the PM2 environment or an ignored local environment file:

```bash
GEMINI_API_KEY=...
GEMINI_MODEL=gemini-2.5-flash-lite
```
