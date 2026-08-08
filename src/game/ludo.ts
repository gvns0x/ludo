import type { GameState, Move, MoveResult, PlayerColor, RollOutcome } from './types';

export const TRACK_LEN = 52;
export const HOME = 56;
export const HOME_COLUMN_START = 51;

/** Absolute track index of each player's start square. */
export const START_OFFSET: Record<PlayerColor, number> = {
  red: 0,
  green: 13,
  yellow: 26,
  blue: 39,
};

/** Absolute track indices where tokens cannot be captured (starts + stars). */
export const SAFE_CELLS = new Set([0, 8, 13, 21, 26, 34, 39, 47]);

/** Colors used for a given player count: opposite corners for 2 players. */
export function colorsForPlayerCount(count: number): PlayerColor[] {
  if (count === 2) return ['red', 'yellow'];
  if (count === 3) return ['red', 'green', 'yellow'];
  return ['red', 'green', 'yellow', 'blue'];
}

export function createGame(players: PlayerColor[]): GameState {
  const tokens = {} as GameState['tokens'];
  for (const p of players) tokens[p] = [-1, -1, -1, -1];
  return {
    players,
    tokens,
    current: 0,
    dice: null,
    sixChain: 0,
    winner: null,
    phase: 'roll',
  };
}

export function currentPlayer(state: GameState): PlayerColor {
  return state.players[state.current];
}

/** Absolute track cell (0..51) for a relative position, or null if off-track. */
export function absTrackPos(color: PlayerColor, rel: number): number | null {
  if (rel < 0 || rel > 50) return null;
  return (START_OFFSET[color] + rel) % TRACK_LEN;
}

export function legalMoves(state: GameState, dice: number): Move[] {
  const color = currentPlayer(state);
  const moves: Move[] = [];
  state.tokens[color].forEach((pos, tokenIndex) => {
    if (pos === HOME) return;
    if (pos === -1) {
      if (dice === 6) moves.push({ tokenIndex, from: -1, to: 0 });
      return;
    }
    const to = pos + dice;
    if (to <= HOME) moves.push({ tokenIndex, from: pos, to });
  });
  return moves;
}

function advanceTurn(state: GameState): void {
  state.current = (state.current + 1) % state.players.length;
  state.sixChain = 0;
  state.dice = null;
  state.phase = 'roll';
}

/**
 * Register a dice roll for the current player.
 * Returns the available moves; when empty the turn has already been resolved
 * (either passed to the next player, or the same player rolls again on a 6).
 */
export function applyRoll(state: GameState, dice: number): RollOutcome {
  if (state.phase !== 'roll') throw new Error(`applyRoll in phase ${state.phase}`);

  if (dice === 6) {
    state.sixChain += 1;
    if (state.sixChain >= 3) {
      advanceTurn(state);
      return { moves: [], forfeited: true };
    }
  } else {
    state.sixChain = 0;
  }

  const moves = legalMoves(state, dice);
  if (moves.length === 0) {
    if (dice === 6) {
      // A six always grants another roll even without a legal move.
      state.dice = null;
      state.phase = 'roll';
    } else {
      advanceTurn(state);
    }
    return { moves: [], forfeited: false };
  }

  state.dice = dice;
  state.phase = 'move';
  return { moves, forfeited: false };
}

/**
 * Apply the chosen move for the current player (phase must be 'move').
 */
export function applyMove(state: GameState, tokenIndex: number): MoveResult {
  if (state.phase !== 'move' || state.dice === null) {
    throw new Error(`applyMove in phase ${state.phase}`);
  }
  const color = currentPlayer(state);
  const dice = state.dice;
  const move = legalMoves(state, dice).find((m) => m.tokenIndex === tokenIndex);
  if (!move) throw new Error(`Illegal move for token ${tokenIndex}`);

  state.tokens[color][tokenIndex] = move.to;

  const captures: MoveResult['captures'] = [];
  const abs = absTrackPos(color, move.to);
  if (abs !== null && !SAFE_CELLS.has(abs)) {
    for (const other of state.players) {
      if (other === color) continue;
      state.tokens[other].forEach((pos, i) => {
        if (absTrackPos(other, pos) === abs) {
          state.tokens[other][i] = -1;
          captures.push({ color: other, tokenIndex: i });
        }
      });
    }
  }

  const finished = move.to === HOME;

  if (state.tokens[color].every((p) => p === HOME)) {
    state.winner = color;
    state.phase = 'gameover';
    state.dice = null;
    return { captures, finished, extraTurn: false };
  }

  const extraTurn = dice === 6 || captures.length > 0 || finished;
  state.dice = null;
  if (extraTurn) {
    state.phase = 'roll';
  } else {
    advanceTurn(state);
  }
  return { captures, finished, extraTurn };
}
