import type { CreateSettings, LiveSession, Puzzle, User } from './types';

// The backend lives under whatever address this page was opened at.
const API_URL = new URL('.', document.baseURI).href.replace(/\/$/, '');
const AUTH_KEY = 'pencil-grid-auth-v1';
type Tokens = { access: string; refresh: string };

function readTokens(): Tokens | null {
  if (typeof window === 'undefined') return null;
  try { return JSON.parse(localStorage.getItem(AUTH_KEY) || 'null') as Tokens | null; } catch { return null; }
}
function writeTokens(tokens: Tokens | null) {
  if (typeof window === 'undefined') return;
  if (tokens) localStorage.setItem(AUTH_KEY, JSON.stringify(tokens));
  else localStorage.removeItem(AUTH_KEY);
}
async function raw<T>(path: string, init: RequestInit = {}, access?: string): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {...init, headers: {'Content-Type': 'application/json', ...(access ? {Authorization: `Bearer ${access}`} : {}), ...(init.headers || {})}});
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw Object.assign(new Error(String(body.detail || body.error || 'The puzzle press hit a snag.')), {status: response.status});
  return body as T;
}
async function refresh(): Promise<Tokens | null> {
  const existing = readTokens();
  if (!existing?.refresh) return null;
  try { const next = await raw<Tokens>('/api/auth/refresh', {method: 'POST', body: JSON.stringify({refresh: existing.refresh})}); writeTokens(next); return next; }
  catch { writeTokens(null); return null; }
}
async function request<T>(path: string, init: RequestInit = {}, authenticated = false): Promise<T> {
  let tokens = readTokens();
  try { return await raw<T>(path, init, tokens?.access); }
  catch (error) {
    const status = (error as Error & {status?: number}).status;
    if (status === 401 && tokens?.refresh) { tokens = await refresh(); if (tokens) return raw<T>(path, init, tokens.access); }
    if (authenticated && status === 401) writeTokens(null);
    throw error;
  }
}
async function authenticate(path: 'login' | 'register', username: string, password: string) {
  const result = await raw<Tokens & {user: User}>(`/api/auth/${path}`, {method: 'POST', body: JSON.stringify({username, password})});
  writeTokens({access: result.access, refresh: result.refresh});
  return result.user;
}

export const api = {
  url: API_URL,
  login: (username: string, password: string) => authenticate('login', username, password),
  register: (username: string, password: string) => authenticate('register', username, password),
  me: async () => { if (!readTokens()) return null; try { return await request<User>('/api/auth/me', {}, true); } catch { return null; } },
  logout: async () => { const tokens = readTokens(); try { if (tokens?.refresh) await request('/api/auth/logout', {method: 'POST', body: JSON.stringify({refresh: tokens.refresh})}); } finally { writeTokens(null); } },
  changePassword: (currentPassword: string, newPassword: string) => request<{ok: boolean}>('/api/auth/change-password', {method: 'POST', body: JSON.stringify({currentPassword, newPassword})}, true),
  generate: (settings: CreateSettings, remixSeed?: number, aiCandidates: Array<{answer: string; clue: string}> = []) => request<Puzzle>('/api/generate', {method: 'POST', body: JSON.stringify({...settings, remixSeed, aiCandidates})}, true),
  get: (id: string) => request<Puzzle>(`/api/puzzles/${id}`),
  save: (puzzle: Puzzle) => request<Puzzle>(`/api/puzzles/${puzzle.id}`, {method: 'PUT', body: JSON.stringify(puzzle)}, true),
  listMine: () => request<Puzzle[]>('/api/puzzles', {}, true),
  listPublic: () => request<Puzzle[]>('/api/public/puzzles'),
  checkClue: (puzzle: Puzzle, entryId: string, action: string) => request<{clue: string}>(`/api/puzzles/${puzzle.id}/clue`, {method: 'POST', body: JSON.stringify({entryId, action})}, true),
  rebuild: (puzzle: Puzzle, entries: Array<{answer: string; clue: string; locked?: boolean}>) => request<Puzzle>(`/api/puzzles/${puzzle.id}/rebuild`, {method:'POST', body:JSON.stringify({entries})}, true),
  listSessions: (puzzleId: string) => request<LiveSession[]>(`/api/puzzles/${puzzleId}/sessions`, {}, true),
  createSession: (puzzleId: string) => request<LiveSession>(`/api/puzzles/${puzzleId}/sessions`, {method:'POST', body:JSON.stringify({})}, true),
  renameSession: (puzzleId: string, sessionId: string, label: string) => request<LiveSession>(`/api/puzzles/${puzzleId}/sessions/${sessionId}`, {method:'PUT', body:JSON.stringify({label})}, true),
  revokeSession: (puzzleId: string, sessionId: string) => request<{ok:boolean}>(`/api/puzzles/${puzzleId}/sessions/${sessionId}`, {method:'DELETE'}, true),
  getSession: (sessionId: string) => request<{session:LiveSession;puzzle:Puzzle}>(`/api/sessions/${sessionId}`),
};
