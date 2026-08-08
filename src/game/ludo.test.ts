import { describe, expect, it } from 'vitest';
import {
  absTrackPos,
  applyMove,
  applyRoll,
  colorsForPlayerCount,
  createGame,
  currentPlayer,
  HOME,
  legalMoves,
  SAFE_CELLS,
  START_OFFSET,
} from './ludo';
import type { GameState } from './types';

function game2(): GameState {
  return createGame(colorsForPlayerCount(2));
}

describe('setup', () => {
  it('uses opposite corners for 2 players', () => {
    expect(colorsForPlayerCount(2)).toEqual(['red', 'yellow']);
  });

  it('starts everyone in the yard', () => {
    const g = game2();
    expect(g.tokens.red).toEqual([-1, -1, -1, -1]);
    expect(g.phase).toBe('roll');
  });
});

describe('entering the track', () => {
  it('cannot move out of the yard without a six', () => {
    const g = game2();
    const { moves } = applyRoll(g, 3);
    expect(moves).toEqual([]);
    expect(currentPlayer(g)).toBe('yellow'); // turn passed
  });

  it('a six lets any yard token enter at relative 0', () => {
    const g = game2();
    const { moves } = applyRoll(g, 6);
    expect(moves).toHaveLength(4);
    expect(moves[0]).toEqual({ tokenIndex: 0, from: -1, to: 0 });
  });

  it('entering grants an extra turn (six rule)', () => {
    const g = game2();
    applyRoll(g, 6);
    const res = applyMove(g, 0);
    expect(res.extraTurn).toBe(true);
    expect(currentPlayer(g)).toBe('red');
    expect(g.tokens.red[0]).toBe(0);
  });
});

describe('movement and exact home entry', () => {
  it('moves along the track', () => {
    const g = game2();
    g.tokens.red[0] = 10;
    applyRoll(g, 4);
    applyMove(g, 0);
    expect(g.tokens.red[0]).toBe(14);
    expect(currentPlayer(g)).toBe('yellow');
  });

  it('requires an exact roll to reach home', () => {
    const g = game2();
    g.tokens.red[0] = 54; // needs exactly 2
    const { moves } = applyRoll(g, 5);
    expect(moves).toEqual([]); // overshoot: no legal move, turn passes
    expect(currentPlayer(g)).toBe('yellow');
  });

  it('finishing a token grants an extra turn', () => {
    const g = game2();
    g.tokens.red[0] = 54;
    applyRoll(g, 2);
    const res = applyMove(g, 0);
    expect(res.finished).toBe(true);
    expect(res.extraTurn).toBe(true);
    expect(g.tokens.red[0]).toBe(HOME);
  });
});

describe('captures', () => {
  it('landing on an opponent captures it and grants an extra turn', () => {
    const g = game2();
    // yellow rel pos that maps onto red's abs cell 30: abs 30 = yellow rel 4
    g.tokens.red[0] = 27; // abs 27
    g.tokens.yellow[0] = 4; // abs 30
    expect(absTrackPos('yellow', 4)).toBe(30);
    applyRoll(g, 3); // red moves 27 -> 30
    const res = applyMove(g, 0);
    expect(res.captures).toEqual([{ color: 'yellow', tokenIndex: 0 }]);
    expect(g.tokens.yellow[0]).toBe(-1);
    expect(res.extraTurn).toBe(true);
  });

  it('safe cells protect tokens', () => {
    const g = game2();
    const safeAbs = 8; // star cell
    expect(SAFE_CELLS.has(safeAbs)).toBe(true);
    // yellow token sitting on abs 8: rel = (8 - 26 + 52) % 52 = 34
    g.tokens.yellow[0] = 34;
    g.tokens.red[0] = 5;
    applyRoll(g, 3); // red 5 -> 8
    const res = applyMove(g, 0);
    expect(res.captures).toEqual([]);
    expect(g.tokens.yellow[0]).toBe(34);
  });

  it('start cells are safe', () => {
    expect(SAFE_CELLS.has(START_OFFSET.red)).toBe(true);
    expect(SAFE_CELLS.has(START_OFFSET.yellow)).toBe(true);
  });

  it('home column tokens can never be captured', () => {
    const g = game2();
    g.tokens.yellow[0] = 52; // in yellow's home column
    expect(absTrackPos('yellow', 52)).toBeNull();
  });
});

describe('sixes', () => {
  it('three consecutive sixes forfeit the turn', () => {
    const g = game2();
    g.tokens.red[0] = 0;
    applyRoll(g, 6);
    applyMove(g, 0);
    applyRoll(g, 6);
    applyMove(g, 0);
    const outcome = applyRoll(g, 6);
    expect(outcome.forfeited).toBe(true);
    expect(currentPlayer(g)).toBe('yellow');
  });

  it('a six with no legal move still rolls again', () => {
    const g = game2();
    // All red tokens one step from home: a 6 overshoots everywhere.
    g.tokens.red = [55, 55, 55, 55];
    const outcome = applyRoll(g, 6);
    expect(outcome.moves).toEqual([]);
    expect(outcome.forfeited).toBe(false);
    expect(currentPlayer(g)).toBe('red');
    expect(g.phase).toBe('roll');
  });
});

describe('winning', () => {
  it('declares a winner when all four tokens are home', () => {
    const g = game2();
    g.tokens.red = [HOME, HOME, HOME, 54];
    applyRoll(g, 2);
    applyMove(g, 3);
    expect(g.winner).toBe('red');
    expect(g.phase).toBe('gameover');
  });
});

describe('geometry helpers', () => {
  it('start offsets land on distinct absolute cells', () => {
    const abs = new Set(Object.values(START_OFFSET));
    expect(abs.size).toBe(4);
  });

  it('legalMoves excludes finished tokens', () => {
    const g = game2();
    g.tokens.red = [HOME, 10, -1, -1];
    const moves = legalMoves(g, 3);
    expect(moves).toEqual([{ tokenIndex: 1, from: 10, to: 13 }]);
  });
});
