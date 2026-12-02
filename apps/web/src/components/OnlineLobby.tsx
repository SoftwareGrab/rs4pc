import React, { useEffect, useMemo, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type {
  DiceConfig,
  GameState,
  RingConfig,
  WrestlerDefinition,
} from '@rumbleslam/engine';

export interface OnlineSessionInfo {
  socket: Socket;
  serverUrl: string;
  roomCode: string;
  myPlayerId: 'p1' | 'p2';
  ring: RingConfig;
  dice: DiceConfig;
  definitions: Record<string, WrestlerDefinition>;
}

export interface OnlineLobbyProps {
  fallbackRing: RingConfig;
  fallbackDice: DiceConfig;
  fallbackWrestlers: WrestlerDefinition[];
  onMatchReady: (session: OnlineSessionInfo, initialState: GameState) => void;
}

const PRESET_BUDGETS = [
  { label: 'Lightweight (1.000K)', value: 1000 },
  { label: 'Middleweight (1.500K)', value: 1500 },
  { label: 'Madness (2.500K)', value: 2500 },
];

export const OnlineLobby: React.FC<OnlineLobbyProps> = ({
  fallbackRing,
  fallbackDice,
  fallbackWrestlers,
  onMatchReady,
}) => {
  const [serverUrl, setServerUrl] = useState<string>('http://localhost:3001');
  const [apiStatus, setApiStatus] = useState<'checking' | 'online' | 'offline'>(
    'checking'
  );
  const [ring, setRing] = useState<RingConfig>(fallbackRing);
  const [dice, setDice] = useState<DiceConfig>(fallbackDice);
  const [wrestlers, setWrestlers] =
    useState<WrestlerDefinition[]>(fallbackWrestlers);

  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [playerName, setPlayerName] = useState<string>('Spieler');
  const [budgetK, setBudgetK] = useState<number>(1000);
  const [roomCodeInput, setRoomCodeInput] = useState<string>('');
  const [roomInfo, setRoomInfo] = useState<{
    hostName: string;
    budgetK: number;
    isFull: boolean;
  } | null>(null);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [casinoFilter, setCasinoFilter] = useState<string>('ALL');
  const [waitingRoomCode, setWaitingRoomCode] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const definitions = useMemo(
    () => Object.fromEntries(wrestlers.map((w) => [w.id, w])),
    [wrestlers]
  );

  // Lädt Stammdaten direkt über die Server-REST-API
  useEffect(() => {
    let cancelled = false;
    setApiStatus('checking');
    Promise.all([
      fetch(`${serverUrl}/api/ring`).then((r) => r.json()),
      fetch(`${serverUrl}/api/dice`).then((r) => r.json()),
      fetch(`${serverUrl}/api/wrestlers`).then((r) => r.json()),
    ])
      .then(([rData, dData, wData]) => {
        if (cancelled) return;
        setRing(rData);
        setDice(dData);
        setWrestlers(wData);
        setApiStatus('online');
      })
      .catch(() => {
        if (!cancelled) setApiStatus('offline');
      });
    return () => {
      cancelled = true;
    };
  }, [serverUrl]);

  const effectiveBudget = mode === 'join' && roomInfo ? roomInfo.budgetK : budgetK;
  const spent = selectedIds.reduce(
    (sum, id) => sum + (definitions[id]?.doshCostK ?? 0),
    0
  );

  const casinos = useMemo(
    () => ['ALL', ...Array.from(new Set(wrestlers.map((w) => w.casino)))],
    [wrestlers]
  );

  const teamPresets = useMemo(() => {
    const groups = new Map<string, WrestlerDefinition[]>();
    for (const w of wrestlers) {
      if (!w.team) continue;
      const list = groups.get(w.team) ?? [];
      list.push(w);
      groups.set(w.team, list);
    }
    return Array.from(groups.entries()).map(([teamName, members]) => ({
      teamName,
      casino: members[0]?.casino ?? '',
      totalDoshK: members.reduce((sum, m) => sum + m.doshCostK, 0),
      memberIds: members.map((m) => m.id),
    }));
  }, [wrestlers]);

  const canAdd = (w: WrestlerDefinition) => {
    if (spent + w.doshCostK > effectiveBudget) return false;
    if (w.rank === 'superstar' && selectedIds.includes(w.id)) return false;
    return true;
  };

  const handleCheckRoom = async () => {
    setErrorMsg(null);
    setRoomInfo(null);
    const code = roomCodeInput.trim().toUpperCase();
    if (!code) return;
    try {
      const res = await fetch(`${serverUrl}/api/rooms/${code}`);
      if (!res.ok) throw new Error(`Raum "${code}" nicht gefunden`);
      const data = await res.json();
      setRoomInfo(data);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateRoom = () => {
    setErrorMsg(null);
    const socket = io(serverUrl);
    socket.on('connect_error', () => {
      setErrorMsg(`Keine Verbindung zum Server (${serverUrl})`);
      socket.disconnect();
    });

    socket.emit(
      'create_room',
      { playerName, budgetK: effectiveBudget, wrestlerIds: selectedIds },
      (res: { ok: boolean; roomCode?: string; error?: string }) => {
        if (!res.ok || !res.roomCode) {
          setErrorMsg(res.error ?? 'Fehler beim Erstellen des Raums');
          socket.disconnect();
          return;
        }
        const code = res.roomCode;
        setWaitingRoomCode(code);

        socket.once('state_update', (initialState: GameState) => {
          onMatchReady(
            {
              socket,
              serverUrl,
              roomCode: code,
              myPlayerId: 'p1',
              ring,
              dice,
              definitions,
            },
            initialState
          );
        });
      }
    );
  };

  const handleJoinRoom = () => {
    setErrorMsg(null);
    const code = roomCodeInput.trim().toUpperCase();
    const socket = io(serverUrl);
    socket.on('connect_error', () => {
      setErrorMsg(`Keine Verbindung zum Server (${serverUrl})`);
      socket.disconnect();
    });

    socket.emit(
      'join_room',
      { roomCode: code, playerName, wrestlerIds: selectedIds },
      (res: { ok: boolean; state?: GameState; error?: string }) => {
        if (!res.ok || !res.state) {
          setErrorMsg(res.error ?? 'Beitritt fehlgeschlagen');
          socket.disconnect();
          return;
        }
        onMatchReady(
          {
            socket,
            serverUrl,
            roomCode: code,
            myPlayerId: 'p2',
            ring,
            dice,
            definitions,
          },
          res.state
        );
      }
    );
  };

  if (waitingRoomCode) {
    return (
      <div className="tb-card online-waiting">
        <h2>Raum erstellt!</h2>
        <p>Teile diesen Raum-Code mit deinem Gegner:</p>
        <div className="room-code-box">{waitingRoomCode}</div>
        <p className="muted">
          Warte darauf, dass Spieler 2 beitritt… (Budget: {effectiveBudget}K)
        </p>
      </div>
    );
  }

  return (
    <div className="team-builder">
      <section className="tb-card">
        <div className="online-top-row">
          <div className="action-group">
            <button
              type="button"
              className={`btn ${mode === 'create' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setMode('create')}
            >
              Neuen Raum erstellen
            </button>
            <button
              type="button"
              className={`btn ${mode === 'join' ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setMode('join')}
            >
              Raum beitreten
            </button>
          </div>

          <div className="online-server-box">
            <span
              className={`api-dot ${
                apiStatus === 'online'
                  ? 'dot-ok'
                  : apiStatus === 'offline'
                  ? 'dot-err'
                  : ''
              }`}
            />
            <span className="muted">API:</span>
            <input
              type="text"
              value={serverUrl}
              onChange={(e) => setServerUrl(e.target.value)}
            />
          </div>
        </div>

        {apiStatus === 'offline' && (
          <div className="error-banner" style={{ marginTop: 10 }}>
            Server unter {serverUrl} nicht erreichbar. Starte ihn mit{' '}
            <code>npm run dev:server</code>.
          </div>
        )}
        {errorMsg && (
          <div className="error-banner" style={{ marginTop: 10 }}>
            {errorMsg}
          </div>
        )}
      </section>

      <section className="tb-card">
        {mode === 'create' ? (
          <div className="tb-budget-row">
            <label className="tb-name-field">
              <span>Dein Name / Team:</span>
              <input
                type="text"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
              />
            </label>
            {PRESET_BUDGETS.map((p) => (
              <button
                key={p.value}
                type="button"
                className={`btn ${budgetK === p.value ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setBudgetK(p.value)}
              >
                {p.label}
              </button>
            ))}
          </div>
        ) : (
          <div className="tb-budget-row">
            <label className="tb-name-field">
              <span>Dein Name / Team:</span>
              <input
                type="text"
                value={playerName}
                onChange={(e) => setPlayerName(e.target.value)}
              />
            </label>
            <label className="tb-name-field">
              <span>Raum-Code:</span>
              <input
                type="text"
                value={roomCodeInput}
                onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
                placeholder="z.B. AB12CD"
              />
            </label>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={handleCheckRoom}
            >
              Raum prüfen
            </button>
            {roomInfo && (
              <span className="muted">
                Host: <strong>{roomInfo.hostName}</strong> · Budget:{' '}
                <strong>{roomInfo.budgetK}K</strong>
              </span>
            )}
          </div>
        )}
      </section>

      <div className="tb-grid">
        <section className="tb-card">
          <h2>
            Dein Team ({spent}K / {effectiveBudget}K)
          </h2>
          {selectedIds.length === 0 ? (
            <p className="tb-empty">Noch keine Wrestler ausgewählt.</p>
          ) : (
            <ul className="tb-roster-list">
              {selectedIds.map((id, idx) => (
                <li key={`${id}-${idx}`} className="tb-roster-item">
                  <span>
                    {definitions[id]?.name}{' '}
                    <small className="muted">
                      ({definitions[id]?.doshCostK}K)
                    </small>
                  </span>
                  <button
                    type="button"
                    className="btn-remove"
                    onClick={() =>
                      setSelectedIds(selectedIds.filter((_, i) => i !== idx))
                    }
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="tb-card">
          <h2>Wrestler kaufen</h2>
          <div className="tb-presets">
            <div className="tb-preset-buttons">
              {teamPresets.map((preset) => (
                <button
                  key={preset.teamName}
                  type="button"
                  disabled={preset.totalDoshK > effectiveBudget}
                  className="btn btn-secondary btn-sm"
                  onClick={() => setSelectedIds([...preset.memberIds])}
                >
                  {preset.teamName} ({preset.totalDoshK}K)
                </button>
              ))}
            </div>
          </div>
          <div className="tb-filter-row">
            {casinos.map((c) => (
              <button
                key={c}
                type="button"
                className={`btn btn-sm ${
                  casinoFilter === c ? 'btn-primary' : 'btn-secondary'
                }`}
                onClick={() => setCasinoFilter(c)}
              >
                {c === 'ALL' ? 'Alle' : c}
              </button>
            ))}
          </div>
          <div className="tb-shop-list">
            {wrestlers
              .filter(
                (w) => casinoFilter === 'ALL' || w.casino === casinoFilter
              )
              .map((w) => (
                <div key={w.id} className="tb-shop-item">
                  <div className="tb-shop-info">
                    <div className="tb-shop-title">
                      <strong>{w.name}</strong>
                      <span className="dosh-tag">{w.doshCostK}K</span>
                    </div>
                    <div className="tb-shop-meta">
                      {w.casino} · STA {w.stats.stamina} · AP {w.stats.ap} · MP{' '}
                      {w.stats.mp} · WT {w.additionalStats.weight}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!canAdd(w)}
                    className="btn btn-primary"
                    onClick={() => setSelectedIds([...selectedIds, w.id])}
                  >
                    + Kaufen
                  </button>
                </div>
              ))}
          </div>
        </section>
      </div>

      <footer className="tb-footer">
        <button
          type="button"
          disabled={
            apiStatus !== 'online' ||
            selectedIds.length === 0 ||
            spent > effectiveBudget ||
            (mode === 'join' && roomCodeInput.trim().length === 0)
          }
          className="btn btn-primary btn-lg"
          onClick={mode === 'create' ? handleCreateRoom : handleJoinRoom}
        >
          {mode === 'create'
            ? 'Online-Raum erstellen →'
            : 'Raum beitreten & starten →'}
        </button>
      </footer>
    </div>
  );
};
