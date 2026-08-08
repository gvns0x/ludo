import type { PlayerColor } from '../game/types';

export const PEER_PREFIX = 'ludo-phys-dice-v1-';

/** Messages sent from a phone controller to the game host. */
export type ControllerMessage =
  | { type: 'hello'; name?: string }
  | { type: 'claim'; color: PlayerColor }
  | { type: 'release' }
  | { type: 'throw'; dirX: number; dirZ: number; strength: number };

/** Messages sent from the game host to phone controllers. */
export type HostMessage =
  | {
      type: 'state';
      players: PlayerColor[];
      /** Colors already claimed by some controller. */
      claimed: PlayerColor[];
      /** The color this specific controller has claimed, if any. */
      yourColor: PlayerColor | null;
      turn: PlayerColor;
      phase: 'roll' | 'move' | 'gameover';
      rolling: boolean;
      lastRoll: { color: PlayerColor; value: number } | null;
      winner: PlayerColor | null;
    }
  | { type: 'error'; message: string };

export function randomRoomCode(): string {
  // Unambiguous alphabet (no 0/O, 1/I/L)
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let code = '';
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  for (const b of bytes) code += alphabet[b % alphabet.length];
  return code;
}

export function peerIdForRoom(code: string): string {
  return PEER_PREFIX + code.toUpperCase();
}

export function remoteUrlForRoom(code: string): string {
  const url = new URL('remote.html', window.location.href);
  url.searchParams.set('room', code.toUpperCase());
  return url.toString();
}
