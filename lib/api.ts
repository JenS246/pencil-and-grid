import type { CreateSettings, Puzzle } from './types';

const API_URL = (process.env.NEXT_PUBLIC_API_URL || 'https://crossword.150-136-117-187.sslip.io').replace(/\/$/, '');

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
  });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new Error(String(body.detail || body.error || 'The puzzle press hit a snag.'));
  return body as T;
}

export const api = {
  url: API_URL,
  generate: (settings: CreateSettings, remixSeed?: number) => request<Puzzle>('/api/generate', { method: 'POST', body: JSON.stringify({ ...settings, remixSeed }) }),
  get: (id: string) => request<Puzzle>(`/api/puzzles/${id}`),
  save: (puzzle: Puzzle) => request<Puzzle>(`/api/puzzles/${puzzle.id}`, { method: 'PUT', headers: { 'X-Edit-Token': puzzle.editToken || '' }, body: JSON.stringify(puzzle) }),
  listPublic: () => request<Puzzle[]>('/api/public/puzzles'),
  checkClue: (puzzle: Puzzle, entryId: string, action: string) => request<{clue: string}>(`/api/puzzles/${puzzle.id}/clue`, { method: 'POST', headers: { 'X-Edit-Token': puzzle.editToken || '' }, body: JSON.stringify({ entryId, action }) }),
};
