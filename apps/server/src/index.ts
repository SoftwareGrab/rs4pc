import http from 'node:http';
import { Server } from 'socket.io';
import {
  createMatch,
  createSeededRng,
  type GameState,
  type MatchContext,
} from '@rumbleslam/engine';
import { loadGameData } from './dataLoader.js';
import {
  dispatchMatchCommand,
  type MatchCommand,
} from './matchDispatcher.js';

export interface OnlinePlayerEntry {
  playerId: 'p1' | 'p2';
  name: string;
  wrestlerIds: string[];
  socketId: string;
}

export interface RoomSession {
  roomCode: string;
  budgetK: number;
  players: Partial<Record<'p1' | 'p2', OnlinePlayerEntry>>;
  state: GameState | null;
  rngSeed: number;
  ctx: MatchContext | null;
  createdAt: number;
}

const PORT = Number(process.env.PORT ?? 3001);
const gameData = loadGameData();
export const rooms = new Map<string, RoomSession>();

function generateRoomCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function validateTeamBudget(wrestlerIds: string[], budgetK: number): void {
  if (wrestlerIds.length === 0) {
    throw new Error('Team must have at least 1 wrestler');
  }
  let total = 0;
  const superstars = new Set<string>();
  for (const id of wrestlerIds) {
    const def = gameData.definitions[id];
    if (!def) throw new Error(`Unknown wrestler: ${id}`);
    if (def.rank === 'superstar') {
      if (superstars.has(id)) {
        throw new Error(`Superstar ${def.name} can only be hired once`);
      }
      superstars.add(id);
    }
    total += def.doshCostK;
  }
  if (total > budgetK) {
    throw new Error(`Team cost (${total}K) exceeds budget (${budgetK}K)`);
  }
}

function sendJson(
  res: http.ServerResponse,
  status: number,
  body: unknown
): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  });
  res.end(JSON.stringify(body));
}

const httpServer = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    sendJson(res, 204, null);
    return;
  }
  const url = req.url?.split('?')[0] ?? '/';
  if (url === '/health') {
    sendJson(res, 200, { ok: true, rooms: rooms.size });
    return;
  }
  if (url === '/api/ring') {
    sendJson(res, 200, gameData.ring);
    return;
  }
  if (url === '/api/dice') {
    sendJson(res, 200, gameData.dice);
    return;
  }
  if (url === '/api/wrestlers') {
    sendJson(res, 200, gameData.wrestlerList);
    return;
  }
  if (url.startsWith('/api/rooms/')) {
    const code = url.replace('/api/rooms/', '').trim().toUpperCase();
    const session = rooms.get(code);
    if (!session) {
      sendJson(res, 404, { error: 'Room not found' });
      return;
    }
    sendJson(res, 200, {
      roomCode: session.roomCode,
      budgetK: session.budgetK,
      hostName: session.players.p1?.name ?? 'Host',
      isFull: Boolean(session.players.p2),
    });
    return;
  }
  sendJson(res, 404, { error: 'Not found' });
});

const io = new Server(httpServer, {
  cors: {
    origin: '*',
    methods: ['GET', 'POST'],
  },
});

io.on('connection', (socket) => {
  socket.on(
    'create_room',
    (
      payload: { playerName: string; budgetK: number; wrestlerIds: string[] },
      ack?: (res: unknown) => void
    ) => {
      try {
        validateTeamBudget(payload.wrestlerIds, payload.budgetK);
        const roomCode = generateRoomCode();
        const session: RoomSession = {
          roomCode,
          budgetK: payload.budgetK,
          players: {
            p1: {
              playerId: 'p1',
              name: payload.playerName.trim() || 'Spieler 1',
              wrestlerIds: payload.wrestlerIds,
              socketId: socket.id,
            },
          },
          state: null,
          rngSeed: Date.now() & 0xffffffff,
          ctx: null,
          createdAt: Date.now(),
        };
        rooms.set(roomCode, session);
        socket.join(roomCode);
        ack?.({ ok: true, roomCode, playerId: 'p1', budgetK: session.budgetK });
      } catch (err) {
        ack?.({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  );

  socket.on(
    'join_room',
    (
      payload: { roomCode: string; playerName: string; wrestlerIds: string[] },
      ack?: (res: unknown) => void
    ) => {
      try {
        const code = payload.roomCode.trim().toUpperCase();
        const session = rooms.get(code);
        if (!session) throw new Error(`Room "${code}" not found`);
        if (session.players.p2) throw new Error(`Room "${code}" is already full`);

        validateTeamBudget(payload.wrestlerIds, session.budgetK);

        session.players.p2 = {
          playerId: 'p2',
          name: payload.playerName.trim() || 'Spieler 2',
          wrestlerIds: payload.wrestlerIds,
          socketId: socket.id,
        };

        const p1 = session.players.p1!;
        const p2 = session.players.p2;

        const matchState = createMatch(
          {
            matchId: code,
            players: [
              {
                id: 'p1',
                name: p1.name,
                isAi: false,
                wrestlerDefinitionIds: p1.wrestlerIds,
              },
              {
                id: 'p2',
                name: p2.name,
                isAi: false,
                wrestlerDefinitionIds: p2.wrestlerIds,
              },
            ],
          },
          gameData.definitions
        );

        session.state = matchState;
        session.ctx = {
          ring: gameData.ring,
          dice: gameData.dice,
          definitions: gameData.definitions,
          rng: createSeededRng(session.rngSeed),
        };

        socket.join(code);
        ack?.({ ok: true, roomCode: code, playerId: 'p2', state: matchState });
        io.to(code).emit('state_update', matchState);
      } catch (err) {
        ack?.({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  );

  socket.on(
    'dispatch_command',
    (
      payload: { roomCode: string; command: MatchCommand },
      ack?: (res: unknown) => void
    ) => {
      try {
        const code = payload.roomCode.trim().toUpperCase();
        const session = rooms.get(code);
        if (!session || !session.state || !session.ctx) {
          throw new Error('Match not started or room not found');
        }
        const sender = Object.values(session.players).find(
          (p) => p?.socketId === socket.id
        );
        if (!sender) {
          throw new Error('You are not a player in this room');
        }

        dispatchMatchCommand(
          session.state,
          sender.playerId,
          payload.command,
          session.ctx
        );

        ack?.({ ok: true });
        io.to(code).emit('state_update', session.state);
      } catch (err) {
        ack?.({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
  );
});

httpServer.listen(PORT, () => {
  console.log(`RUMBLESLAM API & Socket.IO server listening on http://localhost:${PORT}`);
});
