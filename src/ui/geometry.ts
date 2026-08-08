import type { PlayerColor } from '../game/types';

/** Board coordinates in cell units on a 15x15 grid: x = column, y = row. */
export interface Cell {
  x: number;
  y: number;
}

/**
 * The 52 main-track cells in movement order (clockwise),
 * index 0 = red's start square.
 */
export const TRACK_CELLS: Cell[] = [
  // bottom arm, left column, moving up (red start first)
  { x: 6, y: 13 }, { x: 6, y: 12 }, { x: 6, y: 11 }, { x: 6, y: 10 }, { x: 6, y: 9 },
  // left arm, bottom row, moving left
  { x: 5, y: 8 }, { x: 4, y: 8 }, { x: 3, y: 8 }, { x: 2, y: 8 }, { x: 1, y: 8 }, { x: 0, y: 8 },
  // left arm, middle-outer (green home entrance)
  { x: 0, y: 7 },
  // left arm, top row, moving right (green start at index 13)
  { x: 0, y: 6 }, { x: 1, y: 6 }, { x: 2, y: 6 }, { x: 3, y: 6 }, { x: 4, y: 6 }, { x: 5, y: 6 },
  // top arm, left column, moving up
  { x: 6, y: 5 }, { x: 6, y: 4 }, { x: 6, y: 3 }, { x: 6, y: 2 }, { x: 6, y: 1 }, { x: 6, y: 0 },
  // top arm, middle-outer (yellow home entrance)
  { x: 7, y: 0 },
  // top arm, right column, moving down (yellow start at index 26)
  { x: 8, y: 0 }, { x: 8, y: 1 }, { x: 8, y: 2 }, { x: 8, y: 3 }, { x: 8, y: 4 }, { x: 8, y: 5 },
  // right arm, top row, moving right
  { x: 9, y: 6 }, { x: 10, y: 6 }, { x: 11, y: 6 }, { x: 12, y: 6 }, { x: 13, y: 6 }, { x: 14, y: 6 },
  // right arm, middle-outer (blue home entrance)
  { x: 14, y: 7 },
  // right arm, bottom row, moving left (blue start at index 39)
  { x: 14, y: 8 }, { x: 13, y: 8 }, { x: 12, y: 8 }, { x: 11, y: 8 }, { x: 10, y: 8 }, { x: 9, y: 8 },
  // bottom arm, right column, moving down
  { x: 8, y: 9 }, { x: 8, y: 10 }, { x: 8, y: 11 }, { x: 8, y: 12 }, { x: 8, y: 13 },
  // bottom row + red home entrance
  { x: 8, y: 14 }, { x: 7, y: 14 }, { x: 6, y: 14 },
];

/** Home column cells (relative positions 51..55) per color, in order. */
export const HOME_COLUMNS: Record<PlayerColor, Cell[]> = {
  red: [
    { x: 7, y: 13 }, { x: 7, y: 12 }, { x: 7, y: 11 }, { x: 7, y: 10 }, { x: 7, y: 9 },
  ],
  green: [
    { x: 1, y: 7 }, { x: 2, y: 7 }, { x: 3, y: 7 }, { x: 4, y: 7 }, { x: 5, y: 7 },
  ],
  yellow: [
    { x: 7, y: 1 }, { x: 7, y: 2 }, { x: 7, y: 3 }, { x: 7, y: 4 }, { x: 7, y: 5 },
  ],
  blue: [
    { x: 13, y: 7 }, { x: 12, y: 7 }, { x: 11, y: 7 }, { x: 10, y: 7 }, { x: 9, y: 7 },
  ],
};

/** Yard top-left corner per color (6x6 area). */
export const YARD_ORIGIN: Record<PlayerColor, Cell> = {
  green: { x: 0, y: 0 },
  yellow: { x: 9, y: 0 },
  red: { x: 0, y: 9 },
  blue: { x: 9, y: 9 },
};

/** The 4 resting spots inside a yard (centers, cell units). */
export function yardSpots(color: PlayerColor): Cell[] {
  const o = YARD_ORIGIN[color];
  return [
    { x: o.x + 2, y: o.y + 2 },
    { x: o.x + 4, y: o.y + 2 },
    { x: o.x + 2, y: o.y + 4 },
    { x: o.x + 4, y: o.y + 4 },
  ];
}

/** Where finished tokens rest inside the center triangle. */
export function homeSpot(color: PlayerColor, tokenIndex: number): Cell {
  const spread = (tokenIndex - 1.5) * 0.42;
  switch (color) {
    case 'red':
      return { x: 7.5 + spread, y: 8.52 };
    case 'yellow':
      return { x: 7.5 + spread, y: 6.48 };
    case 'green':
      return { x: 6.48, y: 7.5 + spread };
    case 'blue':
      return { x: 8.52, y: 7.5 + spread };
  }
}

export const STAR_CELLS = [8, 21, 34, 47];
