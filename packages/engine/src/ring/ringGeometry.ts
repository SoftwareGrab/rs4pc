import type {
  Coordinate,
  CornerId,
  RingConfig,
  TileType,
  WeightClass,
} from '../types/index.js';

export type CardinalDirection = 'up' | 'down' | 'left' | 'right';

export interface RingEntityPlacement {
  id: string;
  position: Coordinate | null;
  onTurnbuckle: CornerId | null;
  weight: WeightClass;
}

const DIRECTION_VECTORS: Record<CardinalDirection, Coordinate> = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};

const ALL_8_DIRECTIONS: Coordinate[] = [
  { x: -1, y: -1 },
  { x: 0, y: -1 },
  { x: 1, y: -1 },
  { x: -1, y: 0 },
  { x: 1, y: 0 },
  { x: -1, y: 1 },
  { x: 0, y: 1 },
  { x: 1, y: 1 },
];

export function coordKey(c: Coordinate): string {
  return `${c.x},${c.y}`;
}

export function coordsEqual(a: Coordinate, b: Coordinate): boolean {
  return a.x === b.x && a.y === b.y;
}

/**
 * Kürzeste Schritt-Distanz auf dem Grid inkl. Diagonalen (Chebyshev-Distanz).
 * Entspricht der Bewegungsdistanz ohne Hindernisse (z. B. für Turnbuckle-Jump).
 */
export function getGridDistance(a: Coordinate, b: Coordinate): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export function isInsideRingBounds(c: Coordinate, ring: RingConfig): boolean {
  return c.x >= 1 && c.x <= ring.width && c.y >= 1 && c.y <= ring.height;
}

export function getTurnbuckleAt(
  c: Coordinate,
  ring: RingConfig
): CornerId | null {
  const found = ring.turnbuckles.find(
    (tb) => tb.position.x === c.x && tb.position.y === c.y
  );
  return found ? found.corner : null;
}

export function getTurnbucklePosition(
  corner: CornerId,
  ring: RingConfig
): Coordinate {
  const found = ring.turnbuckles.find((tb) => tb.corner === corner);
  if (!found) {
    throw new Error(`Unknown corner: ${corner}`);
  }
  return found.position;
}

export function getTileType(c: Coordinate, ring: RingConfig): TileType {
  if (!isInsideRingBounds(c, ring)) {
    throw new Error(`Coordinate (${c.x},${c.y}) is outside ring bounds`);
  }
  if (getTurnbuckleAt(c, ring)) {
    return 'turnbuckle';
  }
  if (c.x === 1 || c.x === ring.width || c.y === 1 || c.y === ring.height) {
    return 'rope';
  }
  return 'mat';
}

/** Alle 104 platzierbaren Felder (100 Mat-Felder + 4 Turnbuckles). */
export function getAllPlaceableSquares(ring: RingConfig): Coordinate[] {
  const result: Coordinate[] = [];
  for (let y = 1; y <= ring.height; y++) {
    for (let x = 1; x <= ring.width; x++) {
      const c = { x, y };
      if (getTileType(c, ring) !== 'rope') {
        result.push(c);
      }
    }
  }
  return result;
}

/**
 * Liefert alle Felder, die eine Base an `position` (oder auf einem Turnbuckle) belegt.
 * WEIGHT 3 belegt 2x2 Felder, auf dem Turnbuckle jedoch nur 1 Feld (Regelbuch S. 15).
 */
export function getOccupiedSquaresFor(
  position: Coordinate | null,
  onTurnbuckle: CornerId | null,
  weight: WeightClass,
  ring: RingConfig
): Coordinate[] {
  if (onTurnbuckle) {
    return [getTurnbucklePosition(onTurnbuckle, ring)];
  }
  if (!position) {
    return [];
  }
  if (weight === 3) {
    return [
      { x: position.x, y: position.y },
      { x: position.x + 1, y: position.y },
      { x: position.x, y: position.y + 1 },
      { x: position.x + 1, y: position.y + 1 },
    ];
  }
  return [{ x: position.x, y: position.y }];
}

/** Prüft, ob alle Felder einer Basis-Platzierung komplett auf der Matte liegen. */
export function isPlacementOnMat(
  position: Coordinate,
  weight: WeightClass,
  ring: RingConfig
): boolean {
  const squares = getOccupiedSquaresFor(position, null, weight, ring);
  return squares.every(
    (sq) => isInsideRingBounds(sq, ring) && getTileType(sq, ring) === 'mat'
  );
}

/**
 * Liefert alle Felder in Base Contact (inkl. Diagonalen) um eine Menge belegter Felder.
 */
export function getBaseContactSquares(
  occupiedSquares: Coordinate[],
  ring: RingConfig
): Coordinate[] {
  const occupiedKeys = new Set(occupiedSquares.map(coordKey));
  const contactMap = new Map<string, Coordinate>();

  for (const sq of occupiedSquares) {
    for (const dir of ALL_8_DIRECTIONS) {
      const neighbor = { x: sq.x + dir.x, y: sq.y + dir.y };
      if (!isInsideRingBounds(neighbor, ring)) continue;
      const key = coordKey(neighbor);
      if (occupiedKeys.has(key)) continue;
      if (!contactMap.has(key)) {
        contactMap.set(key, neighbor);
      }
    }
  }
  return Array.from(contactMap.values());
}

export function arePlacementsInBaseContact(
  a: RingEntityPlacement,
  b: RingEntityPlacement,
  ring: RingConfig
): boolean {
  const occA = getOccupiedSquaresFor(a.position, a.onTurnbuckle, a.weight, ring);
  const occB = getOccupiedSquaresFor(b.position, b.onTurnbuckle, b.weight, ring);
  if (occA.length === 0 || occB.length === 0) return false;

  const contactA = new Set(getBaseContactSquares(occA, ring).map(coordKey));
  return occB.some((sq) => contactA.has(coordKey(sq)));
}

/** Welche Richtungen darf ein Wrestler vom Seil weg bouncen (nur orthogonal vom angrenzenden Seil weg). */
export function getAvailableBounceDirections(
  occupiedSquares: Coordinate[],
  ring: RingConfig
): CardinalDirection[] {
  const dirs = new Set<CardinalDirection>();
  for (const sq of occupiedSquares) {
    if (sq.y === 2) dirs.add('down');
    if (sq.y === ring.height - 1) dirs.add('up');
    if (sq.x === 2) dirs.add('right');
    if (sq.x === ring.width - 1) dirs.add('left');
  }
  return Array.from(dirs);
}

export function isInBaseContactWithRope(
  occupiedSquares: Coordinate[],
  ring: RingConfig
): boolean {
  return getAvailableBounceDirections(occupiedSquares, ring).length > 0;
}

export function getTurnbucklesInBaseContact(
  occupiedSquares: Coordinate[],
  ring: RingConfig
): CornerId[] {
  const contact = getBaseContactSquares(occupiedSquares, ring);
  const corners = new Set<CornerId>();
  for (const sq of contact) {
    const corner = getTurnbuckleAt(sq, ring);
    if (corner) corners.add(corner);
  }
  return Array.from(corners);
}

/**
 * Liefert alle gültigen 1x1-Mat-Felder für die Aufstellung in einer Ecke:
 * innerhalb `deploymentRangeFromTurnbuckle` (Standard: 5) vom Turnbuckle und in Base Contact mit einem Seil.
 */
export function getCornerDeploymentMatSquares(
  corner: CornerId,
  ring: RingConfig
): Coordinate[] {
  const tbPos = getTurnbucklePosition(corner, ring);
  const squares: Coordinate[] = [];

  for (let y = 2; y <= ring.height - 1; y++) {
    for (let x = 2; x <= ring.width - 1; x++) {
      const c = { x, y };
      const inRopeContact = isInBaseContactWithRope([c], ring);
      const dist = getGridDistance(c, tbPos);
      if (inRopeContact && dist <= ring.deploymentRangeFromTurnbuckle) {
        squares.push(c);
      }
    }
  }
  return squares;
}

/**
 * Prüft, ob eine Wrestler-Position (inkl. 2x2 bei WEIGHT 3) in der gewählten Ecke aufgestellt werden darf.
 */
export function canDeployAt(
  position: Coordinate,
  weight: WeightClass,
  corner: CornerId,
  occupiedByOthers: Set<string>,
  ring: RingConfig
): boolean {
  if (!isPlacementOnMat(position, weight, ring)) return false;
  const occupied = getOccupiedSquaresFor(position, null, weight, ring);
  if (occupied.some((sq) => occupiedByOthers.has(coordKey(sq)))) return false;

  const validCornerKeys = new Set(
    getCornerDeploymentMatSquares(corner, ring).map(coordKey)
  );
  return occupied.some((sq) => validCornerKeys.has(coordKey(sq)));
}

/**
 * Erstellt ein Set aller belegten Feld-Keys aller anderen Wrestler im Ring.
 */
export function buildOccupiedSquareSet(
  entities: RingEntityPlacement[],
  ring: RingConfig,
  excludeEntityId?: string
): Set<string> {
  const set = new Set<string>();
  for (const e of entities) {
    if (e.id === excludeEntityId) continue;
    for (const sq of getOccupiedSquaresFor(
      e.position,
      e.onTurnbuckle,
      e.weight,
      ring
    )) {
      set.add(coordKey(sq));
    }
  }
  return set;
}

/**
 * Berechnet alle per MP erreichbaren Zielpositionen (BFS über 8 Richtungen).
 * Berücksichtigt 1x1 vs. 2x2-Basen und blockierte Felder anderer Wrestler.
 */
export function getReachableMovePositions(
  start: Coordinate,
  weight: WeightClass,
  maxMp: number,
  occupiedByOthers: Set<string>,
  ring: RingConfig
): Map<string, number> {
  const visited = new Map<string, number>();
  if (maxMp <= 0) return visited;

  const queue: Array<{ pos: Coordinate; cost: number }> = [
    { pos: start, cost: 0 },
  ];
  visited.set(coordKey(start), 0);

  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    if (current.cost >= maxMp) continue;

    for (const dir of ALL_8_DIRECTIONS) {
      const next: Coordinate = {
        x: current.pos.x + dir.x,
        y: current.pos.y + dir.y,
      };
      const key = coordKey(next);
      if (visited.has(key)) continue;
      if (!isPlacementOnMat(next, weight, ring)) continue;

      const nextOccupied = getOccupiedSquaresFor(next, null, weight, ring);
      if (nextOccupied.some((sq) => occupiedByOthers.has(coordKey(sq)))) {
        continue;
      }

      const nextCost = current.cost + 1;
      visited.set(key, nextCost);
      queue.push({ pos: next, cost: nextCost });
    }
  }

  visited.delete(coordKey(start));
  return visited;
}

export interface BounceTraceResult {
  finalPosition: Coordinate;
  stepsMoved: number;
  interruptedByEntityIds: string[];
  hitRopeAtEnd: boolean;
}

/**
 * Verfolgt eine gerade Rope-Bounce-Bewegung (5 Felder, bzw. 8 mit ROCKET).
 * Stoppt sofort, wenn ein Feld durch einen anderen Wrestler blockiert ist oder das gegenüberliegende Seil erreicht wird.
 */
export function traceBounceLine(
  start: Coordinate,
  weight: WeightClass,
  direction: CardinalDirection,
  maxDistance: number,
  otherEntities: RingEntityPlacement[],
  ring: RingConfig
): BounceTraceResult {
  const delta = DIRECTION_VECTORS[direction];
  let current = { ...start };
  let stepsMoved = 0;

  const squareToEntityId = new Map<string, string>();
  for (const e of otherEntities) {
    for (const sq of getOccupiedSquaresFor(
      e.position,
      e.onTurnbuckle,
      e.weight,
      ring
    )) {
      squareToEntityId.set(coordKey(sq), e.id);
    }
  }

  for (let step = 1; step <= maxDistance; step++) {
    const candidate: Coordinate = {
      x: current.x + delta.x,
      y: current.y + delta.y,
    };

    if (!isPlacementOnMat(candidate, weight, ring)) {
      return {
        finalPosition: current,
        stepsMoved,
        interruptedByEntityIds: [],
        hitRopeAtEnd: true,
      };
    }

    const candidateSquares = getOccupiedSquaresFor(
      candidate,
      null,
      weight,
      ring
    );
    const blockers = new Set<string>();
    for (const sq of candidateSquares) {
      const entityId = squareToEntityId.get(coordKey(sq));
      if (entityId) blockers.add(entityId);
    }

    if (blockers.size > 0) {
      return {
        finalPosition: current,
        stepsMoved,
        interruptedByEntityIds: Array.from(blockers),
        hitRopeAtEnd: false,
      };
    }

    current = candidate;
    stepsMoved = step;
  }

  return {
    finalPosition: current,
    stepsMoved,
    interruptedByEntityIds: [],
    hitRopeAtEnd: false,
  };
}
