import type {
  Coordinate,
  GameState,
  WrestlerInstance,
} from '../types/index.js';
import {
  arePlacementsInBaseContact,
  buildOccupiedSquareSet,
  canDeployAt,
  coordKey,
  getGridDistance,
  getOccupiedSquaresFor,
  getTurnbucklePosition,
  isPlacementOnMat,
  type CardinalDirection,
} from '../ring/index.js';
import {
  evaluateBeatdownOrReversal,
  rollCrowdDie,
  rollDicePool,
} from '../dice/index.js';
import {
  addCounter,
  appendLog,
  applyDamage,
  cleanupBrokenBaseContactModifiers,
  formatBeatdownSummary,
  formatReversalSummary,
  getDefinition,
  getInRingPlacements,
  isKnockedDown,
  resolveStatDicePool,
  toRingEntityPlacement,
  type MatchContext,
} from './statsResolver.js';
import {
  checkVictoryCondition,
  endWrestlerActivation,
} from './matchLifecycle.js';
import {
  applySpecialEffect,
  applySpecialKeywordsOnHit,
} from './effectsProcessor.js';
import {
  performBounceOffRopes,
  performThrow,
  resolveLiftRoll,
  resolveTripRoll,
} from './advancedActions.js';

function assertActive(state: GameState, wrestlerId: string): WrestlerInstance {
  if (state.phase !== 'ACTIVATION' || state.activeWrestlerId !== wrestlerId) {
    throw new Error(`Wrestler ${wrestlerId} is not active`);
  }
  const w = state.wrestlers[wrestlerId];
  if (!w || !w.inRing || w.removedFromGame) {
    throw new Error(`Wrestler ${wrestlerId} is not in ring`);
  }
  state.hasActedThisActivation = true;
  return w;
}

/**
 * Crowd Pleaser Aktion (AP = POP oder Karten-AP, oder 0 AP via (CROWD)-Trigger) (S. 20).
 */
export function performCrowdPleaser(
  state: GameState,
  wrestlerId: string,
  ctx: MatchContext,
  options: { freeFromCrowdKeyword?: boolean; targetFriendlyId?: string } = {}
): { activated: boolean; rolled: string } {
  const wrestler = assertActive(state, wrestlerId);
  if (!options.freeFromCrowdKeyword && isKnockedDown(wrestler)) {
    throw new Error('Knocked Down wrestler must stand up first');
  }

  const def = getDefinition(wrestler, ctx);
  const cp = def.crowdPleaser;
  const apCost = options.freeFromCrowdKeyword
    ? 0
    : cp.apCost ?? def.additionalStats.pop ?? 1;

  if (wrestler.remainingAp < apCost) {
    throw new Error(`Not enough AP for Crowd Pleaser (need ${apCost})`);
  }

  wrestler.remainingAp -= apCost;

  // Wenn in dieser Runde bereits versucht: Cheer (bzw. alles bei Heel) zählt als Blank (S. 20)
  let roll = rollCrowdDie(ctx.dice, ctx.rng);
  if (wrestler.crowdPleaserAttemptedThisRound) {
    if (cp.isHeel || roll === 'Cheer') {
      roll = 'Blank';
    }
  } else {
    wrestler.crowdPleaserAttemptedThisRound = true;
  }

  if (cp.isHeel) {
    if (roll === 'Boo') {
      addCounter(wrestler, 'CrowdPleaser', 1);
      const target = options.targetFriendlyId
        ? state.wrestlers[options.targetFriendlyId] ?? null
        : null;
      for (const eff of cp.effects) {
        applySpecialEffect(state, wrestler, target, eff, ctx);
      }
      appendLog(
        state,
        `${def.name} (Heel) triggers Crowd Pleaser "${cp.name}" on Boo! -> ${cp.description}`
      );
      return { activated: true, rolled: roll };
    }
    appendLog(
      state,
      `${def.name} (Heel) Crowd Pleaser "${cp.name}" rolled ${roll} (no effect).`
    );
    return { activated: false, rolled: roll };
  }

  // Normaler Wrestler
  if (roll === 'Cheer') {
    addCounter(wrestler, 'CrowdPleaser', 1);
    const target = options.targetFriendlyId
      ? state.wrestlers[options.targetFriendlyId] ?? null
      : null;
    for (const eff of cp.effects) {
      applySpecialEffect(state, wrestler, target, eff, ctx);
    }
    appendLog(
      state,
      `${def.name} triggers Crowd Pleaser "${cp.name}" on Cheer! -> ${cp.description}`
    );
    return { activated: true, rolled: roll };
  }

  if (roll === 'Boo') {
    addCounter(wrestler, '-AP', 1);
    appendLog(
      state,
      `${def.name} fails Crowd Pleaser "${cp.name}" (Boo) -> receives 1 (-AP) counter!`
    );
    return { activated: false, rolled: roll };
  }

  appendLog(
    state,
    `${def.name} Crowd Pleaser "${cp.name}" rolled Blank (no effect).`
  );
  return { activated: false, rolled: roll };
}

export interface PerformAbilityOptions {
  targetWrestlerId?: string;
  landingSquare?: Coordinate;
  throwSquare?: Coordinate;
  bounceDirection?: CardinalDirection;
}

/**
 * Führt eine charakter-spezifische Ability (Grapple, Rope, Turnbuckle, Active) aus.
 */
export function performWrestlerAbility(
  state: GameState,
  wrestlerId: string,
  abilityId: string,
  ctx: MatchContext,
  options: PerformAbilityOptions = {}
): { executed: boolean; hit?: boolean } {
  const wrestler = assertActive(state, wrestlerId);
  if (isKnockedDown(wrestler)) {
    throw new Error('Knocked Down wrestler must stand up first');
  }

  const def = getDefinition(wrestler, ctx);
  const ability = def.abilities.find((a) => a.id === abilityId);
  if (!ability) {
    throw new Error(`${def.name} does not have ability "${abilityId}"`);
  }

  const apCost = ability.apCost ?? 0;
  if (wrestler.remainingAp < apCost) {
    throw new Error(`Not enough AP for ${ability.name} (need ${apCost})`);
  }

  // 1. Rope Ability
  if (ability.category === 'rope') {
    const res = performBounceOffRopes(
      state,
      wrestlerId,
      options.bounceDirection,
      ctx,
      ability
    );
    return { executed: true, hit: res.hit };
  }

  // 2. Grapple Ability (nutzt attDice auf Karte vs GRP des Gegners, S. 12)
  if (ability.category === 'grapple') {
    if (!options.targetWrestlerId) {
      throw new Error(`${ability.name} requires targetWrestlerId`);
    }
    const target = state.wrestlers[options.targetWrestlerId];
    if (!target || !target.inRing || target.removedFromGame) {
      throw new Error('Invalid target for Grapple Ability');
    }
    if (
      !arePlacementsInBaseContact(
        toRingEntityPlacement(wrestler, ctx),
        toRingEntityPlacement(target, ctx),
        ctx.ring
      )
    ) {
      throw new Error('Target is not in base contact');
    }

    wrestler.remainingAp -= apCost;
    const attPool = ability.attDice ?? resolveStatDicePool(wrestler, 'grp', ctx);
    const defPool = resolveStatDicePool(target, 'grp', ctx);
    const attRoll = rollDicePool(attPool, ctx.dice, ctx.rng, 'grp-ab-att');
    const defRoll = rollDicePool(defPool, ctx.dice, ctx.rng, 'grp-ab-def');

    const isDevastating =
      ability.keywords?.some((k) => k.type === 'DEVASTATING') ?? false;
    const swing = evaluateBeatdownOrReversal(attRoll.total, defRoll.total, {
      isDevastating,
    });

    if (attRoll.total > defRoll.total) {
      let dmg = ability.damage ?? 0;
      if (swing.kind === 'beatdown') {
        dmg = swing.instantKo
          ? target.currentStamina
          : dmg + swing.bonusDamage;
        if (swing.knockdown) addCounter(target, 'Knockdown', 1);
      }
      applyDamage(state, target, dmg, ctx);
      applySpecialKeywordsOnHit(
        state,
        wrestler,
        target,
        ability.keywords,
        ctx
      );
      if (ability.effects) {
        for (const eff of ability.effects) {
          applySpecialEffect(state, wrestler, target, eff, ctx);
        }
      }
      const swingInfo =
        swing.kind === 'beatdown' ? ` [${formatBeatdownSummary(swing)}]` : '';
      appendLog(
        state,
        `${def.name} hits ${getDefinition(target, ctx).name} with ${ability.name} (${attRoll.total} vs ${defRoll.total}) -> ${dmg} DMG!${swingInfo}`
      );
      checkVictoryCondition(state);
      return { executed: true, hit: true };
    }

    if (swing.kind === 'reversal') {
      if (swing.damageToAttacker) {
        applyDamage(state, wrestler, swing.damageToAttacker, ctx);
      }
      if (swing.redirectAttackToAttacker) {
        applyDamage(
          state,
          wrestler,
          (ability.damage ?? 1) + (swing.bonusDamageOnRedirect ?? 0),
          ctx
        );
      }
      appendLog(
        state,
        `${def.name}'s ${ability.name} (${attRoll.total} vs ${defRoll.total}) -> ${formatReversalSummary(swing)}`
      );
      endWrestlerActivation(state, ctx);
    } else {
      appendLog(
        state,
        `${def.name}'s ${ability.name} misses (${attRoll.total} vs ${defRoll.total}).`
      );
    }
    return { executed: true, hit: false };
  }

  // 3. Turnbuckle Ability (inkl. (DEVASTATING), S. 16 & 22)
  if (ability.category === 'turnbuckle') {
    if (!wrestler.onTurnbuckle) {
      throw new Error(`${ability.name} requires wrestler to be on a turnbuckle`);
    }
    if (!options.targetWrestlerId || !options.landingSquare) {
      throw new Error(
        `${ability.name} requires targetWrestlerId and landingSquare`
      );
    }
    const target = state.wrestlers[options.targetWrestlerId];
    if (!target || !target.inRing || target.removedFromGame) {
      throw new Error('Invalid target for Turnbuckle Ability');
    }

    const tbPos = getTurnbucklePosition(wrestler.onTurnbuckle, ctx.ring);
    const targetDef = getDefinition(target, ctx);
    const targetOcc = getOccupiedSquaresFor(
      target.position,
      target.onTurnbuckle,
      targetDef.additionalStats.weight,
      ctx.ring
    );
    const range = ability.range ?? def.stats.mp;
    const minDist = Math.min(
      ...targetOcc.map((sq) => getGridDistance(tbPos, sq))
    );
    if (minDist > range) {
      throw new Error(`Target out of range (${minDist} > ${range})`);
    }

    const occupied = buildOccupiedSquareSet(
      getInRingPlacements(state, ctx, wrestlerId),
      ctx.ring
    );
    const landingOcc = getOccupiedSquaresFor(
      options.landingSquare,
      null,
      def.additionalStats.weight,
      ctx.ring
    );
    if (
      !isPlacementOnMat(
        options.landingSquare,
        def.additionalStats.weight,
        ctx.ring
      ) ||
      landingOcc.some((sq) => occupied.has(coordKey(sq)))
    ) {
      throw new Error('Invalid landing square for Turnbuckle Ability');
    }

    wrestler.remainingAp -= apCost;
    wrestler.onTurnbuckle = null;
    wrestler.position = { ...options.landingSquare };
    cleanupBrokenBaseContactModifiers(state, wrestler, ctx);

    const isDevastating =
      ability.keywords?.some((k) => k.type === 'DEVASTATING') ?? false;
    const attPool = ability.attDice ?? resolveStatDicePool(wrestler, 'att', ctx);
    const attRoll = rollDicePool(attPool, ctx.dice, ctx.rng, 'tb-ab-att');

    // Bei (DEVASTATING): trifft ALLE Wrestler in Base Contact (freundlich & feindlich!), einzeln verteidigt, keine Beatdowns/Reversals (S. 22)
    const affectedTargets = isDevastating
      ? Object.values(state.wrestlers).filter(
          (w) =>
            w.inRing &&
            !w.removedFromGame &&
            w.instanceId !== wrestlerId &&
            arePlacementsInBaseContact(
              toRingEntityPlacement(wrestler, ctx),
              toRingEntityPlacement(w, ctx),
              ctx.ring
            )
        )
      : [target];

    let anyHit = false;
    for (const t of affectedTargets) {
      const defPool = resolveStatDicePool(t, 'def', ctx);
      const defRoll = rollDicePool(defPool, ctx.dice, ctx.rng, 'tb-ab-def');
      const swing = evaluateBeatdownOrReversal(attRoll.total, defRoll.total, {
        isDevastating,
      });

      if (attRoll.total > defRoll.total) {
        anyHit = true;
        let dmg = ability.damage ?? 2;
        if (swing.kind === 'beatdown') {
          dmg = swing.instantKo ? t.currentStamina : dmg + swing.bonusDamage;
          if (swing.knockdown) addCounter(t, 'Knockdown', 1);
        }
        applyDamage(state, t, dmg, ctx);
        applySpecialKeywordsOnHit(state, wrestler, t, ability.keywords, ctx);
        appendLog(
          state,
          `${def.name}'s ${ability.name} hits ${getDefinition(t, ctx).name} (${attRoll.total} vs ${defRoll.total}) -> ${dmg} DMG!`
        );
      } else {
        appendLog(
          state,
          `${def.name}'s ${ability.name} misses ${getDefinition(t, ctx).name} (${attRoll.total} vs ${defRoll.total}).`
        );
      }
    }

    checkVictoryCondition(state);
    return { executed: true, hit: anyHit };
  }

  // 4. Active Ability (z. B. Antagonise, Da Boss)
  if (ability.category === 'active') {
    wrestler.remainingAp -= apCost;

    for (const eff of ability.effects ?? []) {
      if (eff.kind === 'rangedRollEffect') {
        if (!options.targetWrestlerId) {
          throw new Error(`${ability.name} requires targetWrestlerId`);
        }
        const target = state.wrestlers[options.targetWrestlerId];
        if (
          !target ||
          !target.inRing ||
          target.removedFromGame ||
          !wrestler.position ||
          !target.position
        ) {
          throw new Error('Invalid target for ranged ability');
        }
        const dist = getGridDistance(wrestler.position, target.position);
        if (dist > eff.range) {
          throw new Error(`Target out of range (${dist} > ${eff.range})`);
        }
        const roll = rollDicePool(eff.rollDice, ctx.dice, ctx.rng, 'act-roll');
        if (roll.total >= eff.minSuccessTotal) {
          for (const sub of eff.effectsOnSuccess) {
            applySpecialEffect(state, wrestler, target, sub, ctx);
          }
          appendLog(
            state,
            `${def.name} uses ${ability.name} on ${getDefinition(target, ctx).name} (rolled ${roll.total}) -> SUCCESS!`
          );
          return { executed: true, hit: true };
        }
        appendLog(
          state,
          `${def.name} uses ${ability.name} (rolled ${roll.total}) -> NO EFFECT.`
        );
        return { executed: true, hit: false };
      }

      if (eff.kind === 'autoLiftAndThrowFriendly') {
        if (!options.targetWrestlerId || !options.throwSquare) {
          throw new Error(
            `${ability.name} requires targetWrestlerId and throwSquare`
          );
        }
        const friendly = state.wrestlers[options.targetWrestlerId];
        if (
          !friendly ||
          friendly.ownerPlayerId !== wrestler.ownerPlayerId ||
          !friendly.inRing ||
          friendly.removedFromGame
        ) {
          throw new Error('Invalid friendly target for Da Boss');
        }
        const fWeight = getDefinition(friendly, ctx).additionalStats.weight;
        if (!eff.allowedWeights.includes(fWeight)) {
          throw new Error(`Target weight ${fWeight} not allowed`);
        }
        if (
          !arePlacementsInBaseContact(
            toRingEntityPlacement(wrestler, ctx),
            toRingEntityPlacement(friendly, ctx),
            ctx.ring
          )
        ) {
          throw new Error('Friendly target must be in base contact');
        }
        friendly.liftedByInstanceId = wrestler.instanceId;
        friendly.position = null;
        friendly.onTurnbuckle = null;
        wrestler.carryingInstanceId = friendly.instanceId;

        performThrow(state, wrestler.instanceId, options.throwSquare, ctx, {
          apCostOverride: eff.throwApCost,
        });
        return { executed: true, hit: true };
      }
    }
  }

  return { executed: false };
}

/**
 * Bringt zu Rundenbeginn einen Wrestler von der Sideline in die eigene Corner,
 * falls mindestens ein eigener Wrestler aus dem Spiel entfernt wurde (S. 8).
 */
export function deployFromSidelines(
  state: GameState,
  playerId: string,
  wrestlerId: string,
  position: Coordinate,
  ctx: MatchContext
): void {
  if (state.phase !== 'INITIATIVE_NOMINATION') {
    throw new Error('Sideline deployment is only allowed at the start of a round');
  }
  const player = state.players.find((p) => p.id === playerId);
  if (!player || !player.corner) {
    throw new Error('Player has no corner');
  }
  const wrestler = state.wrestlers[wrestlerId];
  if (
    !wrestler ||
    wrestler.ownerPlayerId !== playerId ||
    !wrestler.onSidelines ||
    wrestler.removedFromGame
  ) {
    throw new Error('Wrestler is not on the sidelines');
  }

  const def = getDefinition(wrestler, ctx);
  const occupied = buildOccupiedSquareSet(
    getInRingPlacements(state, ctx),
    ctx.ring
  );
  if (
    !canDeployAt(
      position,
      def.additionalStats.weight,
      player.corner,
      occupied,
      ctx.ring
    )
  ) {
    throw new Error('Invalid corner square for sideline deployment');
  }

  wrestler.onSidelines = false;
  wrestler.inRing = true;
  wrestler.position = { ...position };
  appendLog(
    state,
    `${player.name} brings ${def.name} from the sidelines to (${position.x},${position.y}).`
  );
}

/**
 * Löst eine ausstehende Verteidiger-Entscheidung (PendingPrompt) für Multiplayer / KI auf.
 */
export function resolvePendingPrompt(
  state: GameState,
  playerId: string,
  response: {
    statChoice?: 'def' | 'grp' | 'dex';
    dodgeSquare?: Coordinate;
  },
  ctx: MatchContext
): void {
  const prompt = state.pendingPrompt;
  if (!prompt) {
    throw new Error('No pending prompt to resolve');
  }
  if (prompt.awaitingPlayerId !== playerId) {
    throw new Error(`Expected response from ${prompt.awaitingPlayerId}`);
  }

  if (prompt.type === 'DEFENDER_STAT_CHOICE') {
    const attacker = state.wrestlers[prompt.attackerId];
    const defender = state.wrestlers[prompt.defenderId];
    if (!response.statChoice) {
      throw new Error('statChoice is required');
    }
    state.pendingPrompt = null;

    if (prompt.actionName === 'trip') {
      if (response.statChoice !== 'def' && response.statChoice !== 'dex') {
        throw new Error('Trip requires def or dex');
      }
      resolveTripRoll(
        state,
        attacker,
        defender,
        response.statChoice,
        ctx,
        response.dodgeSquare
      );
    } else {
      if (response.statChoice !== 'grp' && response.statChoice !== 'dex') {
        throw new Error('Lift requires grp or dex');
      }
      resolveLiftRoll(
        state,
        attacker,
        defender,
        response.statChoice,
        ctx,
        response.dodgeSquare
      );
    }
  }
}
