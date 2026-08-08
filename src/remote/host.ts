import { Peer, type DataConnection } from 'peerjs';
import type { PlayerColor } from '../game/types';
import {
  ControllerMessage,
  HostMessage,
  peerIdForRoom,
  randomRoomCode,
} from './protocol';

/** Game state snapshot pushed to controllers (claims are filled in per-connection). */
export type HostGameState = Omit<
  Extract<HostMessage, { type: 'state' }>,
  'type' | 'yourColor' | 'claimed'
>;

export interface RemoteHubCallbacks {
  /** A phone requested a dice throw for the color it has claimed. */
  onThrow: (color: PlayerColor, params: { dirX: number; dirZ: number; strength: number }) => void;
  /** Claims changed (phone connected/disconnected/picked a color). */
  onClaimsChanged: (claimed: Map<PlayerColor, string>) => void;
  /** Number of connected phones changed. */
  onConnectionsChanged: (count: number) => void;
  onReady: (roomCode: string) => void;
  onError: (message: string) => void;
}

/**
 * Hosts a room on the game device. Phones connect via PeerJS (WebRTC data
 * channels, free public signaling broker) and claim a player color; their
 * throw gestures are forwarded to the dice tray.
 */
export class RemoteHub {
  readonly roomCode: string;
  private peer: Peer;
  private connections = new Map<string, DataConnection>();
  private claims = new Map<PlayerColor, string>(); // color -> connection id
  private lastState: HostGameState | null = null;

  constructor(private callbacks: RemoteHubCallbacks) {
    this.roomCode = randomRoomCode();
    this.peer = new Peer(peerIdForRoom(this.roomCode));

    this.peer.on('open', () => callbacks.onReady(this.roomCode));
    this.peer.on('error', (err) => callbacks.onError(String(err)));

    this.peer.on('connection', (conn) => {
      this.connections.set(conn.connectionId, conn);
      conn.on('data', (data) => this.handleMessage(conn, data as ControllerMessage));
      conn.on('close', () => this.dropConnection(conn));
      conn.on('error', () => this.dropConnection(conn));
      conn.on('open', () => this.sendState(conn));
      callbacks.onConnectionsChanged(this.connections.size);
    });
  }

  /** Number of currently connected phones. */
  get connectionCount(): number {
    return this.connections.size;
  }

  private dropConnection(conn: DataConnection): void {
    if (!this.connections.delete(conn.connectionId)) return;
    this.callbacks.onConnectionsChanged(this.connections.size);
    let changed = false;
    for (const [color, id] of this.claims) {
      if (id === conn.connectionId) {
        this.claims.delete(color);
        changed = true;
      }
    }
    if (changed) {
      this.callbacks.onClaimsChanged(new Map(this.claims));
      this.broadcast();
    }
  }

  private handleMessage(conn: DataConnection, msg: ControllerMessage): void {
    switch (msg.type) {
      case 'hello':
        this.sendState(conn);
        break;
      case 'claim': {
        const owner = this.claims.get(msg.color);
        if (owner && owner !== conn.connectionId) {
          conn.send({ type: 'error', message: 'That color is already taken.' } satisfies HostMessage);
          return;
        }
        // One color per controller
        for (const [color, id] of this.claims) {
          if (id === conn.connectionId) this.claims.delete(color);
        }
        this.claims.set(msg.color, conn.connectionId);
        this.callbacks.onClaimsChanged(new Map(this.claims));
        this.broadcast();
        break;
      }
      case 'release': {
        for (const [color, id] of this.claims) {
          if (id === conn.connectionId) this.claims.delete(color);
        }
        this.callbacks.onClaimsChanged(new Map(this.claims));
        this.broadcast();
        break;
      }
      case 'throw': {
        const color = this.colorOf(conn);
        if (!color) return;
        this.callbacks.onThrow(color, {
          dirX: msg.dirX,
          dirZ: msg.dirZ,
          strength: msg.strength,
        });
        break;
      }
    }
  }

  private colorOf(conn: DataConnection): PlayerColor | null {
    for (const [color, id] of this.claims) {
      if (id === conn.connectionId) return color;
    }
    return null;
  }

  /** Whether some phone has claimed this color. */
  hasClaim(color: PlayerColor): boolean {
    return this.claims.has(color);
  }

  /** Push the latest game state to every connected phone. */
  updateState(state: HostGameState): void {
    this.lastState = { ...state };
    this.broadcast();
  }

  private broadcast(): void {
    for (const conn of this.connections.values()) this.sendState(conn);
  }

  private sendState(conn: DataConnection): void {
    if (!this.lastState || !conn.open) return;
    const msg: HostMessage = {
      type: 'state',
      ...this.lastState,
      claimed: [...this.claims.keys()],
      yourColor: this.colorOf(conn),
    };
    conn.send(msg);
  }

  destroy(): void {
    this.peer.destroy();
  }
}
