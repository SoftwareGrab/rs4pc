/**
 * 1-basierte Koordinate auf dem 12x12-Ring-Grid.
 * x = Spalte (1..12), y = Reihe (1..12).
 */
export interface Coordinate {
  x: number;
  y: number;
}

export type TileType = 'mat' | 'rope' | 'turnbuckle';

export type CornerId =
  | 'top-left'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-right';

export interface TurnbuckleConfig {
  corner: CornerId;
  position: Coordinate;
}

/**
 * Konfigurierbare Ring-Geometrie.
 * Standard: 12x12 Grid (144 Felder) -> 4 Turnbuckles + 40 Ropes + 100 Mat-Felder = 104 platzierbare Felder.
 */
export interface RingConfig {
  width: number;
  height: number;
  /** Aufstellungsreichweite in Feldern ab dem gewählten Turnbuckle (Standard: 5). */
  deploymentRangeFromTurnbuckle: number;
  turnbuckles: TurnbuckleConfig[];
}
