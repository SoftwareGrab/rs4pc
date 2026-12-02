import React from 'react';
import {
  coordKey,
  getOccupiedSquaresFor,
  getTileType,
  getTurnbucklePosition,
  isKOd,
  isKnockedDown,
  type Coordinate,
  type CornerId,
  type GameState,
  type RingConfig,
  type WrestlerDefinition,
  type WrestlerInstance,
} from '@rumbleslam/engine';

export interface RingBoardProps {
  state: GameState;
  ring: RingConfig;
  definitions: Record<string, WrestlerDefinition>;
  /** Hervorgehobene Felder (Aufstellung, Bewegung, Dismount, TB-Landung, Throw). */
  highlightedSquares: Map<
    string,
    'deploy' | 'move' | 'dismount' | 'landing' | 'throw'
  >;
  /** IDs der Wrestler, die aktuell als Ziel wählbar sind. */
  targetableWrestlerIds: Set<string>;
  /** Turnbuckles, die aktuell bestiegen werden können. */
  climbableCorners: Set<CornerId>;
  selectedWrestlerId: string | null;
  onSquareClick: (coord: Coordinate) => void;
  onWrestlerClick: (wrestler: WrestlerInstance) => void;
  onTurnbuckleClick: (corner: CornerId) => void;
}

function getAbbreviation(name: string): string {
  return name
    .split(/\s+/)
    .map((part) => part[0]?.toUpperCase() ?? '')
    .join('')
    .slice(0, 3);
}

export const RingBoard: React.FC<RingBoardProps> = ({
  state,
  ring,
  definitions,
  highlightedSquares,
  targetableWrestlerIds,
  climbableCorners,
  selectedWrestlerId,
  onSquareClick,
  onWrestlerClick,
  onTurnbuckleClick,
}) => {
  const tiles: React.ReactNode[] = [];

  for (let y = 1; y <= ring.height; y++) {
    for (let x = 1; x <= ring.width; x++) {
      const coord = { x, y };
      const key = coordKey(coord);
      const tileType = getTileType(coord, ring);
      const highlight = highlightedSquares.get(key);
      const tbCorner =
        tileType === 'turnbuckle'
          ? ring.turnbuckles.find(
              (tb) => tb.position.x === x && tb.position.y === y
            )?.corner ?? null
          : null;
      const isClimbableTb = tbCorner !== null && climbableCorners.has(tbCorner);

      const classes = ['ring-tile', `tile-${tileType}`];
      if (highlight) classes.push(`highlight-${highlight}`);
      if (isClimbableTb) classes.push('highlight-climb');

      tiles.push(
        <div
          key={key}
          className={classes.join(' ')}
          style={{ gridColumn: x, gridRow: y }}
          title={`(${x}, ${y}) ${tileType}`}
          onClick={() => {
            if (isClimbableTb && tbCorner) {
              onTurnbuckleClick(tbCorner);
            } else if (tileType === 'mat' || highlight === 'throw') {
              onSquareClick(coord);
            }
          }}
        >
          {tileType === 'turnbuckle' && <span className="tb-label">TB</span>}
          {tileType === 'rope' && (
            <span
              className={`rope-line ${
                y === 1 || y === ring.height ? 'rope-h' : 'rope-v'
              }`}
            />
          )}
        </div>
      );
    }
  }

  const inRingWrestlers = Object.values(state.wrestlers).filter(
    (w) => w.inRing && !w.removedFromGame && w.liftedByInstanceId === null
  );

  const tokens = inRingWrestlers.map((w) => {
    const def = definitions[w.definitionId];
    const weight = def.additionalStats.weight;
    const isWeight3OnMat = weight === 3 && !w.onTurnbuckle;
    const span = isWeight3OnMat ? 2 : 1;

    const anchor: Coordinate = w.onTurnbuckle
      ? getTurnbucklePosition(w.onTurnbuckle, ring)
      : w.position!;

    // Bei Weight 3 sicherstellen, dass occupied berechnet wird (für Tooltip)
    const occCount = getOccupiedSquaresFor(
      w.position,
      w.onTurnbuckle,
      weight,
      ring
    ).length;

    const isP1 = w.ownerPlayerId === state.players[0].id;
    const isActive = state.activeWrestlerId === w.instanceId;
    const isSelected = selectedWrestlerId === w.instanceId;
    const isTarget = targetableWrestlerIds.has(w.instanceId);
    const ko = isKOd(w);
    const kd = isKnockedDown(w);

    const tokenClasses = [
      'wrestler-token',
      isP1 ? 'team-p1' : 'team-p2',
      isWeight3OnMat ? 'size-2x2' : 'size-1x1',
    ];
    if (isActive) tokenClasses.push('is-active');
    if (isSelected) tokenClasses.push('is-selected');
    if (isTarget) tokenClasses.push('is-target');
    if (w.activatedThisRound) tokenClasses.push('is-activated');
    if (ko) tokenClasses.push('is-ko');
    else if (kd) tokenClasses.push('is-kd');

    const staPercent = Math.max(
      0,
      Math.round((w.currentStamina / def.stats.stamina) * 100)
    );

    return (
      <button
        key={w.instanceId}
        type="button"
        className={tokenClasses.join(' ')}
        style={{
          gridColumn: `${anchor.x} / span ${span}`,
          gridRow: `${anchor.y} / span ${span}`,
        }}
        title={`${def.name} (${w.currentStamina}/${def.stats.stamina} STA, Weight ${weight}, ${occCount} Felder)`}
        onClick={(e) => {
          e.stopPropagation();
          onWrestlerClick(w);
        }}
      >
        <span className="token-abbr">{getAbbreviation(def.name)}</span>
        <div className="token-sta-bar">
          <div
            className="token-sta-fill"
            style={{ width: `${staPercent}%` }}
          />
        </div>
        {ko && <span className="token-badge badge-ko">KO</span>}
        {!ko && kd && <span className="token-badge badge-kd">KD</span>}
        {w.onTurnbuckle && <span className="token-badge badge-tb">TB</span>}
        {w.counters.CrowdPleaser ? (
          <span
            className="token-badge badge-cp"
            title={`Crowd Pleaser aktiv: ${def.crowdPleaser.name}`}
          >
            CP
          </span>
        ) : null}
      </button>
    );
  });

  return (
    <div className="ring-board-wrapper">
      <div className="ring-board">{tiles}{tokens}</div>
    </div>
  );
};
