import type { DicePool } from './dice.js';

/** Kategorien für Wrestler-Fähigkeiten gemäß Regelbuch V2.0. */
export type AbilityCategory =
  | 'grapple'
  | 'rope'
  | 'turnbuckle'
  | 'active'
  | 'passive'
  | 'choice'
  | 'tagTeam';

/** Universelle Spezialregeln (Keywords) aus dem Regelbuch. */
export type SpecialKeyword =
  | { type: 'AP_MOD'; value: number } // z. B. (-1AP), (-2AP), (+1AP)
  | { type: 'MP_MOD'; value: number } // z. B. (-1MP), (+1MP)
  | { type: 'BLEEDING' }
  | { type: 'BOUNCEBACK'; distance: number }
  | { type: 'CROWD' }
  | { type: 'DAZED' }
  | { type: 'DEVASTATING' }
  | { type: 'DIRTY' }
  | { type: 'FURY' }
  | { type: 'IMPACT' }
  | { type: 'JUMP' }
  | { type: 'KNOCKDOWN' }
  | { type: 'LIFTED' }
  | { type: 'ROCKET' }
  | { type: 'SHOVE'; distance: number }
  | { type: 'THROW'; distance: number };

export type DurationScope =
  | 'immediate'
  | 'untilEndOfActivation'
  | 'untilEndOfNextActivation'
  | 'untilEndOfRound'
  | 'whileInBaseContact';

export type TargetScope =
  | 'self'
  | 'target'
  | 'allFriendly'
  | 'singleFriendly'
  | 'adjacentWrestlers';

/**
 * Modulare Effekt-Bausteine für Karten-Sonderregeln,
 * damit Wrestler komplett datengetrieben konfiguriert werden können.
 */
export type SpecialEffect =
  | {
      kind: 'selfDamageOnMiss';
      damage: number;
    }
  | {
      kind: 'overrideStatDice';
      stat: 'att' | 'def' | 'grp' | 'dex';
      dice: DicePool;
      duration: DurationScope;
    }
  | {
      kind: 'overrideNumericStat';
      stat: 'throw' | 'mp' | 'ap';
      value: number;
      duration: DurationScope;
    }
  | {
      kind: 'modifyNumericStat';
      stat: 'attBonus' | 'defBonus' | 'grpBonus' | 'dexBonus';
      delta: number;
      target: TargetScope;
      duration: DurationScope;
    }
  | {
      kind: 'overrideActionDamage';
      actionType: 'brawl' | 'grapple' | 'rope' | 'turnbuckle';
      damage: number;
      duration: DurationScope;
    }
  | {
      kind: 'modifyActionDamage';
      actionType: 'brawl' | 'grapple' | 'rope' | 'turnbuckle';
      delta: number;
      target: TargetScope;
      duration: DurationScope;
    }
  | {
      kind: 'addCounter';
      counter: '-AP' | '+AP' | '-MP' | '+MP' | 'Bleeding' | 'Knockdown';
      count: number;
      target: TargetScope;
    }
  | {
      kind: 'rangedRollEffect';
      range: number;
      rollDice: DicePool;
      minSuccessTotal: number;
      effectsOnSuccess: SpecialEffect[];
    }
  | {
      kind: 'autoLiftAndThrowFriendly';
      allowedWeights: (1 | 2 | 3)[];
      throwApCost: number;
    }
  | {
      kind: 'damageAdjacentDuringRopeMove';
      damage: number;
      ignoreTarget: boolean;
      affectsFriendly: boolean;
    }
  | {
      kind: 'setDefZeroAgainstBrawl';
      duration: DurationScope;
    }
  | {
      kind: 'replenishStamina';
      amount: number;
      triggers: ('onEndOfRound' | 'onStartOfActivation')[];
    }
  | {
      kind: 'createBonusDicePool';
      dieType: 'copper' | 'silver' | 'gold';
      count: number;
      usableBy: 'allFriendly';
      maxPerRoll: number;
      duration: DurationScope;
    };

export interface AbilityDefinition {
  id: string;
  name: string;
  category: AbilityCategory;
  /** AP-Kosten (entfällt bei Passive/Choice). */
  apCost?: number;
  /** Angriffswürfel (bei Angriffs-Abilities). */
  attDice?: DicePool;
  /** Basisschaden (falls Angriff). */
  damage?: number;
  /** Reichweite in Feldern (z. B. bei Turnbuckle oder Fernkampf-Active). */
  range?: number;
  /** Universelle Regelbuch-Keywords. */
  keywords?: SpecialKeyword[];
  /** Strukturierte Sonder-Effekte (für Engine). */
  effects?: SpecialEffect[];
  /** Für Choice-Abilities: auswählbare Optionen. */
  choiceOptions?: Omit<AbilityDefinition, 'choiceOptions'>[];
  /** Regeltext der Karte für Anzeige im UI/Editor. */
  description?: string;
}

export interface CrowdPleaserDefinition {
  name: string;
  /** AP-Kosten (falls auf Karte direkt angegeben, sonst über POP). */
  apCost?: number;
  /** true = Heel (triggert auf Boo statt Cheer). */
  isHeel: boolean;
  description: string;
  effects: SpecialEffect[];
}
