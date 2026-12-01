import type { GameState, WrestlerDefinition } from '@rumbleslam/engine';

export interface RoomSession {
  roomCode: string;
  state: GameState | null;
  playerSocketIds: Record<string, string>;
  createdAt: number;
}

/**
 * Platzhalter-Registry für das Multiplayer-Backend.
 * Wird im nächsten Schritt mit Socket.IO + Game-Engine-Loop verbunden.
 */
export const rooms = new Map<string, RoomSession>();

export function validateRosterCount(wrestlers: WrestlerDefinition[]): number {
  return wrestlers.length;
}
