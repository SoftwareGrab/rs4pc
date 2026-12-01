import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  arePlacementsInBaseContact,
  buildOccupiedSquareSet,
  canDeployAt,
  getAllPlaceableSquares,
  getAvailableBounceDirections,
  getCornerDeploymentMatSquares,
  getOccupiedSquaresFor,
  getReachableMovePositions,
  getTileType,
  traceBounceLine,
} from '../ring/index.js';
import type { RingConfig } from '../types/index.js';

const STANDARD_RING: RingConfig = {
  width: 12,
  height: 12,
  deploymentRangeFromTurnbuckle: 5,
  turnbuckles: [
    { corner: 'top-left', position: { x: 1, y: 1 } },
    { corner: 'top-right', position: { x: 12, y: 1 } },
    { corner: 'bottom-left', position: { x: 1, y: 12 } },
    { corner: 'bottom-right', position: { x: 12, y: 12 } },
  ],
};

describe('Ring-Geometrie (12x12 = 104 platzierbare Felder)', () => {
  it('erkennt genau 104 platzierbare Felder (100 Mat + 4 Turnbuckles)', () => {
    const placeable = getAllPlaceableSquares(STANDARD_RING);
    assert.equal(placeable.length, 104);
    assert.equal(getTileType({ x: 1, y: 1 }, STANDARD_RING), 'turnbuckle');
    assert.equal(getTileType({ x: 6, y: 1 }, STANDARD_RING), 'rope');
    assert.equal(getTileType({ x: 2, y: 2 }, STANDARD_RING), 'mat');
  });

  it('behandelt WEIGHT 3 als 2x2-Base auf der Matte und als 1x1 auf dem Turnbuckle', () => {
    const matSquares = getOccupiedSquaresFor(
      { x: 5, y: 5 },
      null,
      3,
      STANDARD_RING
    );
    assert.equal(matSquares.length, 4);

    const tbSquares = getOccupiedSquaresFor(
      null,
      'top-left',
      3,
      STANDARD_RING
    );
    assert.deepEqual(tbSquares, [{ x: 1, y: 1 }]);
  });

  it('erkennt Base Contact inkl. Diagonalen für 1x1 und 2x2', () => {
    const troll = {
      id: 'troll',
      position: { x: 4, y: 4 },
      onTurnbuckle: null,
      weight: 3 as const,
    };
    const halflingDiag = {
      id: 'halfling',
      position: { x: 6, y: 6 },
      onTurnbuckle: null,
      weight: 1 as const,
    };
    const halflingFar = {
      id: 'far',
      position: { x: 7, y: 6 },
      onTurnbuckle: null,
      weight: 1 as const,
    };

    assert.equal(
      arePlacementsInBaseContact(troll, halflingDiag, STANDARD_RING),
      true
    );
    assert.equal(
      arePlacementsInBaseContact(troll, halflingFar, STANDARD_RING),
      false
    );
  });

  it('berechnet die 9 Aufstellungsfelder pro Ecke innerhalb von 5 Feldern zum Turnbuckle', () => {
    const topLeftSquares = getCornerDeploymentMatSquares(
      'top-left',
      STANDARD_RING
    );
    // (2,2) + 4 Felder rechts (3..6,2) + 4 Felder unten (2,3..6) = 9 Felder
    assert.equal(topLeftSquares.length, 9);
    assert.equal(
      canDeployAt({ x: 2, y: 2 }, 3, 'top-left', new Set(), STANDARD_RING),
      true
    );
    assert.equal(
      canDeployAt({ x: 7, y: 2 }, 1, 'top-left', new Set(), STANDARD_RING),
      false
    );
  });

  it('berechnet erreichbare Felder per MP und verhindert Durchqueren anderer Wrestler', () => {
    const blocker = {
      id: 'blocker',
      position: { x: 3, y: 2 },
      onTurnbuckle: null,
      weight: 1 as const,
    };
    const occupied = buildOccupiedSquareSet([blocker], STANDARD_RING);
    const reachable = getReachableMovePositions(
      { x: 2, y: 2 },
      1,
      1,
      occupied,
      STANDARD_RING
    );

    // Von (2,2) mit 1 MP: (2,3) und (3,3) sind frei; (3,2) ist blockiert; Rand (1,*) sind Ropes
    assert.equal(reachable.has('3,2'), false);
    assert.equal(reachable.has('2,3'), true);
    assert.equal(reachable.has('3,3'), true);
    assert.equal(reachable.size, 2);
  });

  it('verfolgt Rope-Bounce-Bewegung bis zum Hindernis', () => {
    const startOcc = getOccupiedSquaresFor(
      { x: 2, y: 5 },
      null,
      1,
      STANDARD_RING
    );
    assert.deepEqual(
      getAvailableBounceDirections(startOcc, STANDARD_RING),
      ['right']
    );

    const orc = {
      id: 'orc',
      position: { x: 6, y: 5 },
      onTurnbuckle: null,
      weight: 2 as const,
    };

    const trace = traceBounceLine(
      { x: 2, y: 5 },
      1,
      'right',
      5,
      [orc],
      STANDARD_RING
    );
    assert.deepEqual(trace.finalPosition, { x: 5, y: 5 });
    assert.equal(trace.stepsMoved, 3);
    assert.deepEqual(trace.interruptedByEntityIds, ['orc']);
    assert.equal(trace.hitRopeAtEnd, false);
  });
});
