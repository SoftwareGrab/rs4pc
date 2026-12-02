import type {
  ActiveModifier,
  CombatLogEntry,
  CounterType,
  DiceConfig,
  DicePool,
  GameState,
  RingConfig,
  WrestlerDefinition,
  WrestlerInstance,
} from '../types/index.js';
import type { RandomSource, RingEntityPlacement } from '../index.js';
import { arePlacementsInBaseContact } from '../ring/index.js';

export interface MatchContext {
  ring: RingConfig;
  dice: DiceConfig;
  definitions: Record<string, WrestlerDefinition>;
  rng: RandomSource;
}

export function getDefinition(
  wrestler: WrestlerInstance,
  ctx: MatchContext
): WrestlerDefinition {
  const def = ctx.definitions[wrestler.definitionId];
  if (!def) {
    throw new Error(`Missing WrestlerDefinition for "${wrestler.definitionId}"`);
  }
  return def;
}

export function isKnockedDown(wrestler: WrestlerInstance): boolean {
  return (wrestler.counters.Knockdown ?? 0) > 0;
}

export function isKOd(wrestler: WrestlerInstance): boolean {
  return wrestler.currentStamina <= 0;
}

export function canUsePassiveAbilities(wrestler: WrestlerInstance): boolean {
  return (
    wrestler.inRing &&
    !wrestler.removedFromGame &&
    !isKnockedDown(wrestler) &&
    wrestler.liftedByInstanceId === null
  );
}

export function toRingEntityPlacement(
  wrestler: WrestlerInstance,
  ctx: MatchContext
): RingEntityPlacement {
  const def = getDefinition(wrestler, ctx);
  return {
    id: wrestler.instanceId,
    position: wrestler.position,
    onTurnbuckle: wrestler.onTurnbuckle,
    weight: def.additionalStats.weight,
  };
}

export function getInRingPlacements(
  state: GameState,
  ctx: MatchContext,
  excludeInstanceId?: string
): RingEntityPlacement[] {
  return Object.values(state.wrestlers)
    .filter(
      (w) =>
        w.inRing &&
        !w.removedFromGame &&
        w.liftedByInstanceId === null &&
        w.instanceId !== excludeInstanceId
    )
    .map((w) => toRingEntityPlacement(w, ctx));
}

export function addCounter(
  wrestler: WrestlerInstance,
  counter: CounterType,
  count: number,
  maxAllowed = 1
): void {
  const current = wrestler.counters[counter] ?? 0;
  const next = Math.min(maxAllowed, current + count);
  if (next > 0) {
    wrestler.counters[counter] = next;
  }
}

export function removeCounter(
  wrestler: WrestlerInstance,
  counter: CounterType
): void {
  delete wrestler.counters[counter];
}

export function resolveStatDicePool(
  wrestler: WrestlerInstance,
  stat: 'att' | 'def' | 'grp' | 'dex',
  ctx: MatchContext,
  options: { forInitiative?: boolean; isBrawlDefense?: boolean } = {}
): DicePool {
  const def = getDefinition(wrestler, ctx);

  // KO'd setzt ATT, DEF, GRP, DEX auf 0 (außer DEX für Initiative, S. 11)
  if (isKOd(wrestler) && !(stat === 'dex' && options.forInitiative)) {
    return {};
  }

  // Knockdown setzt DEF auf 0 (S. 11)
  if (stat === 'def' && isKnockedDown(wrestler)) {
    return {};
  }

  // Headlock o.ä.: DEF = 0 gegen Brawl-Angriffe
  if (
    stat === 'def' &&
    options.isBrawlDefense &&
    wrestler.modifiers.some((m) => m.defZeroAgainstBrawl)
  ) {
    return {};
  }

  let pool: DicePool = { ...def.stats[stat] };

  // Stat-Override (z. B. Fight or Fight -> 1G+1, Iron Grip -> 3S+1)
  for (const mod of wrestler.modifiers) {
    if (mod.statOverride && mod.statOverride.stat === stat) {
      pool = { ...mod.statOverride.dice };
    }
  }

  // Stat-Bonus/-Malus (z. B. Antagonise +1 ATT)
  const bonusKey = `${stat}Bonus` as
    | 'attBonus'
    | 'defBonus'
    | 'grpBonus'
    | 'dexBonus';
  let extraMod = pool.modifier ?? 0;
  for (const mod of wrestler.modifiers) {
    if (mod.numericDelta && mod.numericDelta.stat === bonusKey) {
      extraMod += mod.numericDelta.delta;
    }
  }

  return {
    ...pool,
    ...(extraMod !== 0 ? { modifier: extraMod } : {}),
  };
}

export function resolveMaxMp(
  wrestler: WrestlerInstance,
  ctx: MatchContext
): number {
  const def = getDefinition(wrestler, ctx);
  let mp = def.stats.mp;
  for (const mod of wrestler.modifiers) {
    if (mod.numericOverride?.stat === 'mp') {
      mp = mod.numericOverride.value;
    }
  }
  return mp;
}

export function resolveMaxAp(
  wrestler: WrestlerInstance,
  ctx: MatchContext
): number {
  const def = getDefinition(wrestler, ctx);
  let ap = def.stats.ap;
  for (const mod of wrestler.modifiers) {
    if (mod.numericOverride?.stat === 'ap') {
      ap = mod.numericOverride.value;
    }
  }
  return ap;
}

export function resolveActionDamage(
  wrestler: WrestlerInstance,
  actionType: 'brawl' | 'grapple' | 'rope' | 'turnbuckle',
  baseDamage: number
): number {
  let dmg = baseDamage;
  for (const mod of wrestler.modifiers) {
    if (mod.actionDamageOverride?.actionType === actionType) {
      dmg = mod.actionDamageOverride.damage;
    }
  }
  for (const mod of wrestler.modifiers) {
    if (mod.actionDamageDelta?.actionType === actionType) {
      dmg += mod.actionDamageDelta.delta;
    }
  }
  return Math.max(0, dmg);
}

import type { BeatdownOutcome, ReversalOutcome } from '../dice/index.js';

export function formatBeatdownSummary(bd: BeatdownOutcome): string {
  if (bd.instantKo) return `BEATDOWN (Diff ${bd.margin}): Instant KO!`;
  const parts: string[] = [`+${bd.bonusDamage} DMG`];
  if (bd.shoveDistance) parts.push(`SHOVE ${bd.shoveDistance}`);
  if (bd.dazed) parts.push('DAZED');
  if (bd.knockdown) parts.push('KNOCKDOWN');
  return `BEATDOWN (Diff ${bd.margin}): ${parts.join(', ')}`;
}

export function formatReversalSummary(rev: ReversalOutcome): string {
  const parts: string[] = ['Activation ends'];
  if (rev.damageToAttacker) parts.push(`${rev.damageToAttacker} DMG to attacker`);
  if (rev.shoveAttackerDistance) {
    parts.push(`SHOVE ${rev.shoveAttackerDistance}`);
  }
  if (rev.redirectAttackToAttacker) {
    const extra = rev.bonusDamageOnRedirect
      ? ` with +${rev.bonusDamageOnRedirect} DMG`
      : '';
    parts.push(`attack hits attacker instead${extra}`);
  }
  if (rev.crowdPleaseDefender) parts.push('CROWD PLEASE');
  return `REVERSAL (Diff ${rev.margin}): ${parts.join(', ')}!`;
}

export function appendLog(state: GameState, message: string): void {
  const entry: CombatLogEntry = {
    id: `log-${state.combatLog.length + 1}`,
    round: state.round,
    timestamp: Date.now(),
    message,
  };
  state.combatLog.push(entry);
}

/**
 * Wendet Schaden auf einen Wrestler an (STA kann nicht unter 0 fallen).
 * Bei 0 STA wird der Wrestler KO'd (+ Knockdown-Counter, Bleeding entfernt).
 * Falls der Wrestler jemanden trägt, wird der getragene Wrestler fallen gelassen.
 */
export function applyDamage(
  state: GameState,
  target: WrestlerInstance,
  damage: number,
  ctx: MatchContext
): void {
  if (damage <= 0 || target.removedFromGame) return;

  const prevSta = target.currentStamina;
  target.currentStamina = Math.max(0, target.currentStamina - damage);

  // Wenn ein tragender Wrestler Schaden nimmt, lässt er den getragenen Wrestler fallen (S. 17)
  if (target.carryingInstanceId) {
    dropCarriedWrestler(state, target, ctx);
  }

  if (prevSta > 0 && target.currentStamina === 0) {
    addCounter(target, 'Knockdown', 1);
    removeCounter(target, 'Bleeding');
    removeCounter(target, 'CrowdPleaser');
    const def = getDefinition(target, ctx);
    appendLog(state, `${def.name} (${target.instanceId}) is KO'd!`);
  }
}

export function healStamina(
  target: WrestlerInstance,
  amount: number,
  ctx: MatchContext
): void {
  if (amount <= 0 || target.removedFromGame) return;
  const maxSta = getDefinition(target, ctx).stats.stamina;
  target.currentStamina = Math.min(maxSta, target.currentStamina + amount);
}

/**
 * Setzt einen getragenen Wrestler wieder in Base Contact (oder auf Position des Trägers als Fallback).
 */
export function dropCarriedWrestler(
  state: GameState,
  carrier: WrestlerInstance,
  ctx: MatchContext
): void {
  if (!carrier.carryingInstanceId) return;
  const carried = state.wrestlers[carrier.carryingInstanceId];
  carrier.carryingInstanceId = null;
  if (!carried) return;

  carried.liftedByInstanceId = null;
  if (carrier.position && !carried.position) {
    // Fallback: nahe beim Träger platzieren; detaillierte Platzierung folgt in Lift/Throw
    carried.position = { ...carrier.position };
  }
  const carriedDef = getDefinition(carried, ctx);
  appendLog(state, `${carriedDef.name} was dropped.`);
}

/**
 * Entfernt "whileInBaseContact"-Modifikatoren (z. B. Headlock), wenn kein Base Contact mehr besteht.
 */
export function cleanupBrokenBaseContactModifiers(
  state: GameState,
  movedWrestler: WrestlerInstance,
  ctx: MatchContext
): void {
  const movedPlacement = toRingEntityPlacement(movedWrestler, ctx);
  for (const other of Object.values(state.wrestlers)) {
    if (!other.inRing || other.removedFromGame) continue;
    if (other.instanceId === movedWrestler.instanceId) continue;

    const inContact = arePlacementsInBaseContact(
      movedPlacement,
      toRingEntityPlacement(other, ctx),
      ctx.ring
    );
    if (inContact) continue;

    other.modifiers = other.modifiers.filter(
      (m) =>
        !(
          m.duration === 'whileInBaseContact' &&
          m.sourceWrestlerId === movedWrestler.instanceId
        )
    );
    movedWrestler.modifiers = movedWrestler.modifiers.filter(
      (m) =>
        !(
          m.duration === 'whileInBaseContact' &&
          m.sourceWrestlerId === other.instanceId
        )
    );
  }
}

export function addModifier(
  target: WrestlerInstance,
  modifier: ActiveModifier
): void {
  target.modifiers.push(modifier);
}
