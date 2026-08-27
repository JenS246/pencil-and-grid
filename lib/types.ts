export type Direction = 'across' | 'down';
export type PuzzleSize = 'XS' | 'S' | 'M' | 'L';
export type Difficulty = 'Easy' | 'Medium' | 'Hard';

export interface User {
  id: number;
  username: string;
  createdAt: string;
}

export interface LiveSession {
  id: string;
  puzzleId: string;
  label: string;
  createdAt: string;
  updatedAt: string;
  filledSquares: number;
  totalSquares: number;
}

export interface Cell {
  row: number;
  col: number;
  letter: string;
  number?: number;
  entryIds: string[];
}

export interface Entry {
  id: string;
  answer: string;
  clue: string;
  direction: Direction;
  row: number;
  col: number;
  locked?: boolean;
}

export interface PlayerOptions {
  letterCheck: boolean;
  wordCheck: boolean;
  puzzleCheck: boolean;
  hints: boolean;
  revealLetter: boolean;
  revealWord: boolean;
  immediateErrors: boolean;
  timer: boolean;
}

export interface Puzzle {
  id: string;
  title: string;
  description: string;
  topic: string;
  size: PuzzleSize;
  difficulty: Difficulty;
  clueStyle: string;
  method: string;
  rows: number;
  cols: number;
  grid: (Cell | null)[][];
  entries: Entry[];
  visibility: 'private' | 'unlisted' | 'public';
  playMode: 'individual' | 'collaborative';
  options: PlayerOptions;
  creatorName?: string;
  createdAt: string;
  updatedAt: string;
  playCount?: number;
}

export interface CreateSettings {
  topic: string;
  size: PuzzleSize;
  difficulty: Difficulty;
  audience: string;
  method: 'topic' | 'words' | 'material';
  words: string;
  material: string;
  clueStyle: string;
}
