import type {
  ActiveModifier,
  Coordinate,
  GameState,
  SpecialEffect,
  SpecialKeyword,
  WrestlerInstance,
} from '../types/index.js';
import {
  arePlacementsInBaseContact,
  buildOccupiedSquareSet,
  coordKey,
  getAvailableBounceDirections,
  getOccupiedSquaresFor,
  getTurnbuckleAt,
  isInBaseContactWithRope,
  isPlacementOnMat,
  traceBounceLine,
  type CardinalDirection,
} from '../ring/index.js';
import { rollCrowdDie, rollDicePool } from '../dice/index.js';
import {
  addCounter,
  addModifier,
  appendLog,
  applyDamage,
  getDefinition,
  getInRingPlacements,
  toRingEntityPlacement,
  type MatchContext,
} from './statsResolver.js';

/**
 * Berechnet die dominante Bewegungsrichtung von `from` nach `to` (für Shove / Bounceback).
 */
export function getStepDirection(from: Coordinate, to: Coordinate): Coordinate {
  return {
    x: Math.sign(to.x - from.x),
    y: Math.sign(to.y - from.y),
  };
}

/**
 * Wendet `(DAZED)` auf ein Ziel an (Regelbuch S. 21).
 */
export function applyDazed(
  state: GameState,
  target: WrestlerInstance,
  ctx: MatchContext
): void {
  const face = rollCrowdDie(ctx.dice, ctx.rng);
  const name = getDefinition(target, ctx).name;
  if (face === 'Cheer') {
    appendLog(state, `${name} shrugs off (DAZED) (Cheer).`);
    return;
  }
  addCounter(target, '-AP', 1);
  addCounter(target, '-MP', 1);
  if (face === 'Blank') {
    addCounter(target, 'Knockdown', 1);
    appendLog(
      state,
      `${name} is (DAZED) (Blank) -> Knockdown, -1 AP, -1 MP!`
    );
  } else {
    appendLog(state, `${name} is (DAZED) (Boo) -> -1 AP, -1 MP!`);
  }
}

/**
 * Schiebt einen Wrestler in gerader Richtung um `distance` Felder (für SHOVE X & BOUNCEBACK X).
 * Prüft Kollisionen mit anderen Wrestlern, Ropes (Bounced from Ropes) und Turnbuckles (Smashed +2 DMG).
 */
export function pushWrestlerInDirection(
  state: GameState,
  wrestler: WrestlerInstance,
  direction: Coordinate,
  distance: number,
  ctx: MatchContext,
  options: { triggerRopeBounce?: boolean } = {}
): {
  stepsMoved: number;
  hitRope: boolean;
  hitTurnbuckle: boolean;
  interruptedByIds: string[];
} {
  if (!wrestler.position || wrestler.onTurnbuckle || distance <= 0) {
    return {
      stepsMoved: 0,
      hitRope: false,
      hitTurnbuckle: false,
      interruptedByIds: [],
    };
  }

  const def = getDefinition(wrestler, ctx);
  const others = getInRingPlacements(state, ctx, wrestler.instanceId);
  const squareToId = new Map<string, string>();
  for (const e of others) {
    for (const sq of getOccupiedSquaresFor(
      e.position,
      e.onTurnbuckle,
      e.weight,
      ctx.ring
    )) {
      squareToId.set(coordKey(sq), e.id);
    }
  }

  let current = { ...wrestler.position };
  let stepsMoved = 0;

  for (let i = 0; i < distance; i++) {
    const candidate: Coordinate = {
      x: current.x + direction.x,
      y: current.y + direction.y,
    };

    // Prüfe ob ein Feld der neuen Position auf Rope oder Turnbuckle landet
    const occCandidate = getOccupiedSquaresFor(
      candidate,
      null,
      def.additionalStats.weight,
      ctx.ring
    );

    const hitsTurnbuckle = occCandidate.some(
      (sq) => getTurnbuckleAt(sq, ctx.ring) !== null
    );
    if (hitsTurnbuckle) {
      wrestler.position = current;
      applyDamage(state, wrestler, 2, ctx);
      appendLog(
        state,
        `${def.name} is Smashed Against the Turnbuckle (+2 DMG)!`
      );
      return {
        stepsMoved,
        hitRope: false,
        hitTurnbuckle: true,
        interruptedByIds: [],
      };
    }

    if (!isPlacementOnMat(candidate, def.additionalStats.weight, ctx.ring)) {
      wrestler.position = current;
      if (options.triggerRopeBounce) {
        triggerBouncedFromRopes(state, wrestler, ctx);
      }
      return {
        stepsMoved,
        hitRope: true,
        hitTurnbuckle: false,
        interruptedByIds: [],
      };
    }

    const blockers = new Set<string>();
    for (const sq of occCandidate) {
      const id = squareToId.get(coordKey(sq));
      if (id) blockers.add(id);
    }
    if (blockers.size > 0) {
      wrestler.position = current;
      return {
        stepsMoved,
        hitRope: false,
        hitTurnbuckle: false,
        interruptedByIds: Array.from(blockers),
      };
    }

    current = candidate;
    stepsMoved++;
  }

  wrestler.position = current;

  // Wenn durch SHOVE/Throw genau in Base Contact zum Seil bewegt -> Bounced from Ropes (S. 14)
  if (options.triggerRopeBounce) {
    const occFinal = getOccupiedSquaresFor(
      wrestler.position,
      null,
      def.additionalStats.weight,
      ctx.ring
    );
    if (isInBaseContactWithRope(occFinal, ctx.ring)) {
      triggerBouncedFromRopes(state, wrestler, ctx);
    }
  }

  return {
    stepsMoved,
    hitRope: false,
    hitTurnbuckle: false,
    interruptedByIds: [],
  };
}

/**
 * Bounced from the Ropes (Regelbuch S. 14):
 * Bewegt den Wrestler 5 Felder direkt vom Seil weg; bei Unterbrechung durch einen Gegner
 * führt der stehende Gegner sofort eine Rope Attack (+1C) gegen den bewegten Wrestler aus.
 */
export function triggerBouncedFromRopes(
  state: GameState,
  movingWrestler: WrestlerInstance,
  ctx: MatchContext,
  preferredDirection?: CardinalDirection
): void {
  if (!movingWrestler.position || movingWrestler.onTurnbuckle) return;

  const movingDef = getDefinition(movingWrestler, ctx);
  const occ = getOccupiedSquaresFor(
    movingWrestler.position,
    null,
    movingDef.additionalStats.weight,
    ctx.ring
  );
  const dirs = getAvailableBounceDirections(occ, ctx.ring);
  if (dirs.length === 0) return;

  const dir =
    preferredDirection && dirs.includes(preferredDirection)
      ? preferredDirection
      : dirs[0];

  const others = getInRingPlacements(state, ctx, movingWrestler.instanceId);
  const trace = traceBounceLine(
    movingWrestler.position,
    movingDef.additionalStats.weight,
    dir,
    5,
    others,
    ctx.ring
  );

  movingWrestler.position = { ...trace.finalPosition };
  appendLog(
    state,
    `${movingDef.name} is Bounced from the Ropes (${dir}, ${trace.stepsMoved} squares).`
  );

  // Wenn von einem gegnerischen Wrestler gestoppt -> stehender Gegner macht Rope Attack (+1C)
  const enemyStopperId = trace.interruptedByEntityIds.find((id) => {
    const w = state.wrestlers[id];
    return w && w.ownerPlayerId !== movingWrestler.ownerPlayerId;
  });

  if (enemyStopperId) {
    const stopper = state.wrestlers[enemyStopperId];
    const stopperDef = getDefinition(stopper, ctx);
    const attPool = {
      ...stopperDef.stats.att,
      copper: (stopperDef.stats.att.copper ?? 0) + 1,
    };
    const attRoll = rollDicePool(attPool, ctx.dice, ctx.rng, 'bounce-rope-att');
    const defRoll = rollDicePool(
      movingDef.stats.def,
      ctx.dice,
      ctx.rng,
      'bounce-rope-def'
    );
    if (attRoll.total > defRoll.total) {
      applyDamage(state, movingWrestler, 1, ctx);
      appendLog(
        state,
        `${stopperDef.name} intercepts with a Rope Attack (${attRoll.total} vs ${defRoll.total}) -> 1 DMG!`
      );
    } else {
      appendLog(
        state,
        `${stopperDef.name}'s intercepting Rope Attack misses (${attRoll.total} vs ${defRoll.total}).`
      );
    }
  }
}

/**
 * Wendet eine Liste von SpecialKeywords nach einem erfolgreichen Treffer an.
 */
export function applySpecialKeywordsOnHit(
  state: GameState,
  attacker: WrestlerInstance,
  defender: WrestlerInstance,
  keywords: SpecialKeyword[] | undefined,
  ctx: MatchContext
): { triggerCrowdPleaser: boolean; triggerFury: boolean } {
  let triggerCrowdPleaser = false;
  let triggerFury = false;
  if (!keywords) return { triggerCrowdPleaser, triggerFury };

  for (const kw of keywords) {
    switch (kw.type) {
      case 'AP_MOD':
        addCounter(
          defender,
          kw.value < 0 ? '-AP' : '+AP',
          Math.abs(kw.value),
          Math.abs(kw.value) >= 2 ? 2 : 1
        );
        break;
      case 'MP_MOD':
        addCounter(
          defender,
          kw.value < 0 ? '-MP' : '+MP',
          Math.abs(kw.value),
          Math.abs(kw.value) >= 2 ? 2 : 1
        );
        break;
      case 'BLEEDING':
        addCounter(defender, 'Bleeding', 1);
        break;
      case 'KNOCKDOWN':
        addCounter(defender, 'Knockdown', 1);
        break;
      case 'DAZED':
        applyDazed(state, defender, ctx);
        break;
      case 'CROWD':
        triggerCrowdPleaser = true;
        break;
      case 'FURY':
        triggerFury = true;
        break;
      case 'LIFTED':
        if (
          arePlacementsInBaseContact(
            toRingEntityPlacement(attacker, ctx),
            toRingEntityPlacement(defender, ctx),
            ctx.ring
          )
        ) {
          defender.liftedByInstanceId = attacker.instanceId;
          defender.position = null;
          defender.onTurnbuckle = null;
          attacker.carryingInstanceId = defender.instanceId;
        }
        break;
      case 'SHOVE':
        if (attacker.position && defender.position) {
          const dir = getStepDirection(attacker.position, defender.position);
          pushWrestlerInDirection(state, defender, dir, kw.distance, ctx, {
            triggerRopeBounce: true,
          });
        }
        break;
      case 'BOUNCEBACK':
        if (attacker.position && defender.position) {
          const dir = getStepDirection(defender.position, attacker.position);
          pushWrestlerInDirection(state, attacker, dir, kw.distance, ctx, {
            triggerRopeBounce: false,
          });
        }
        break;
      default:
        break;
    }
  }

  return { triggerCrowdPleaser, triggerFury };
}

/**
 * Wendet ein strukturiertes SpecialEffect-Objekt (z. B. aus Crowd Pleaser oder Active Ability) an.
 */
export function applySpecialEffect(
  state: GameState,
  source: WrestlerInstance,
  target: WrestlerInstance | null,
  effect: SpecialEffect,
  ctx: MatchContext
): void {
  const friendlyWrestlers = Object.values(state.wrestlers).filter(
    (w) =>
      w.ownerPlayerId === source.ownerPlayerId &&
      w.inRing &&
      !w.removedFromGame
  );

  switch (effect.kind) {
    case 'addCounter': {
      const targets =
        effect.target === 'self'
          ? [source]
          : effect.target === 'allFriendly'
          ? friendlyWrestlers
          : target
          ? [target]
          : [];
      for (const t of targets) {
        addCounter(
          t,
          effect.counter,
          effect.count,
          effect.count >= 2 ? 2 : 1
        );
      }
      break;
    }
    case 'overrideStatDice': {
      const mod: ActiveModifier = {
        id: `mod-${Date.now()}-${Math.random()}`,
        sourceWrestlerId: source.instanceId,
        duration: effect.duration,
        expiresAfterActivationOfWrestlerId:
          effect.duration === 'untilEndOfNextActivation'
            ? source.instanceId
            : undefined,
        statOverride: { stat: effect.stat, dice: effect.dice },
      };
      addModifier(source, mod);
      break;
    }
    case 'overrideNumericStat': {
      if (effect.stat === 'mp' || effect.stat === 'ap') {
        addModifier(source, {
          id: `mod-${Date.now()}-${Math.random()}`,
          sourceWrestlerId: source.instanceId,
          duration: effect.duration,
          expiresAfterActivationOfWrestlerId:
            effect.duration === 'untilEndOfNextActivation'
              ? source.instanceId
              : undefined,
          numericOverride: { stat: effect.stat, value: effect.value },
        });
      }
      // 'throw' override wird analog unterstützt
      if (effect.stat === 'throw') {
        addModifier(source, {
          id: `mod-${Date.now()}-${Math.random()}`,
          sourceWrestlerId: source.instanceId,
          duration: effect.duration,
          expiresAfterActivationOfWrestlerId:
            effect.duration === 'untilEndOfNextActivation'
              ? source.instanceId
              : undefined,
          numericOverride: { stat: 'throw', value: effect.value },
        });
      }
      break;
    }
    case 'modifyNumericStat': {
      const recipients =
        effect.target === 'allFriendly'
          ? friendlyWrestlers
          : effect.target === 'target' && target
          ? [target]
          : [source];
      for (const r of recipients) {
        addModifier(r, {
          id: `mod-${Date.now()}-${Math.random()}`,
          sourceWrestlerId: source.instanceId,
          duration: effect.duration,
          expiresAfterActivationOfWrestlerId:
            effect.duration === 'untilEndOfNextActivation'
              ? r.instanceId
              : undefined,
          numericDelta: { stat: effect.stat, delta: effect.delta },
        });
      }
      break;
    }
    case 'overrideActionDamage': {
      addModifier(source, {
        id: `mod-${Date.now()}-${Math.random()}`,
        sourceWrestlerId: source.instanceId,
        duration: effect.duration,
        expiresAfterActivationOfWrestlerId:
          effect.duration === 'untilEndOfNextActivation'
            ? source.instanceId
            : undefined,
        actionDamageOverride: {
          actionType: effect.actionType,
          damage: effect.damage,
        },
      });
      break;
    }
    case 'modifyActionDamage': {
      const recipients =
        effect.target === 'allFriendly' ? friendlyWrestlers : [source];
      for (const r of recipients) {
        addModifier(r, {
          id: `mod-${Date.now()}-${Math.random()}`,
          sourceWrestlerId: source.instanceId,
          duration: effect.duration,
          actionDamageDelta: {
            actionType: effect.actionType,
            delta: effect.delta,
          },
        });
      }
      break;
    }
    case 'setDefZeroAgainstBrawl': {
      if (target) {
        addModifier(target, {
          id: `mod-${Date.now()}-${Math.random()}`,
          sourceWrestlerId: source.instanceId,
          duration: effect.duration,
          defZeroAgainstBrawl: true,
        });
      }
      break;
    }
    case 'createBonusDicePool': {
      state.bonusDicePools.push({
        id: `pool-${state.bonusDicePools.length + 1}`,
        ownerWrestlerId: source.instanceId,
        dieType: effect.dieType,
        remainingCount: effect.count,
        expiresAtEndOfRound: state.round,
      });
      break;
    }
    default:
      break;
  }
}

/**
 * Hilfsfunktion für freie Platzierung in Base Contact (z. B. nach Ausstieg/Fallenlassen).
 */
export function findClosestUnoccupiedMatSquare(
  origin: Coordinate,
  weight: 1 | 2 | 3,
  state: GameState,
  ctx: MatchContext,
  excludeId?: string
): Coordinate | null {
  const occupied = buildOccupiedSquareSet(
    getInRingPlacements(state, ctx, excludeId),
    ctx.ring
  );
  for (let radius = 1; radius <= 4; radius++) {
    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const candidate = { x: origin.x + dx, y: origin.y + dy };
        if (!isPlacementOnMat(candidate, weight, ctx.ring)) continue;
        const occ = getOccupiedSquaresFor(candidate, null, weight, ctx.ring);
        if (!occ.some((sq) => occupied.has(coordKey(sq)))) {
          return candidate;
        }
      }
    }
  }
  return null;
}
