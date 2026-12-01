/** Alle unterstützten Würfeltypen in RUMBLESLAM. */
export type CombatDieType = 'copper' | 'silver' | 'gold';
export type DieType = CombatDieType | 'crowd';

/** Seitenwerte des Crowd-Würfels. */
export type CrowdDieFace = 'Blank' | 'Cheer' | 'Boo';

/** 6-seitiger Kampfwürfel (Copper, Silver, Gold). */
export type CombatDieFaces = [number, number, number, number, number, number];

/** 6-seitiger Crowd-Würfel. */
export type CrowdDieFaces = [
  CrowdDieFace,
  CrowdDieFace,
  CrowdDieFace,
  CrowdDieFace,
  CrowdDieFace,
  CrowdDieFace
];

/** Konfigurierbare Würfel-Definitionen (z. B. aus dice.json). */
export interface DiceConfig {
  copper: CombatDieFaces;
  silver: CombatDieFaces;
  gold: CombatDieFaces;
  crowd: CrowdDieFaces;
}

/**
 * Beschreibt einen Würfelpool inkl. festem Bonus/Malus,
 * z. B. "2S 1C + 1" => { silver: 2, copper: 1, modifier: 1 }.
 */
export interface DicePool {
  copper?: number;
  silver?: number;
  gold?: number;
  modifier?: number;
}

/** Einzelner geworfener Würfel (für Re-Roll-Tracking & UI). */
export interface RolledDie {
  id: string;
  type: DieType;
  result: number | CrowdDieFace;
  rerolled: boolean;
}
