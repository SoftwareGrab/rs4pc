import React from 'react';
import {
  isKOd,
  isKnockedDown,
  type GameState,
  type PlayerState,
  type WrestlerDefinition,
  type WrestlerInstance,
} from '@rumbleslam/engine';

export interface WrestlerRosterPanelProps {
  player: PlayerState;
  state: GameState;
  definitions: Record<string, WrestlerDefinition>;
  selectedWrestlerId: string | null;
  onSelectWrestler: (wrestler: WrestlerInstance) => void;
}

export const WrestlerRosterPanel: React.FC<WrestlerRosterPanelProps> = ({
  player,
  state,
  definitions,
  selectedWrestlerId,
  onSelectWrestler,
}) => {
  const wrestlers = Object.values(state.wrestlers).filter(
    (w) => w.ownerPlayerId === player.id
  );
  const isTurn = state.activePlayerId === player.id;
  const hasInitiativeCard = state.initiativeCardHolderId === player.id;

  return (
    <aside className={`roster-panel ${isTurn ? 'is-turn' : ''}`}>
      <header className="roster-header">
        <div>
          <h2>{player.name}</h2>
          <span className="roster-meta">
            {player.corner ? `Ecke: ${player.corner}` : 'Ecke offen'}
            {hasInitiativeCard ? ' · Initiative Card' : ''}
          </span>
        </div>
        {isTurn && <span className="turn-pill">Am Zug</span>}
      </header>

      <div className="roster-list">
        {wrestlers.map((w) => {
          const def = definitions[w.definitionId];
          const isSelected = selectedWrestlerId === w.instanceId;
          const isActive = state.activeWrestlerId === w.instanceId;
          const ko = isKOd(w);
          const kd = isKnockedDown(w);

          let statusLabel = 'Sidelines';
          if (w.removedFromGame) statusLabel = 'Out / Pinned';
          else if (ko) statusLabel = "KO'd";
          else if (kd) statusLabel = 'Knocked Down';
          else if (w.onTurnbuckle) statusLabel = `Turnbuckle (${w.onTurnbuckle})`;
          else if (w.inRing) statusLabel = w.activatedThisRound ? 'Aktiviert' : 'Bereit';

          return (
            <button
              key={w.instanceId}
              type="button"
              className={[
                'roster-card',
                isSelected ? 'is-selected' : '',
                isActive ? 'is-active' : '',
                w.removedFromGame ? 'is-out' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              onClick={() => onSelectWrestler(w)}
            >
              <div className="roster-card-top">
                <strong>{def.name}</strong>
                <span className="dosh-tag">{def.doshCostK}K</span>
              </div>

              <div className="roster-card-stats">
                <span>
                  STA {w.currentStamina}/{def.stats.stamina}
                </span>
                <span>
                  AP {isActive ? w.remainingAp : def.stats.ap}
                </span>
                <span>
                  MP {isActive ? w.remainingMp : def.stats.mp}
                </span>
                <span>WT {def.additionalStats.weight}</span>
              </div>

              <div className="roster-card-bottom">
                <span className="status-chip">{statusLabel}</span>
                {w.counters.CrowdPleaser ? (
                  <span
                    className="cp-active-pill"
                    title={`${def.crowdPleaser.name}: ${def.crowdPleaser.description}`}
                  >
                    ★ CP aktiv
                  </span>
                ) : null}
                {w.counters['-AP'] ? (
                  <span className="counter-chip">-{w.counters['-AP']} AP</span>
                ) : null}
                {w.counters['+AP'] ? (
                  <span className="counter-chip-pos">+{w.counters['+AP']} AP</span>
                ) : null}
                {w.counters['+MP'] ? (
                  <span className="counter-chip-pos">+{w.counters['+MP']} MP</span>
                ) : null}
                {w.counters['-MP'] ? (
                  <span className="counter-chip">-{w.counters['-MP']} MP</span>
                ) : null}
              </div>
            </button>
          );
        })}
      </div>
    </aside>
  );
};
