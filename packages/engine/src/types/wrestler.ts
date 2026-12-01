import type { DicePool } from './dice.js';
import type { AbilityDefinition, CrowdPleaserDefinition } from './abilities.js';

export type WrestlerRank = 'rookie' | 'superstar';
export type WeightClass = 1 | 2 | 3;

export interface WrestlerStats {
  att: DicePool;
  def: DicePool;
  grp: DicePool;
  dex: DicePool;
  mp: number;
  ap: number;
  stamina: number;
}

export interface WrestlerAdditionalStats {
  weight: WeightClass;
  /** Popularity (falls Karte kein direktes AP am Crowd Pleaser hat). */
  pop?: number;
  throwDistance: number;
}

export interface TagTeamInfo {
  teamName: string;
  partnerId: string;
}

/**
 * Vollständig konfigurierbare Wrestler-Definition (Karte / Editor / JSON).
 */
export interface WrestlerDefinition {
  id: string;
  name: string;
  rank: WrestlerRank;
  /** Casino-Zugehörigkeit (z. B. "Rolling Bones", "Kaiser's Palace", "Free Agent"). */
  casino: string;
  /** Optionale Team-Zugehörigkeit (z. B. "The Green Bruisers", "Heavy Pounders"). */
  team?: string;
  /** Kosten in Tausend Dosh (z. B. 150 = 150K, 275 = 275K). */
  doshCostK: number;
  /** Pfad oder URL zum Wrestler-Bild (für Karte & Ring-Token). */
  imageUrl?: string;
  tagTeam?: TagTeamInfo;
  stats: WrestlerStats;
  additionalStats: WrestlerAdditionalStats;
  abilities: AbilityDefinition[];
  crowdPleaser: CrowdPleaserDefinition;
  flavorText?: string;
}
