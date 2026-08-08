import './style.css';
import QRCode from 'qrcode';
import type { GameState, Move, PlayerColor } from './game/types';
import {
  applyMove,
  applyRoll,
  colorsForPlayerCount,
  createGame,
  currentPlayer,
} from './game/ludo';
import { Board, cellForToken, pathCells, PLAYER_COLORS } from './ui/board';
import { DiceTray } from './dice/DiceTray';
import { RemoteHub } from './remote/host';
import { remoteUrlForRoom } from './remote/protocol';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const setupEl = $('setup');
const playArea = $('play-area');
const statusEl = $('status');
const turnChip = $('turn-chip');
const diceWrap = $('dice-wrap');
const diceHint = $('dice-hint');
const btnConnect = $('btn-connect');
const connectModal = $('connect-modal');
const winnerOverlay = $('winner');

const NAMES: Record<PlayerColor, string> = {
  red: 'Red',
  green: 'Green',
  yellow: 'Yellow',
  blue: 'Blue',
};

let state: GameState | null = null;
let board: Board | null = null;
let tray: DiceTray | null = null;
let hub: RemoteHub | null = null;
let pendingMoves: Move[] = [];
let lastRoll: { color: PlayerColor; value: number } | null = null;
let busy = false; // token animation in progress

// ---------- setup screen ----------

const ALL_COLORS: PlayerColor[] = ['red', 'green', 'yellow', 'blue'];

let chosenPlayers = 0;
/** Color picked by each player (index = turn order). */
let playerColors: PlayerColor[] = [];

for (const btn of document.querySelectorAll<HTMLButtonElement>('.choice')) {
  btn.addEventListener('click', () => {
    chosenPlayers = Number(btn.dataset.players);
    document.querySelectorAll('.choice').forEach((b) => b.classList.remove('selected'));
    btn.classList.add('selected');
    buildColorRows(chosenPlayers);
    $('color-select').hidden = false;
    $<HTMLButtonElement>('btn-start').disabled = false;
  });
}

function buildColorRows(count: number): void {
  playerColors = colorsForPlayerCount(count).slice();
  const rows = $('color-rows');
  rows.innerHTML = '';
  for (let p = 0; p < count; p++) {
    const row = document.createElement('div');
    row.className = 'color-row';

    const label = document.createElement('span');
    label.className = 'color-row-label';
    label.textContent = `Player ${p + 1}`;
    row.appendChild(label);

    const swatches = document.createElement('div');
    swatches.className = 'swatches';
    for (const color of ALL_COLORS) {
      const swatch = document.createElement('button');
      swatch.type = 'button';
      swatch.className = 'swatch';
      swatch.dataset.color = color;
      swatch.style.background = PLAYER_COLORS[color];
      swatch.setAttribute('aria-label', `${NAMES[color]} for player ${p + 1}`);
      swatch.addEventListener('click', () => pickColor(p, color));
      swatches.appendChild(swatch);
    }
    row.appendChild(swatches);
    rows.appendChild(row);
  }
  refreshSwatches();
}

function pickColor(player: number, color: PlayerColor): void {
  const holder = playerColors.indexOf(color);
  if (holder === player) return;
  // If another player holds this color, they take this player's old one.
  if (holder !== -1) playerColors[holder] = playerColors[player];
  playerColors[player] = color;
  refreshSwatches();
}

function refreshSwatches(): void {
  const rows = $('color-rows').querySelectorAll('.color-row');
  rows.forEach((row, p) => {
    for (const swatch of row.querySelectorAll<HTMLButtonElement>('.swatch')) {
      const color = swatch.dataset.color as PlayerColor;
      swatch.classList.toggle('selected', playerColors[p] === color);
      swatch.classList.toggle('taken', playerColors[p] !== color && playerColors.includes(color));
    }
  });
}

$('btn-start').addEventListener('click', () => {
  if (!chosenPlayers) return;
  startGame(playerColors.slice());
});

function startGame(colors: PlayerColor[]): void {
  state = createGame(colors);
  setupEl.hidden = true;
  playArea.hidden = false;
  statusEl.hidden = false;
  turnChip.hidden = false;
  btnConnect.hidden = false;
  winnerOverlay.hidden = true;

  if (!board) {
    board = new Board($('board-container'), {
      onTokenTap: (color, tokenIndex) => onTokenTap(color, tokenIndex),
    });
  }
  if (!tray) {
    tray = new DiceTray($('dice-canvas') as unknown as HTMLCanvasElement);
    window.addEventListener('resize', () => tray?.resize());
    setupLocalThrow();
  }
  updateLayout();
  board.render(state);
  refreshTurnUi();
  broadcast();
}

/**
 * With no phones connected the dice tray sits below the board (stacked);
 * once phones throw remotely it overlays the board center instead.
 */
function updateLayout(): void {
  const overlay = (hub?.connectionCount ?? 0) > 0;
  playArea.classList.toggle('overlay', overlay);
  playArea.classList.toggle('stacked', !overlay);
  tray?.resize();
}

// ---------- dice throwing ----------

function canThrowNow(): boolean {
  return !!state && state.phase === 'roll' && !tray!.isRolling && !busy;
}

function setupLocalThrow(): void {
  const canvas = $('dice-canvas');
  let start: { x: number; y: number; t: number } | null = null;

  canvas.addEventListener('pointerdown', (e) => {
    if (!canThrowNow()) return;
    start = { x: e.clientX, y: e.clientY, t: performance.now() };
    canvas.setPointerCapture(e.pointerId);
  });

  canvas.addEventListener('pointerup', (e) => {
    if (!start || !canThrowNow()) {
      start = null;
      return;
    }
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    const dt = Math.max(performance.now() - start.t, 40);
    start = null;
    const dist = Math.hypot(dx, dy);
    if (dist < 12) {
      // Tap: random fling
      const a = Math.random() * Math.PI * 2;
      void doThrow({ dirX: Math.cos(a), dirZ: Math.sin(a), strength: 0.55 + Math.random() * 0.35 });
    } else {
      const speed = dist / dt; // px per ms
      void doThrow({
        dirX: dx,
        dirZ: dy,
        strength: Math.min(speed / 2.2, 1),
      });
    }
  });
}

async function doThrow(params: { dirX: number; dirZ: number; strength: number }): Promise<void> {
  if (!state || !tray || !canThrowNow()) return;
  const color = currentPlayer(state);
  setStatus(`${NAMES[color]} is throwing…`);
  diceHint.hidden = true;
  diceWrap.classList.remove('throwable');
  broadcast();

  const value = await tray.throw(params);
  lastRoll = { color, value };
  handleRolled(value);
}

function handleRolled(value: number): void {
  if (!state) return;
  const color = currentPlayer(state);
  const outcome = applyRoll(state, value);

  if (outcome.forfeited) {
    setStatus(`${NAMES[color]} rolled three sixes — turn forfeited!`);
    setTimeout(() => refreshTurnUi(), 1400);
    broadcast();
    return;
  }

  if (outcome.moves.length === 0) {
    if (state.phase === 'roll' && currentPlayer(state) === color) {
      setStatus(`${NAMES[color]} rolled a 6 — but no move. Roll again!`);
    } else {
      setStatus(`${NAMES[color]} rolled ${value} — no moves.`);
    }
    setTimeout(() => refreshTurnUi(), 1400);
    broadcast();
    return;
  }

  pendingMoves = outcome.moves;
  setStatus(`${NAMES[color]} rolled ${value} — pick a token`);
  board!.setHighlights(outcome.moves.map((m) => ({ color, tokenIndex: m.tokenIndex })));
  broadcast();

  // Auto-play when there's no real choice: a single move, or all moves are
  // identical yard entries (any token entering lands on the same start cell).
  const noChoice =
    outcome.moves.length === 1 || outcome.moves.every((m) => m.from === -1);
  if (noChoice) {
    const first = outcome.moves[0];
    setTimeout(() => void playMove(first.tokenIndex), 600);
  }
}

// ---------- token movement ----------

function onTokenTap(color: PlayerColor, tokenIndex: number): void {
  if (!state || state.phase !== 'move' || busy) return;
  if (color !== currentPlayer(state)) return;
  if (!pendingMoves.some((m) => m.tokenIndex === tokenIndex)) return;
  void playMove(tokenIndex);
}

async function playMove(tokenIndex: number): Promise<void> {
  if (!state || !board || busy || state.phase !== 'move') return;
  const color = currentPlayer(state);
  const move = pendingMoves.find((m) => m.tokenIndex === tokenIndex);
  if (!move) return;

  busy = true;
  pendingMoves = [];
  board.setHighlights([]);

  await board.animateMove(color, tokenIndex, pathCells(color, tokenIndex, move.from, move.to));

  const result = applyMove(state, tokenIndex);
  board.render(state);

  if (result.captures.length > 0) {
    const victim = result.captures[0];
    setStatus(`${NAMES[color]} captured ${NAMES[victim.color]}! Roll again.`);
    for (const cap of result.captures) {
      void board.animateMove(cap.color, cap.tokenIndex, [
        cellForToken(cap.color, cap.tokenIndex, -1),
      ]);
    }
  } else if (result.finished) {
    setStatus(`${NAMES[color]} got a token home! Roll again.`);
  }

  busy = false;

  if (state.winner) {
    showWinner(state.winner);
  } else if (result.captures.length === 0 && !result.finished) {
    refreshTurnUi();
  } else {
    setTimeout(() => refreshTurnUi(), 1200);
  }
  broadcast();
}

// ---------- UI helpers ----------

function refreshTurnUi(): void {
  if (!state) return;
  if (state.phase === 'gameover') return;
  const color = currentPlayer(state);
  turnChip.textContent = `${NAMES[color]}'s turn`;
  turnChip.style.background = PLAYER_COLORS[color];
  turnChip.style.setProperty('--chip-glow', `${PLAYER_COLORS[color]}99`);
  board?.setActivePlayer(color);
  if (state.phase === 'roll') {
    const remote = hub?.hasClaim(color);
    setStatus(remote ? `${NAMES[color]}: throw from your phone (or here)` : `${NAMES[color]}: throw the dice!`);
    diceWrap.classList.add('throwable');
    diceHint.hidden = false;
  } else {
    diceWrap.classList.remove('throwable');
    diceHint.hidden = true;
  }
  broadcast();
}

function setStatus(text: string): void {
  statusEl.textContent = text;
}

function showWinner(color: PlayerColor): void {
  $('winner-text').textContent = `${NAMES[color]} wins! 🎉`;
  winnerOverlay.hidden = false;
  diceWrap.classList.remove('throwable');
  board?.setActivePlayer(null);
}

$('btn-again').addEventListener('click', () => {
  winnerOverlay.hidden = true;
  playArea.hidden = true;
  statusEl.hidden = true;
  turnChip.hidden = true;
  setupEl.hidden = false;
  state = null;
  lastRoll = null;
  broadcast();
});

// ---------- remote phones ----------

btnConnect.addEventListener('click', () => {
  connectModal.hidden = false;
  ensureHub();
});

$('btn-close-connect').addEventListener('click', () => {
  connectModal.hidden = true;
});

function ensureHub(): void {
  if (hub) return;
  $('room-code').textContent = '····';
  hub = new RemoteHub({
    onReady: (code) => {
      $('room-code').textContent = code;
      const url = remoteUrlForRoom(code);
      $('remote-link').textContent = url;
      void QRCode.toCanvas($('qr-canvas'), url, { width: 220, margin: 1 });
      broadcast();
    },
    onError: (message) => {
      setStatus(`Phone connection error: ${message}`);
    },
    onThrow: (color, params) => {
      if (!state || currentPlayer(state) !== color) return;
      void doThrow(params);
    },
    onClaimsChanged: (claims) => {
      renderClaimDots(claims);
      refreshTurnUi();
    },
    onConnectionsChanged: () => {
      updateLayout();
    },
  });
  renderClaimDots(new Map());
}

function renderClaimDots(claims: Map<PlayerColor, string>): void {
  const holder = $('claim-dots');
  holder.innerHTML = '';
  if (!state) return;
  for (const color of state.players) {
    const dot = document.createElement('div');
    dot.className = 'claim-dot' + (claims.has(color) ? ' claimed' : '');
    dot.style.background = PLAYER_COLORS[color];
    dot.title = NAMES[color];
    holder.appendChild(dot);
  }
}

// Test hook: open the page with ?debug and call __ludoDebug.roll(6) in the
// console to force a dice value (skips the physics simulation).
if (new URLSearchParams(location.search).has('debug')) {
  (window as unknown as Record<string, unknown>).__ludoDebug = {
    roll: (value: number) => {
      if (!state || !canThrowNow()) return 'cannot roll now';
      lastRoll = { color: currentPlayer(state), value };
      handleRolled(value);
      return `rolled ${value}`;
    },
    state: () => state,
  };
}

function broadcast(): void {
  if (!hub || !state) return;
  hub.updateState({
    players: state.players,
    turn: currentPlayer(state),
    phase: state.phase,
    rolling: tray?.isRolling ?? false,
    lastRoll,
    winner: state.winner,
  });
}
