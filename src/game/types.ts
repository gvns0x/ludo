export type PlayerColor = 'red' | 'green' | 'yellow' | 'blue';

/**
 * Token position encoding:
 *  -1      in the yard (not yet entered)
 *  0..50   on the main track, relative to the player's own start square
 *  51..55  in the player's home column
 *  56      home (finished)
 */
export type TokenPos = number;

export type Phase = 'roll' | 'move' | 'gameover';

export interface GameState {
  /** Turn order. */
  players: PlayerColor[];
  tokens: Record<PlayerColor, TokenPos[]>;
  /** Index into players of whose turn it is. */
  current: number;
  /** The pending dice value while phase === 'move'. */
  dice: number | null;
  /** Consecutive sixes rolled by the current player. */
  sixChain: number;
  winner: PlayerColor | null;
  phase: Phase;
}

export interface Move {
  tokenIndex: number;
  from: TokenPos;
  to: TokenPos;
}

export interface MoveResult {
  /** Opponent tokens sent back to their yard: color + token index. */
  captures: { color: PlayerColor; tokenIndex: number }[];
  /** True if the moved token reached home (pos 56). */
  finished: boolean;
  /** True if the same player rolls again. */
  extraTurn: boolean;
}

export interface RollOutcome {
  /** Moves the player may choose from. Empty means the turn advanced. */
  moves: Move[];
  /** True when the player forfeited due to three consecutive sixes. */
  forfeited: boolean;
}
