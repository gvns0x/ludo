import type { GameState, PlayerColor } from '../game/types';
import { absTrackPos, HOME, HOME_COLUMN_START, START_OFFSET } from '../game/ludo';
import {
  Cell,
  HOME_COLUMNS,
  homeSpot,
  STAR_CELLS,
  TRACK_CELLS,
  YARD_ORIGIN,
  yardSpots,
} from './geometry';

export const PLAYER_COLORS: Record<PlayerColor, string> = {
  red: '#e0453a',
  green: '#3fa64b',
  yellow: '#f0b400',
  blue: '#2f6fd6',
};

const PLAYER_COLORS_DARK: Record<PlayerColor, string> = {
  red: '#a92c23',
  green: '#2c7a36',
  yellow: '#b98a00',
  blue: '#1f4f9e',
};

const SVG_NS = 'http://www.w3.org/2000/svg';

function el<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/** Board cell (center) for a token at the given relative position. */
export function cellForToken(color: PlayerColor, tokenIndex: number, pos: number): Cell {
  if (pos === -1) return yardSpots(color)[tokenIndex];
  if (pos === HOME) return homeSpot(color, tokenIndex);
  if (pos >= HOME_COLUMN_START) {
    const c = HOME_COLUMNS[color][pos - HOME_COLUMN_START];
    return { x: c.x + 0.5, y: c.y + 0.5 };
  }
  const abs = absTrackPos(color, pos)!;
  const c = TRACK_CELLS[abs];
  return { x: c.x + 0.5, y: c.y + 0.5 };
}

/** All cells a token passes through moving from -> to (inclusive of destination). */
export function pathCells(color: PlayerColor, tokenIndex: number, from: number, to: number): Cell[] {
  const cells: Cell[] = [];
  if (from === -1) {
    cells.push(cellForToken(color, tokenIndex, 0));
    return cells;
  }
  for (let p = from + 1; p <= to; p++) cells.push(cellForToken(color, tokenIndex, p));
  return cells;
}

export interface BoardCallbacks {
  onTokenTap: (color: PlayerColor, tokenIndex: number) => void;
}

export class Board {
  readonly svg: SVGSVGElement;
  private tokenLayer: SVGGElement;
  private tokens = new Map<string, SVGGElement>();
  private yardMarks = new Map<PlayerColor, SVGRectElement>();
  /** Overridden positions while a token animates. */
  private animating = new Map<string, Cell>();

  constructor(container: HTMLElement, private callbacks: BoardCallbacks) {
    this.svg = el('svg', { viewBox: '0 0 15 15', class: 'board' });
    this.drawStatic();
    this.tokenLayer = el('g');
    this.svg.appendChild(this.tokenLayer);
    container.appendChild(this.svg);
  }

  private drawStatic(): void {
    const bg = el('rect', { x: 0, y: 0, width: 15, height: 15, rx: 0.4, fill: '#fdfaf3' });
    this.svg.appendChild(bg);

    // Yards
    for (const color of ['red', 'green', 'yellow', 'blue'] as PlayerColor[]) {
      const o = YARD_ORIGIN[color];
      const g = el('g');
      g.appendChild(
        el('rect', {
          x: o.x, y: o.y, width: 6, height: 6, rx: 0.3,
          fill: PLAYER_COLORS[color],
        }),
      );
      g.appendChild(
        el('rect', {
          x: o.x + 0.9, y: o.y + 0.9, width: 4.2, height: 4.2, rx: 0.35,
          fill: '#fdfaf3',
        }),
      );
      for (const s of yardSpots(color)) {
        g.appendChild(
          el('circle', {
            cx: s.x, cy: s.y, r: 0.55,
            fill: '#fff', stroke: PLAYER_COLORS[color], 'stroke-width': 0.12,
          }),
        );
      }
      this.svg.appendChild(g);
    }

    // Track cells
    TRACK_CELLS.forEach((c, i) => {
      const startColor = (Object.entries(START_OFFSET) as [PlayerColor, number][]).find(
        ([, off]) => off === i,
      )?.[0];
      this.svg.appendChild(
        el('rect', {
          x: c.x, y: c.y, width: 1, height: 1,
          fill: startColor ? PLAYER_COLORS[startColor] : '#ffffff',
          stroke: '#c9c2b4', 'stroke-width': 0.045,
        }),
      );
      if (STAR_CELLS.includes(i) || startColor) {
        this.svg.appendChild(this.star(c.x + 0.5, c.y + 0.5, startColor ? '#ffffff' : '#b9b1a0'));
      }
    });

    // Home columns
    for (const color of ['red', 'green', 'yellow', 'blue'] as PlayerColor[]) {
      for (const c of HOME_COLUMNS[color]) {
        this.svg.appendChild(
          el('rect', {
            x: c.x, y: c.y, width: 1, height: 1,
            fill: PLAYER_COLORS[color], stroke: '#c9c2b4', 'stroke-width': 0.045,
          }),
        );
      }
    }

    // Center home triangles
    const center = '7.5,7.5';
    const tris: [PlayerColor, string][] = [
      ['yellow', `6,6 9,6 ${center}`],
      ['blue', `9,6 9,9 ${center}`],
      ['red', `6,9 9,9 ${center}`],
      ['green', `6,6 6,9 ${center}`],
    ];
    for (const [color, points] of tris) {
      this.svg.appendChild(
        el('polygon', { points, fill: PLAYER_COLORS[color], stroke: '#fdfaf3', 'stroke-width': 0.06 }),
      );
    }

    // Per-yard "your turn" markers (hidden until setActivePlayer)
    for (const color of ['red', 'green', 'yellow', 'blue'] as PlayerColor[]) {
      const o = YARD_ORIGIN[color];
      const mark = el('rect', {
        x: o.x + 0.22, y: o.y + 0.22, width: 5.56, height: 5.56, rx: 0.32,
        fill: 'none', stroke: '#ffffff', 'stroke-width': 0.3,
        class: 'yard-active',
      });
      mark.style.display = 'none';
      this.svg.appendChild(mark);
      this.yardMarks.set(color, mark);
    }
  }

  /** Pulse a marker around the yard of the player whose turn it is. */
  setActivePlayer(color: PlayerColor | null): void {
    for (const [c, mark] of this.yardMarks) {
      mark.style.display = c === color ? '' : 'none';
    }
  }

  private star(cx: number, cy: number, fill: string): SVGElement {
    const pts: string[] = [];
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 0.38 : 0.16;
      const a = (Math.PI / 5) * i - Math.PI / 2;
      pts.push(`${(cx + r * Math.cos(a)).toFixed(3)},${(cy + r * Math.sin(a)).toFixed(3)}`);
    }
    return el('polygon', { points: pts.join(' '), fill, opacity: 0.85 });
  }

  private tokenKey(color: PlayerColor, i: number): string {
    return `${color}-${i}`;
  }

  /** Re-render all tokens from state (skipping any that are mid-animation). */
  render(state: GameState): void {
    // Group tokens by cell so stacked tokens fan out
    const occupancy = new Map<string, { color: PlayerColor; i: number; cell: Cell }[]>();
    for (const color of state.players) {
      state.tokens[color].forEach((pos, i) => {
        const key = this.tokenKey(color, i);
        const cell = this.animating.get(key) ?? cellForToken(color, i, pos);
        const cellKey = `${cell.x.toFixed(2)}:${cell.y.toFixed(2)}`;
        if (!occupancy.has(cellKey)) occupancy.set(cellKey, []);
        occupancy.get(cellKey)!.push({ color, i, cell });
      });
    }

    const seen = new Set<string>();
    for (const group of occupancy.values()) {
      group.forEach((t, gi) => {
        const key = this.tokenKey(t.color, t.i);
        seen.add(key);
        let node = this.tokens.get(key);
        if (!node) {
          node = this.makeToken(t.color, t.i);
          this.tokens.set(key, node);
          this.tokenLayer.appendChild(node);
        }
        const n = group.length;
        let ox = 0;
        let oy = 0;
        let scale = 1;
        if (n > 1 && !this.animating.has(key)) {
          scale = 0.72;
          const angle = (gi / n) * Math.PI * 2;
          ox = 0.2 * Math.cos(angle);
          oy = 0.2 * Math.sin(angle);
        }
        node.setAttribute(
          'transform',
          `translate(${t.cell.x + ox} ${t.cell.y + oy}) scale(${scale})`,
        );
      });
    }
    // Remove tokens of players not in the game
    for (const [key, node] of this.tokens) {
      if (!seen.has(key)) {
        node.remove();
        this.tokens.delete(key);
      }
    }
  }

  private makeToken(color: PlayerColor, i: number): SVGGElement {
    const g = el('g', { class: 'token' }) as SVGGElement;
    g.appendChild(el('circle', { cx: 0, cy: 0.06, r: 0.4, fill: 'rgba(0,0,0,0.25)' }));
    g.appendChild(
      el('circle', {
        cx: 0, cy: 0, r: 0.4,
        fill: PLAYER_COLORS[color], stroke: PLAYER_COLORS_DARK[color], 'stroke-width': 0.09,
      }),
    );
    g.appendChild(el('circle', { cx: 0, cy: 0, r: 0.17, fill: '#fff', opacity: 0.9 }));
    const ring = el('circle', {
      cx: 0, cy: 0, r: 0.58, fill: 'none',
      stroke: '#2b2118', 'stroke-width': 0.14, 'stroke-dasharray': '0.2 0.12',
      class: 'token-ring',
    });
    ring.style.display = 'none';
    g.appendChild(ring);
    g.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.callbacks.onTokenTap(color, i);
    });
    return g;
  }

  setHighlights(keys: { color: PlayerColor; tokenIndex: number }[]): void {
    const next = new Set(keys.map((k) => this.tokenKey(k.color, k.tokenIndex)));
    for (const [key, node] of this.tokens) {
      const ring = node.querySelector('.token-ring') as SVGCircleElement | null;
      const on = next.has(key);
      if (ring) ring.style.display = on ? '' : 'none';
      node.classList.toggle('token-active', on);
    }
  }

  /** Animate a token hopping through the given cells. */
  async animateMove(color: PlayerColor, tokenIndex: number, cells: Cell[]): Promise<void> {
    const key = this.tokenKey(color, tokenIndex);
    const node = this.tokens.get(key);
    if (!node || cells.length === 0) return;

    const start = this.animating.get(key) ?? this.currentCell(node);
    let from = start;
    node.parentElement && this.tokenLayer.appendChild(node); // raise to top

    for (const to of cells) {
      await this.hop(node, key, from, to);
      from = to;
    }
    this.animating.delete(key);
  }

  private currentCell(node: SVGGElement): Cell {
    const m = /translate\(([-\d.]+) ([-\d.]+)\)/.exec(node.getAttribute('transform') ?? '');
    return m ? { x: parseFloat(m[1]), y: parseFloat(m[2]) } : { x: 7.5, y: 7.5 };
  }

  private hop(node: SVGGElement, key: string, from: Cell, to: Cell): Promise<void> {
    const duration = 170;
    return new Promise((resolve) => {
      const t0 = performance.now();
      const step = (now: number) => {
        const t = Math.min((now - t0) / duration, 1);
        const ease = t * (2 - t);
        const x = from.x + (to.x - from.x) * ease;
        const y = from.y + (to.y - from.y) * ease;
        const lift = Math.sin(t * Math.PI) * 0.25;
        const scale = 1 + Math.sin(t * Math.PI) * 0.25;
        this.animating.set(key, { x, y });
        node.setAttribute('transform', `translate(${x} ${y - lift}) scale(${scale})`);
        if (t < 1) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });
  }
}
