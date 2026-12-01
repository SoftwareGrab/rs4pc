import type {
  CombatDieType,
  CrowdDieFace,
  DiceConfig,
  DicePool,
  RolledDie,
} from '../types/index.js';

/** Liefert eine Zufallszahl im Bereich [0, 1). */
export type RandomSource = () => number;

/**
 * Deterministischer Mulberry32-PRNG für reproduzierbare Tests, Replays und Server-Seeds.
 */
export function createSeededRng(seed: number): RandomSource {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickFaceIndex(rng: RandomSource): number {
  return Math.floor(rng() * 6);
}

export function rollCombatDie(
  type: CombatDieType,
  config: DiceConfig,
  rng: RandomSource = Math.random
): number {
  const faces = config[type];
  return faces[pickFaceIndex(rng)];
}

export function rollCrowdDie(
  config: DiceConfig,
  rng: RandomSource = Math.random
): CrowdDieFace {
  return config.crowd[pickFaceIndex(rng)];
}

export interface DicePoolRollResult {
  dice: RolledDie[];
  modifier: number;
  total: number;
}

/**
 * Würfelt einen kompletten DicePool (z. B. "2S 1C + 1") und liefert Einzelwürfel + Summe.
 */
export function rollDicePool(
  pool: DicePool,
  config: DiceConfig,
  rng: RandomSource = Math.random,
  idPrefix = 'die'
): DicePoolRollResult {
  const dice: RolledDie[] = [];
  let counter = 0;

  const pushDice = (type: CombatDieType, count: number | undefined) => {
    const n = count ?? 0;
    for (let i = 0; i < n; i++) {
      counter++;
      dice.push({
        id: `${idPrefix}-${counter}`,
        type,
        result: rollCombatDie(type, config, rng),
        rerolled: false,
      });
    }
  };

  pushDice('gold', pool.gold);
  pushDice('silver', pool.silver);
  pushDice('copper', pool.copper);

  const modifier = pool.modifier ?? 0;
  return {
    dice,
    modifier,
    total: calculateDiceTotal(dice, modifier),
  };
}

export function calculateDiceTotal(dice: RolledDie[], modifier = 0): number {
  const sum = dice.reduce((acc, d) => {
    return typeof d.result === 'number' ? acc + d.result : acc;
  }, 0);
  return sum + modifier;
}

/**
 * Würfelt einen einzelnen Würfel neu ("Never re-roll a re-roll!").
 */
export function rerollSingleDie(
  dice: RolledDie[],
  dieId: string,
  config: DiceConfig,
  modifier = 0,
  rng: RandomSource = Math.random
): DicePoolRollResult {
  const target = dice.find((d) => d.id === dieId);
  if (!target) {
    throw new Error(`Die with id "${dieId}" not found.`);
  }
  if (target.rerolled) {
    throw new Error(`Die "${dieId}" was already rerolled. Never re-roll a re-roll!`);
  }

  const nextDice = dice.map((d) => {
    if (d.id !== dieId) return d;
    const nextResult =
      d.type === 'crowd'
        ? rollCrowdDie(config, rng)
        : rollCombatDie(d.type, config, rng);
    return {
      ...d,
      result: nextResult,
      rerolled: true,
    };
  });

  return {
    dice: nextDice,
    modifier,
    total: calculateDiceTotal(nextDice, modifier),
  };
}

export interface BeatdownOutcome {
  kind: 'beatdown';
  margin: number;
  bonusDamage: number;
  shoveDistance?: number;
  dazed?: boolean;
  knockdown?: boolean;
  instantKo?: boolean;
}

export interface ReversalOutcome {
  kind: 'reversal';
  margin: number;
  endActivation: true;
  damageToAttacker?: number;
  shoveAttackerDistance?: number;
  redirectAttackToAttacker?: boolean;
  bonusDamageOnRedirect?: number;
  crowdPleaseDefender?: boolean;
}

export type CombatSwingOutcome =
  | { kind: 'none'; margin: number }
  | BeatdownOutcome
  | ReversalOutcome;

/**
 * Wertet die Beatdown- und Reversal-Tabellen (Regelbuch S. 11 & 29) aus.
 */
export function evaluateBeatdownOrReversal(
  attackerTotal: number,
  defenderTotal: number,
  options: { isPin?: boolean; isDevastating?: boolean } = {}
): CombatSwingOutcome {
  if (options.isPin || options.isDevastating) {
    return { kind: 'none', margin: attackerTotal - defenderTotal };
  }

  const diff = attackerTotal - defenderTotal;
  if (diff >= 4) {
    if (diff === 4) {
      return { kind: 'beatdown', margin: diff, bonusDamage: 1 };
    }
    if (diff === 5) {
      return {
        kind: 'beatdown',
        margin: diff,
        bonusDamage: 1,
        shoveDistance: 2,
      };
    }
    if (diff === 6) {
      return { kind: 'beatdown', margin: diff, bonusDamage: 2, dazed: true };
    }
    if (diff === 7) {
      return {
        kind: 'beatdown',
        margin: diff,
        bonusDamage: 2,
        knockdown: true,
      };
    }
    return { kind: 'beatdown', margin: diff, bonusDamage: 0, instantKo: true };
  }

  if (diff <= -4) {
    const revMargin = Math.abs(diff);
    if (revMargin === 4) {
      return { kind: 'reversal', margin: revMargin, endActivation: true };
    }
    if (revMargin === 5) {
      return {
        kind: 'reversal',
        margin: revMargin,
        endActivation: true,
        damageToAttacker: 1,
        shoveAttackerDistance: 2,
      };
    }
    if (revMargin === 6) {
      return {
        kind: 'reversal',
        margin: revMargin,
        endActivation: true,
        redirectAttackToAttacker: true,
      };
    }
    if (revMargin === 7) {
      return {
        kind: 'reversal',
        margin: revMargin,
        endActivation: true,
        redirectAttackToAttacker: true,
        bonusDamageOnRedirect: 1,
      };
    }
    return {
      kind: 'reversal',
      margin: revMargin,
      endActivation: true,
      redirectAttackToAttacker: true,
      bonusDamageOnRedirect: 1,
      crowdPleaseDefender: true,
    };
  }

  return { kind: 'none', margin: diff };
}
