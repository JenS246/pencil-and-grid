"""Deterministic crossword construction and validation.

AI may suggest words and clues; this module alone decides whether they form a
real, internally consistent crossword grid.
"""
from __future__ import annotations

import random
import re
from dataclasses import dataclass

SIZES = {"XS": 7, "S": 9, "M": 13, "L": 15}


@dataclass
class Candidate:
    answer: str
    clue: str
    required: bool = False


def normalize(value: str) -> str:
    return re.sub(r"[^A-Z]", "", value.upper())


def build(candidates: list[Candidate], requested_size: str, seed: int | None = None) -> dict:
    """Try many legal layouts and keep the densest, best-connected grid.

    Crossword construction is a search problem: a single greedy pass often
    strands usable words. Multiple deterministic restarts give much better
    grids while keeping the implementation small and predictable.
    """
    base_seed = seed if seed is not None else random.SystemRandom().randrange(2**32)
    best = None
    last_error = None
    for attempt in range(64):
        try:
            result = _build_once(candidates, requested_size, base_seed + attempt * 104729)
        except ValueError as error:
            last_error = error
            continue
        score = _quality(result)
        if best is None or score > best[0]:
            best = (score, result)
    if best:
        return best[1]
    raise last_error or ValueError("Those words could not make a connected crossword.")


def _quality(puzzle: dict) -> tuple[int, int, int, int]:
    entries = puzzle["entries"]
    occupied = [cell for row in puzzle["grid"] for cell in row if cell]
    crossings = sum(1 for cell in occupied if len(cell["entryIds"]) > 1)
    rows = [cell["row"] for cell in occupied]
    cols = [cell["col"] for cell in occupied]
    box_area = (max(rows) - min(rows) + 1) * (max(cols) - min(cols) + 1)
    balance = abs(sum(e["direction"] == "across" for e in entries) - sum(e["direction"] == "down" for e in entries))
    return (len(entries), crossings, -box_area, -balance)


def _build_once(candidates: list[Candidate], requested_size: str, seed: int) -> dict:
    rng = random.Random(seed)
    unique: dict[str, Candidate] = {}
    for item in candidates:
        answer = normalize(item.answer)
        if 2 < len(answer) <= 20 and answer not in unique:
            unique[answer] = Candidate(answer, item.clue.strip(), item.required)
    words = list(unique.values())
    rng.shuffle(words)
    words.sort(key=lambda item: (not item.required, -len(item.answer)))
    if len(words) < 5:
        raise ValueError("I need at least five usable words to make a connected crossword.")

    size = SIZES.get(requested_size, 13)
    max_word = max(len(item.answer) for item in words)
    size = min(19, max(size, max_word + 2))
    grid: list[list[str | None]] = [[None] * size for _ in range(size)]
    placed: list[dict] = []

    first = words.pop(0)
    start_col = max(0, (size - len(first.answer)) // 2)
    start_row = size // 2
    _write(grid, first, start_row, start_col, "across")
    placed.append({"candidate": first, "row": start_row, "col": start_col, "direction": "across"})

    while words:
        best = None
        for item in words:
            for prior in placed:
                direction = "down" if prior["direction"] == "across" else "across"
                for i, letter in enumerate(item.answer):
                    for j, crossing in enumerate(prior["candidate"].answer):
                        if letter != crossing:
                            continue
                        row = prior["row"] + (j if prior["direction"] == "down" else 0) - (i if direction == "down" else 0)
                        col = prior["col"] + (j if prior["direction"] == "across" else 0) - (i if direction == "across" else 0)
                        score = _fit_score(grid, item.answer, row, col, direction)
                        if score is not None:
                            center_penalty = abs(row - size // 2) + abs(col - size // 2)
                            option = (score * 100 - center_penalty, rng.random(), item, row, col, direction)
                            if best is None or option[:2] > best[:2]:
                                best = option
        if best is None:
            break
        _, _, item, row, col, direction = best
        _write(grid, item, row, col, direction)
        placed.append({"candidate": item, "row": row, "col": col, "direction": direction})
        words.remove(item)

    failed_required = [item.answer for item in words if item.required]
    if failed_required:
        raise ValueError("These required words could not connect cleanly: " + ", ".join(failed_required))
    if len(placed) < 5 or not any(p["direction"] == "down" for p in placed):
        raise ValueError("Those words did not make a sturdy connected grid. Add a few words with shared letters and try again.")

    starts: dict[tuple[int, int], int] = {}
    for number, position in enumerate(sorted({(p["row"], p["col"]) for p in placed}), 1):
        starts[position] = number
    entries = []
    cell_entries: dict[tuple[int, int], list[str]] = {}
    for p in placed:
        number = starts[(p["row"], p["col"])]
        entry_id = f"{number}{'A' if p['direction'] == 'across' else 'D'}"
        entries.append({"id": entry_id, "answer": p["candidate"].answer, "clue": p["candidate"].clue, "direction": p["direction"], "row": p["row"], "col": p["col"], "locked": p["candidate"].required})
        for i in range(len(p["candidate"].answer)):
            key = (p["row"] + (i if p["direction"] == "down" else 0), p["col"] + (i if p["direction"] == "across" else 0))
            cell_entries.setdefault(key, []).append(entry_id)
    entries.sort(key=lambda item: (int(item["id"][:-1]), item["id"][-1]))
    cells = []
    for row in range(size):
        line = []
        for col in range(size):
            if grid[row][col] is None:
                line.append(None)
            else:
                line.append({"row": row, "col": col, "letter": grid[row][col], "number": starts.get((row, col)), "entryIds": cell_entries[(row, col)]})
        cells.append(line)
    result = {"rows": size, "cols": size, "grid": cells, "entries": entries}
    validate(result)
    return result


def _write(grid, item: Candidate, row: int, col: int, direction: str) -> None:
    for i, letter in enumerate(item.answer):
        grid[row + (i if direction == "down" else 0)][col + (i if direction == "across" else 0)] = letter


def _fit_score(grid, word: str, row: int, col: int, direction: str) -> int | None:
    size = len(grid)
    end_row = row + (len(word) - 1 if direction == "down" else 0)
    end_col = col + (len(word) - 1 if direction == "across" else 0)
    if row < 0 or col < 0 or end_row >= size or end_col >= size:
        return None
    before = (row - (direction == "down"), col - (direction == "across"))
    after = (end_row + (direction == "down"), end_col + (direction == "across"))
    for r, c in (before, after):
        if 0 <= r < size and 0 <= c < size and grid[r][c] is not None:
            return None
    crossings = 0
    for i, letter in enumerate(word):
        r = row + (i if direction == "down" else 0)
        c = col + (i if direction == "across" else 0)
        existing = grid[r][c]
        if existing is not None:
            if existing != letter:
                return None
            crossings += 1
        else:
            neighbors = ((r, c - 1), (r, c + 1)) if direction == "down" else ((r - 1, c), (r + 1, c))
            if any(0 <= nr < size and 0 <= nc < size and grid[nr][nc] is not None for nr, nc in neighbors):
                return None
    return crossings if crossings else None


def validate(puzzle: dict) -> None:
    seen = set()
    for entry in puzzle["entries"]:
        if entry["answer"] in seen:
            raise ValueError("Duplicate crossword answer")
        seen.add(entry["answer"])
        for i, letter in enumerate(entry["answer"]):
            row = entry["row"] + (i if entry["direction"] == "down" else 0)
            col = entry["col"] + (i if entry["direction"] == "across" else 0)
            cell = puzzle["grid"][row][col]
            if not cell or cell["letter"] != letter or entry["id"] not in cell["entryIds"]:
                raise ValueError(f"Invalid crossing at {row},{col}")
