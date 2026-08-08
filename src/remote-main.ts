import './style.css';
import { Peer, type DataConnection } from 'peerjs';
import type { PlayerColor } from './game/types';
import { ControllerMessage, HostMessage, peerIdForRoom } from './remote/protocol';

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

const joinScreen = $('join-screen');
const pickScreen = $('pick-screen');
const throwScreen = $('throw-screen');
const joinStatus = $('join-status');
const roomInput = $<HTMLInputElement>('room-input');
const throwStatus = $('throw-status');
const throwArea = $('throw-area');
const throwHint = $('throw-hint');
const lastRollEl = $('last-roll');
const btnMotion = $<HTMLButtonElement>('btn-motion');

const NAMES: Record<PlayerColor, string> = {
  red: 'Red',
  green: 'Green',
  yellow: 'Yellow',
  blue: 'Blue',
};
const COLOR_HEX: Record<PlayerColor, string> = {
  red: '#e0453a',
  green: '#3fa64b',
  yellow: '#f0b400',
  blue: '#2f6fd6',
};

let conn: DataConnection | null = null;
let myColor: PlayerColor | null = null;
let latest: Extract<HostMessage, { type: 'state' }> | null = null;
let lastThrowAt = 0;

// Prefill room code from ?room=XXXX
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) roomInput.value = urlRoom.toUpperCase();

$('btn-join').addEventListener('click', connect);
roomInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') connect();
});

function connect(): void {
  const code = roomInput.value.trim().toUpperCase();
  if (code.length !== 4) {
    joinStatus.textContent = 'Enter the 4-letter room code shown on the game screen.';
    return;
  }
  joinStatus.textContent = 'Connecting…';

  const peer = new Peer();
  peer.on('open', () => {
    conn = peer.connect(peerIdForRoom(code), { reliable: true });
    conn.on('open', () => {
      joinStatus.textContent = '';
      send({ type: 'hello' });
    });
    conn.on('data', (data) => handleHostMessage(data as HostMessage));
    conn.on('close', () => {
      showScreen('join');
      joinStatus.textContent = 'Disconnected from the game.';
      myColor = null;
    });
  });
  peer.on('error', (err) => {
    joinStatus.textContent =
      err.type === 'peer-unavailable'
        ? 'Room not found. Check the code and make sure the game is open.'
        : `Connection error: ${err.type}`;
  });
}

function send(msg: ControllerMessage): void {
  if (conn?.open) conn.send(msg);
}

function handleHostMessage(msg: HostMessage): void {
  if (msg.type === 'error') {
    joinStatus.textContent = msg.message;
    return;
  }
  latest = msg;
  myColor = msg.yourColor;
  if (!myColor) {
    renderColorPick(msg);
    showScreen('pick');
  } else {
    renderThrowScreen(msg);
    showScreen('throw');
  }
}

function showScreen(name: 'join' | 'pick' | 'throw'): void {
  joinScreen.hidden = name !== 'join';
  pickScreen.hidden = name !== 'pick';
  throwScreen.hidden = name !== 'throw';
}

function renderColorPick(msg: Extract<HostMessage, { type: 'state' }>): void {
  const holder = $('color-buttons');
  holder.innerHTML = '';
  for (const color of msg.players) {
    const btn = document.createElement('button');
    btn.className = 'color-btn';
    btn.style.background = COLOR_HEX[color];
    btn.textContent = NAMES[color];
    btn.disabled = msg.claimed.includes(color);
    btn.addEventListener('click', () => send({ type: 'claim', color }));
    holder.appendChild(btn);
  }
}

function renderThrowScreen(msg: Extract<HostMessage, { type: 'state' }>): void {
  const mine = myColor!;
  document.body.style.background = `radial-gradient(circle at 50% 20%, ${COLOR_HEX[mine]}66 0%, #14532d 60%, #0d3d20 100%)`;

  if (msg.winner) {
    throwStatus.textContent = msg.winner === mine ? 'You win! 🎉' : `${NAMES[msg.winner]} wins!`;
    throwArea.classList.remove('my-turn');
    throwArea.classList.add('disabled');
    throwHint.textContent = '';
  } else if (msg.rolling) {
    throwStatus.textContent = 'Rolling…';
    throwArea.classList.remove('my-turn');
    throwArea.classList.add('disabled');
  } else if (msg.turn === mine && msg.phase === 'roll') {
    throwStatus.textContent = `Your turn, ${NAMES[mine]}!`;
    throwArea.classList.add('my-turn');
    throwArea.classList.remove('disabled');
    throwHint.textContent = 'Shake or swipe up to throw';
  } else if (msg.turn === mine && msg.phase === 'move') {
    throwStatus.textContent = 'Pick a token on the board';
    throwArea.classList.remove('my-turn');
    throwArea.classList.add('disabled');
  } else {
    throwStatus.textContent = `Waiting for ${NAMES[msg.turn]}…`;
    throwArea.classList.remove('my-turn');
    throwArea.classList.add('disabled');
  }

  if (msg.lastRoll) {
    lastRollEl.textContent = `${NAMES[msg.lastRoll.color]} rolled ${msg.lastRoll.value}`;
  }

  // Offer the iOS motion-permission button once we're on the throw screen
  if (needsMotionPermission() && !motionEnabled) btnMotion.hidden = false;
}

function canThrow(): boolean {
  return (
    !!latest &&
    !!myColor &&
    latest.turn === myColor &&
    latest.phase === 'roll' &&
    !latest.rolling &&
    !latest.winner &&
    performance.now() - lastThrowAt > 1200
  );
}

function doThrow(dirX: number, dirZ: number, strength: number): void {
  if (!canThrow()) return;
  lastThrowAt = performance.now();
  send({ type: 'throw', dirX, dirZ, strength });
  throwStatus.textContent = 'Rolling…';
  throwArea.classList.remove('my-turn');
  if (navigator.vibrate) navigator.vibrate(60);
}

// ---------- swipe to throw ----------

let swipeStart: { x: number; y: number; t: number } | null = null;

throwArea.addEventListener('pointerdown', (e) => {
  swipeStart = { x: e.clientX, y: e.clientY, t: performance.now() };
});

throwArea.addEventListener('pointerup', (e) => {
  if (!swipeStart) return;
  const dx = e.clientX - swipeStart.x;
  const dy = e.clientY - swipeStart.y;
  const dt = Math.max(performance.now() - swipeStart.t, 40);
  swipeStart = null;
  const dist = Math.hypot(dx, dy);
  if (dist < 24) return; // ignore taps; require a real swipe
  const speed = dist / dt;
  // Swiping up on the phone throws "up the board" on the game screen.
  doThrow(dx, dy, Math.min(speed / 2.2, 1));
});

// ---------- shake to throw ----------

let motionEnabled = false;
let shakeAccum = 0;

function needsMotionPermission(): boolean {
  const DME = DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> };
  return typeof DME.requestPermission === 'function';
}

function startMotion(): void {
  motionEnabled = true;
  btnMotion.hidden = true;
  window.addEventListener('devicemotion', (e) => {
    const a = e.acceleration;
    if (!a || a.x === null) return;
    const mag = Math.hypot(a.x ?? 0, a.y ?? 0, a.z ?? 0);
    // Low-pass accumulate spikes so a real shake (not a bump) triggers a throw
    shakeAccum = shakeAccum * 0.82 + Math.max(mag - 8, 0);
    if (shakeAccum > 14 && canThrow()) {
      const strength = Math.min(shakeAccum / 40, 1);
      const ax = a.x ?? 0;
      const ay = a.y ?? 0;
      const len = Math.hypot(ax, ay) || 1;
      doThrow(ax / len, -ay / len, Math.max(strength, 0.5));
      shakeAccum = 0;
    }
  });
}

btnMotion.addEventListener('click', async () => {
  const DME = DeviceMotionEvent as unknown as { requestPermission?: () => Promise<string> };
  try {
    if (DME.requestPermission) {
      const res = await DME.requestPermission();
      if (res !== 'granted') return;
    }
    startMotion();
  } catch {
    // Permission dialog dismissed; the button stays available.
  }
});

// Non-iOS browsers don't need a permission prompt
if (!needsMotionPermission() && typeof DeviceMotionEvent !== 'undefined') {
  startMotion();
}
