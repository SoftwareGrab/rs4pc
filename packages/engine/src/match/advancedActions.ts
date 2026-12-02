import type {
  AbilityDefinition,
  Coordinate,
  DicePool,
  GameState,
  WrestlerInstance,
} from '../types/index.js';
import {
  arePlacementsInBaseContact,
  buildOccupiedSquareSet,
  coordKey,
  getAvailableBounceDirections,
  getGridDistance,
  getOccupiedSquaresFor,
  getTileType,
  getTurnbuckleAt,
  getTurnbucklesInBaseContact,
  isInBaseContactWithRope,
  isInsideRingBounds,
  isPlacementOnMat,
  traceBounceLine,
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
  canUsePassiveAbilities,
  cleanupBrokenBaseContactModifiers,
  formatBeatdownSummary,
  formatReversalSummary,
  getDefinition,
  getInRingPlacements,
  isKnockedDown,
  isKOd,
  resolveActionDamage,
  resolveStatDicePool,
  toRingEntityPlacement,
  type MatchContext,
} from './statsResolver.js';
import {
  checkVictoryCondition,
  endWrestlerActivation,
} from './matchLifecycle.js';
import {
  applySpecialKeywordsOnHit,
  findClosestUnoccupiedMatSquare,
  triggerBouncedFromRopes,
} from './effectsProcessor.js';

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

function resolveThrowDistance(
  wrestler: WrestlerInstance,
  ctx: MatchContext
): number {
  let dist = getDefinition(wrestler, ctx).additionalStats.throwDistance;
  for (const mod of wrestler.modifiers) {
    if (mod.numericOverride?.stat === 'throw') {
      dist = mod.numericOverride.value;
    }
  }
  return dist;
}

function runDirtyCheck(
  state: GameState,
  wrestler: WrestlerInstance,
  actionKey: string,
  apCost: number,
  isInherentDirty: boolean,
  ctx: MatchContext
): boolean {
  let isDirty = isInherentDirty;
  if (apCost > 0) {
    const used = (wrestler.actionUsageThisActivation[actionKey] ?? 0) + 1;
    wrestler.actionUsageThisActivation[actionKey] = used;
    if (used >= 3) isDirty = true;
  }
  if (!isDirty) return true;

  wrestler.dirtyActionsThisActivation += 1;
  const count = wrestler.dirtyActionsThisActivation === 1 ? 1 : 2;
  for (let i = 0; i < count; i++) {
    if (rollCrowdDie(ctx.dice, ctx.rng) === 'Boo') {
      addCounter(wrestler, '-AP', 1);
      appendLog(
        state,
        `${getDefinition(wrestler, ctx).name} caught by ref (Boo) – -1 AP and activation ends!`
      );
      endWrestlerActivation(state, ctx);
      return false;
    }
  }
  return true;
}

/**
 * Bounce off the Ropes (1 AP) oder Rope Ability (S. 13-14).
 * Bewegt 5 Felder (8 mit ROCKET), führt bei Gegner-Kontakt eine Rope Attack aus
 * und triggert Passive wie "To Waaaar!".
 */
export function performBounceOffRopes(
  state: GameState,
  wrestlerId: string,
  direction: CardinalDirection | undefined,
  ctx: MatchContext,
  ropeAbility?: AbilityDefinition
): {
  stepsMoved: number;
  attackedTargetId: string | null;
  hit: boolean;
  activationEnded: boolean;
} {
  const wrestler = assertActive(state, wrestlerId);
  if (isKnockedDown(wrestler)) {
    throw new Error('Knocked Down wrestler must stand up first');
  }
  if (!wrestler.position || wrestler.onTurnbuckle) {
    throw new Error('Wrestler must be on the mat to bounce off ropes');
  }

  const apCost = ropeAbility?.apCost ?? 1;
  if (wrestler.remainingAp < apCost) {
    throw new Error(`Not enough AP (need ${apCost}, have ${wrestler.remainingAp})`);
  }

  const def = getDefinition(wrestler, ctx);
  const occ = getOccupiedSquaresFor(
    wrestler.position,
    null,
    def.additionalStats.weight,
    ctx.ring
  );
  const availableDirs = getAvailableBounceDirections(occ, ctx.ring);
  if (availableDirs.length === 0) {
    throw new Error('Wrestler is not in base contact with any rope');
  }

  const chosenDir =
    direction && availableDirs.includes(direction)
      ? direction
      : availableDirs[0];

  wrestler.remainingAp -= apCost;

  if (!runDirtyCheck(state, wrestler, 'rope', apCost, false, ctx)) {
    return {
      stepsMoved: 0,
      attackedTargetId: null,
      hit: false,
      activationEnded: true,
    };
  }

  const hasRocket =
    ropeAbility?.keywords?.some((k) => k.type === 'ROCKET') ?? false;
  const maxDist = hasRocket ? 8 : 5;

  const others = getInRingPlacements(state, ctx, wrestlerId);
  const trace = traceBounceLine(
    wrestler.position,
    def.additionalStats.weight,
    chosenDir,
    maxDist,
    others,
    ctx.ring
  );

  // Passive "To Waaaar!" checken: alle Wrestler in Base Contact entlang der Strecke
  const hasToWaaar =
    canUsePassiveAbilities(wrestler) &&
    def.abilities.some(
      (a) =>
        a.category === 'passive' &&
        a.effects?.some((e) => e.kind === 'damageAdjacentDuringRopeMove')
    );

  const passedThroughAdjacent = new Set<string>();
  if (hasToWaaar && trace.stepsMoved > 0) {
    const dirVec = {
      up: { x: 0, y: -1 },
      down: { x: 0, y: 1 },
      left: { x: -1, y: 0 },
      right: { x: 1, y: 0 },
    }[chosenDir];

    for (let step = 0; step <= trace.stepsMoved; step++) {
      const stepPos = {
        x: wrestler.position.x + dirVec.x * step,
        y: wrestler.position.y + dirVec.y * step,
      };
      const stepPlacement = {
        id: wrestlerId,
        position: stepPos,
        onTurnbuckle: null,
        weight: def.additionalStats.weight,
      };
      for (const other of Object.values(state.wrestlers)) {
        if (
          !other.inRing ||
          other.removedFromGame ||
          other.instanceId === wrestlerId
        )
          continue;
        if (
          arePlacementsInBaseContact(
            stepPlacement,
            toRingEntityPlacement(other, ctx),
            ctx.ring
          )
        ) {
          passedThroughAdjacent.add(other.instanceId);
        }
      }
    }
  }

  wrestler.position = { ...trace.finalPosition };
  cleanupBrokenBaseContactModifiers(state, wrestler, ctx);

  appendLog(
    state,
    `${def.name} bounces off the ropes (${chosenDir}, ${trace.stepsMoved} squares)${
      ropeAbility ? ` using ${ropeAbility.name}` : ''
    }.`
  );

  // Gegnerischer Blocker löst Rope Attack aus
  const enemyBlockerId =
    trace.interruptedByEntityIds.find((id) => {
      const w = state.wrestlers[id];
      return w && w.ownerPlayerId !== wrestler.ownerPlayerId;
    }) ?? null;

  // "To Waaaar!" Schaden (ausgenommen das eigentliche Angriffsziel)
  if (hasToWaaar) {
    for (const adjId of passedThroughAdjacent) {
      if (adjId === enemyBlockerId) continue;
      const adj = state.wrestlers[adjId];
      if (adj && adj.inRing && !adj.removedFromGame) {
        applyDamage(state, adj, 1, ctx);
        appendLog(
          state,
          `To Waaaar! deals 1 DMG to ${getDefinition(adj, ctx).name}.`
        );
      }
    }
  }

  if (!enemyBlockerId) {
    checkVictoryCondition(state);
    return {
      stepsMoved: trace.stepsMoved,
      attackedTargetId: null,
      hit: false,
      activationEnded: false,
    };
  }

  const target = state.wrestlers[enemyBlockerId];
  const targetDef = getDefinition(target, ctx);

  // Standard Rope Attack: ATT + 1C vs DEF; Rope Ability: eigene ATT-Dice ohne +1C (S. 14)
  const attPool: DicePool = ropeAbility?.attDice
    ? { ...ropeAbility.attDice }
    : (() => {
        const base = resolveStatDicePool(wrestler, 'att', ctx);
        return { ...base, copper: (base.copper ?? 0) + 1 };
      })();

  const defPool = resolveStatDicePool(target, 'def', ctx);
  const attRoll = rollDicePool(attPool, ctx.dice, ctx.rng, 'rope-att');
  const defRoll = rollDicePool(defPool, ctx.dice, ctx.rng, 'rope-def');
  const swing = evaluateBeatdownOrReversal(attRoll.total, defRoll.total);

  if (attRoll.total > defRoll.total) {
    const baseDmg = ropeAbility?.damage ?? 1;
    let dmg = resolveActionDamage(wrestler, 'rope', baseDmg);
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
      ropeAbility?.keywords,
      ctx
    );
    const swingInfo =
      swing.kind === 'beatdown' ? ` [${formatBeatdownSummary(swing)}]` : '';
    appendLog(
      state,
      `${def.name} hits ${targetDef.name} with Rope Attack (${attRoll.total} vs ${defRoll.total}) -> ${dmg} DMG!${swingInfo}`
    );
    checkVictoryCondition(state);
    return {
      stepsMoved: trace.stepsMoved,
      attackedTargetId: enemyBlockerId,
      hit: true,
      activationEnded: false,
    };
  }

  // Miss-Effekte (z. B. Pin Missile: 1 DMG an sich selbst)
  const selfDmgOnMiss = ropeAbility?.effects?.find(
    (e) => e.kind === 'selfDamageOnMiss'
  );
  if (selfDmgOnMiss && selfDmgOnMiss.kind === 'selfDamageOnMiss') {
    applyDamage(state, wrestler, selfDmgOnMiss.damage, ctx);
    appendLog(
      state,
      `${def.name} misses ${ropeAbility!.name} and takes ${selfDmgOnMiss.damage} self-DMG!`
    );
  }

  let activationEnded = false;
  if (swing.kind === 'reversal') {
    if (swing.damageToAttacker) {
      applyDamage(state, wrestler, swing.damageToAttacker, ctx);
    }
    if (swing.redirectAttackToAttacker) {
      applyDamage(
        state,
        wrestler,
        (ropeAbility?.damage ?? 1) + (swing.bonusDamageOnRedirect ?? 0),
        ctx
      );
    }
    appendLog(
      state,
      `${def.name}'s Rope Attack vs ${targetDef.name} (${attRoll.total} vs ${defRoll.total}) -> ${formatReversalSummary(swing)}`
    );
    endWrestlerActivation(state, ctx);
    activationEnded = true;
  } else {
    appendLog(
      state,
      `${def.name}'s Rope Attack misses ${targetDef.name} (${attRoll.total} vs ${defRoll.total}).`
    );
  }

  checkVictoryCondition(state);
  return {
    stepsMoved: trace.stepsMoved,
    attackedTargetId: enemyBlockerId,
    hit: false,
    activationEnded,
  };
}

/**
 * Trip (2 AP, DIRTY, KNOCKDOWN) (Regelbuch S. 12).
 * Verteidiger wählt DEF oder DEX.
 */
export function performTrip(
  state: GameState,
  attackerId: string,
  defenderId: string,
  ctx: MatchContext,
  options: { defenderStatChoice?: 'def' | 'dex'; dodgeSquare?: Coordinate } = {}
): {
  success: boolean;
  pendingPromptCreated: boolean;
  activationEnded: boolean;
} {
  const apCost = 2;
  const attacker = assertActive(state, attackerId);
  if (isKnockedDown(attacker)) {
    throw new Error('Knocked Down wrestler must stand up first');
  }
  if (attacker.remainingAp < apCost) {
    throw new Error(`Not enough AP (need ${apCost})`);
  }

  const defender = state.wrestlers[defenderId];
  if (!defender || !defender.inRing || defender.removedFromGame) {
    throw new Error('Invalid target for Trip');
  }
  if (
    !arePlacementsInBaseContact(
      toRingEntityPlacement(attacker, ctx),
      toRingEntityPlacement(defender, ctx),
      ctx.ring
    )
  ) {
    throw new Error('Target must be in base contact for Trip');
  }

  attacker.remainingAp -= apCost;

  if (!runDirtyCheck(state, attacker, 'trip', apCost, true, ctx)) {
    return {
      success: false,
      pendingPromptCreated: false,
      activationEnded: true,
    };
  }

  if (!options.defenderStatChoice) {
    state.pendingPrompt = {
      type: 'DEFENDER_STAT_CHOICE',
      awaitingPlayerId: defender.ownerPlayerId,
      actionName: 'trip',
      attackerId,
      defenderId,
      options: ['def', 'dex'],
    };
    return {
      success: false,
      pendingPromptCreated: true,
      activationEnded: false,
    };
  }

  return resolveTripRoll(
    state,
    attacker,
    defender,
    options.defenderStatChoice,
    ctx,
    options.dodgeSquare
  );
}

export function resolveTripRoll(
  state: GameState,
  attacker: WrestlerInstance,
  defender: WrestlerInstance,
  statChoice: 'def' | 'dex',
  ctx: MatchContext,
  dodgeSquare?: Coordinate
): {
  success: boolean;
  pendingPromptCreated: boolean;
  activationEnded: boolean;
} {
  const attRoll = rollDicePool(
    resolveStatDicePool(attacker, 'att', ctx),
    ctx.dice,
    ctx.rng,
    'trip-att'
  );
  const defRoll = rollDicePool(
    resolveStatDicePool(defender, statChoice, ctx),
    ctx.dice,
    ctx.rng,
    'trip-def'
  );

  const attName = getDefinition(attacker, ctx).name;
  const defName = getDefinition(defender, ctx).name;

  if (attRoll.total > defRoll.total) {
    addCounter(defender, 'Knockdown', 1);
    appendLog(
      state,
      `${attName} Trips ${defName} (${attRoll.total} vs ${defRoll.total}) -> Knockdown!`
    );
    return {
      success: true,
      pendingPromptCreated: false,
      activationEnded: false,
    };
  }

  if (statChoice === 'def') {
    applyDamage(state, attacker, 1, ctx);
    appendLog(
      state,
      `${attName}'s Trip blocked (DEF ${defRoll.total} >= ${attRoll.total}) -> ${attName} takes 1 DMG!`
    );
  } else {
    // DEX-Ausweichen: Verteidiger bewegt sich 1 Feld
    const defWeight = getDefinition(defender, ctx).additionalStats.weight;
    const targetSq =
      dodgeSquare ??
      (defender.position
        ? findClosestUnoccupiedMatSquare(
            defender.position,
            defWeight,
            state,
            ctx,
            defender.instanceId
          )
        : null);
    if (targetSq) {
      defender.position = targetSq;
      cleanupBrokenBaseContactModifiers(state, defender, ctx);
    }
    appendLog(
      state,
      `${defName} dodges Trip (DEX ${defRoll.total} >= ${attRoll.total}).`
    );
  }

  checkVictoryCondition(state);
  return {
    success: false,
    pendingPromptCreated: false,
    activationEnded: false,
  };
}

/**
 * Lift (1 AP, DIRTY) (Regelbuch S. 17).
 */
export function performLift(
  state: GameState,
  attackerId: string,
  targetId: string,
  ctx: MatchContext,
  options: { defenderStatChoice?: 'grp' | 'dex'; dodgeSquare?: Coordinate } = {}
): {
  lifted: boolean;
  pendingPromptCreated: boolean;
  activationEnded: boolean;
} {
  const apCost = 1;
  const attacker = assertActive(state, attackerId);
  if (isKnockedDown(attacker)) {
    throw new Error('Knocked Down wrestler must stand up first');
  }
  if (attacker.carryingInstanceId) {
    throw new Error('Wrestler is already lifting someone');
  }
  if (attacker.remainingAp < apCost) {
    throw new Error('Not enough AP for Lift');
  }

  const target = state.wrestlers[targetId];
  if (!target || !target.inRing || target.removedFromGame) {
    throw new Error('Invalid target for Lift');
  }
  if (
    !arePlacementsInBaseContact(
      toRingEntityPlacement(attacker, ctx),
      toRingEntityPlacement(target, ctx),
      ctx.ring
    )
  ) {
    throw new Error('Target must be in base contact for Lift');
  }

  attacker.remainingAp -= apCost;
  const isFriendly = target.ownerPlayerId === attacker.ownerPlayerId;
  const targetIsKo = isKOd(target);

  // Dirty-Check entfällt bei Friendly & KO'd (S. 17: "All Dirty rolls automatically succeed when attempting to Lift a KO'd wrestler")
  if (!isFriendly && !targetIsKo) {
    if (!runDirtyCheck(state, attacker, 'lift', apCost, true, ctx)) {
      return {
        lifted: false,
        pendingPromptCreated: false,
        activationEnded: true,
      };
    }
  } else {
    attacker.actionUsageThisActivation['lift'] =
      (attacker.actionUsageThisActivation['lift'] ?? 0) + 1;
  }

  const attName = getDefinition(attacker, ctx).name;
  const targetDef = getDefinition(target, ctx);

  // Gegen Friendly oder KO'd: GRP >= WEIGHT reicht (S. 17)
  if (isFriendly || targetIsKo) {
    const grpRoll = rollDicePool(
      resolveStatDicePool(attacker, 'grp', ctx),
      ctx.dice,
      ctx.rng,
      'lift-grp'
    );
    if (grpRoll.total >= targetDef.additionalStats.weight) {
      target.liftedByInstanceId = attacker.instanceId;
      target.position = null;
      target.onTurnbuckle = null;
      attacker.carryingInstanceId = target.instanceId;
      cleanupBrokenBaseContactModifiers(state, target, ctx);
      appendLog(
        state,
        `${attName} Lifts ${targetDef.name} (${grpRoll.total} >= Weight ${targetDef.additionalStats.weight}).`
      );
      return {
        lifted: true,
        pendingPromptCreated: false,
        activationEnded: false,
      };
    }
    appendLog(
      state,
      `${attName} fails to Lift ${targetDef.name} (${grpRoll.total} < Weight ${targetDef.additionalStats.weight}).`
    );
    return {
      lifted: false,
      pendingPromptCreated: false,
      activationEnded: false,
    };
  }

  // Gegen wachen Gegner: Verteidiger wählt GRP oder DEX
  if (!options.defenderStatChoice) {
    state.pendingPrompt = {
      type: 'DEFENDER_STAT_CHOICE',
      awaitingPlayerId: target.ownerPlayerId,
      actionName: 'lift',
      attackerId,
      defenderId: targetId,
      options: ['grp', 'dex'],
    };
    return {
      lifted: false,
      pendingPromptCreated: true,
      activationEnded: false,
    };
  }

  return resolveLiftRoll(
    state,
    attacker,
    target,
    options.defenderStatChoice,
    ctx,
    options.dodgeSquare
  );
}

export function resolveLiftRoll(
  state: GameState,
  attacker: WrestlerInstance,
  target: WrestlerInstance,
  statChoice: 'grp' | 'dex',
  ctx: MatchContext,
  dodgeSquare?: Coordinate
): {
  lifted: boolean;
  pendingPromptCreated: boolean;
  activationEnded: boolean;
} {
  const grpRoll = rollDicePool(
    resolveStatDicePool(attacker, 'grp', ctx),
    ctx.dice,
    ctx.rng,
    'lift-att'
  );
  const defRoll = rollDicePool(
    resolveStatDicePool(target, statChoice, ctx),
    ctx.dice,
    ctx.rng,
    'lift-def'
  );

  const attName = getDefinition(attacker, ctx).name;
  const targetName = getDefinition(target, ctx).name;

  if (grpRoll.total > defRoll.total) {
    target.liftedByInstanceId = attacker.instanceId;
    target.position = null;
    target.onTurnbuckle = null;
    attacker.carryingInstanceId = target.instanceId;
    cleanupBrokenBaseContactModifiers(state, target, ctx);
    appendLog(
      state,
      `${attName} Lifts ${targetName} (${grpRoll.total} vs ${defRoll.total})!`
    );
    return {
      lifted: true,
      pendingPromptCreated: false,
      activationEnded: false,
    };
  }

  if (statChoice === 'grp') {
    applyDamage(state, attacker, 1, ctx);
    appendLog(
      state,
      `${attName}'s Lift countered (${defRoll.total} >= ${grpRoll.total}) -> ${attName} takes 1 DMG!`
    );
  } else {
    const defWeight = getDefinition(target, ctx).additionalStats.weight;
    const sq =
      dodgeSquare ??
      (target.position
        ? findClosestUnoccupiedMatSquare(
            target.position,
            defWeight,
            state,
            ctx,
            target.instanceId
          )
        : null);
    if (sq) {
      target.position = sq;
      cleanupBrokenBaseContactModifiers(state, target, ctx);
    }
    appendLog(
      state,
      `${targetName} dodges Lift (DEX ${defRoll.total} >= ${grpRoll.total}).`
    );
  }

  checkVictoryCondition(state);
  return {
    lifted: false,
    pendingPromptCreated: false,
    activationEnded: false,
  };
}

/**
 * Throw (1 AP, oder 0 AP via Da Boss / THROW X) (Regelbuch S. 17-19).
 */
export function performThrow(
  state: GameState,
  throwerId: string,
  targetSquare: Coordinate,
  ctx: MatchContext,
  options: { apCostOverride?: number; maxDistanceOverride?: number } = {}
): {
  thrownOutOfRing: boolean;
  liveAmmunitionHitId: string | null;
} {
  const apCost = options.apCostOverride ?? 1;
  const thrower = assertActive(state, throwerId);
  if (isKnockedDown(thrower)) {
    throw new Error('Knocked Down wrestler must stand up first');
  }
  if (!thrower.carryingInstanceId) {
    throw new Error('Wrestler is not lifting anyone to Throw');
  }
  if (thrower.remainingAp < apCost) {
    throw new Error('Not enough AP for Throw');
  }
  if (!thrower.position) {
    throw new Error('Thrower must be on the mat');
  }

  const maxThrow =
    options.maxDistanceOverride ?? resolveThrowDistance(thrower, ctx);
  const throwerDef = getDefinition(thrower, ctx);
  const throwerSquares = getOccupiedSquaresFor(
    thrower.position,
    null,
    throwerDef.additionalStats.weight,
    ctx.ring
  );
  const minDist = Math.min(
    ...throwerSquares.map((sq) => getGridDistance(sq, targetSquare))
  );
  if (minDist > maxThrow) {
    throw new Error(
      `Throw target out of range (${minDist} > ${maxThrow})`
    );
  }
  if (!isInsideRingBounds(targetSquare, ctx.ring)) {
    throw new Error('Throw target square is outside ring');
  }

  thrower.remainingAp -= apCost;
  const thrown = state.wrestlers[thrower.carryingInstanceId];
  thrower.carryingInstanceId = null;
  thrown.liftedByInstanceId = null;

  const thrownDef = getDefinition(thrown, ctx);
  const tileType = getTileType(targetSquare, ctx.ring);

  // 1. Out of the Ring (auf Rope-Feld geworfen -> 3+ DEX Save)
  if (tileType === 'rope') {
    const dexRoll = rollDicePool(
      resolveStatDicePool(thrown, 'dex', ctx),
      ctx.dice,
      ctx.rng,
      'out-dex'
    );
    if (!isKOd(thrown) && dexRoll.total >= 3) {
      const savePos = findClosestUnoccupiedMatSquare(
        targetSquare,
        thrownDef.additionalStats.weight,
        state,
        ctx,
        thrown.instanceId
      );
      thrown.position = savePos ?? thrower.position;
      appendLog(
        state,
        `${thrownDef.name} passes 3+ DEX save (${dexRoll.total}) and stays in the ring!`
      );
      return { thrownOutOfRing: false, liveAmmunitionHitId: null };
    }

    thrown.inRing = false;
    thrown.removedFromGame = true;
    thrown.position = null;
    thrown.onTurnbuckle = null;
    appendLog(
      state,
      `${throwerDef.name} THROWS ${thrownDef.name} OUT OF THE RING! (DEX ${dexRoll.total})`
    );
    checkVictoryCondition(state);
    return { thrownOutOfRing: true, liveAmmunitionHitId: null };
  }

  // 2. Auf Turnbuckle geworfen -> 3+ DEX Save (mit +1 DEX laut S. 29)
  if (tileType === 'turnbuckle') {
    const tbCorner = getTurnbuckleAt(targetSquare, ctx.ring)!;
    const tbOccupied = Object.values(state.wrestlers).some(
      (w) => w.inRing && !w.removedFromGame && w.onTurnbuckle === tbCorner
    );
    if (!tbOccupied) {
      const dexPool = resolveStatDicePool(thrown, 'dex', ctx);
      const dexRoll = rollDicePool(
        { ...dexPool, modifier: (dexPool.modifier ?? 0) + 1 },
        ctx.dice,
        ctx.rng,
        'tb-throw-dex'
      );
      if (!isKOd(thrown) && dexRoll.total >= 3) {
        thrown.onTurnbuckle = tbCorner;
        thrown.position = null;
        appendLog(
          state,
          `${thrownDef.name} lands on the ${tbCorner} turnbuckle (DEX ${dexRoll.total})!`
        );
        return { thrownOutOfRing: false, liveAmmunitionHitId: null };
      }
      thrown.inRing = false;
      thrown.removedFromGame = true;
      thrown.position = null;
      appendLog(
        state,
        `${thrownDef.name} misses the turnbuckle and falls OUT OF THE RING!`
      );
      checkVictoryCondition(state);
      return { thrownOutOfRing: true, liveAmmunitionHitId: null };
    }
  }

  // 3. Live Ammunition: besetztes Zielfeld durch anderen Wrestler
  const occupant = Object.values(state.wrestlers).find((w) => {
    if (!w.inRing || w.removedFromGame || w.instanceId === thrown.instanceId)
      return false;
    const wDef = getDefinition(w, ctx);
    const occ = getOccupiedSquaresFor(
      w.position,
      w.onTurnbuckle,
      wDef.additionalStats.weight,
      ctx.ring
    );
    return occ.some((sq) => sq.x === targetSquare.x && sq.y === targetSquare.y);
  });

  if (occupant) {
    const occDef = getDefinition(occupant, ctx);
    const landPos = findClosestUnoccupiedMatSquare(
      targetSquare,
      thrownDef.additionalStats.weight,
      state,
      ctx,
      thrown.instanceId
    );
    thrown.position = landPos ?? thrower.position;

    // Geworfener nimmt immer 1 DMG bei Live Ammunition (S. 18)
    applyDamage(state, thrown, 1, ctx);

    const occDex = rollDicePool(
      resolveStatDicePool(occupant, 'dex', ctx),
      ctx.dice,
      ctx.rng,
      'live-ammo-dex'
    );
    if (!isKOd(occupant) && occDex.total >= 3) {
      appendLog(
        state,
        `Live Ammunition! ${occDef.name} dodges (DEX ${occDex.total}), ${thrownDef.name} takes 1 DMG.`
      );
      checkVictoryCondition(state);
      return { thrownOutOfRing: false, liveAmmunitionHitId: null };
    }

    const ammoDmg = thrownDef.additionalStats.weight;
    applyDamage(state, occupant, ammoDmg, ctx);
    appendLog(
      state,
      `Live Ammunition! ${thrownDef.name} crashes into ${occDef.name} -> ${occDef.name} takes ${ammoDmg} DMG!`
    );
    checkVictoryCondition(state);
    return { thrownOutOfRing: false, liveAmmunitionHitId: occupant.instanceId };
  }

  // 4. Normales Mat-Feld
  const finalPos = isPlacementOnMat(
    targetSquare,
    thrownDef.additionalStats.weight,
    ctx.ring
  )
    ? targetSquare
    : findClosestUnoccupiedMatSquare(
        targetSquare,
        thrownDef.additionalStats.weight,
        state,
        ctx,
        thrown.instanceId
      ) ?? thrower.position;

  const occupiedByOthers = buildOccupiedSquareSet(
    getInRingPlacements(state, ctx, thrown.instanceId),
    ctx.ring
  );
  const occFinal = getOccupiedSquaresFor(
    finalPos,
    null,
    thrownDef.additionalStats.weight,
    ctx.ring
  );
  if (occFinal.some((sq) => occupiedByOthers.has(coordKey(sq)))) {
    thrown.position =
      findClosestUnoccupiedMatSquare(
        finalPos,
        thrownDef.additionalStats.weight,
        state,
        ctx,
        thrown.instanceId
      ) ?? thrower.position;
  } else {
    thrown.position = { ...finalPos };
  }

  appendLog(
    state,
    `${throwerDef.name} throws ${thrownDef.name} to (${thrown.position.x},${thrown.position.y}).`
  );

  const landedOcc = getOccupiedSquaresFor(
    thrown.position,
    null,
    thrownDef.additionalStats.weight,
    ctx.ring
  );

  // Smashed against Turnbuckle (+2 DMG) oder Bounced from Ropes
  if (getTurnbucklesInBaseContact(landedOcc, ctx.ring).length > 0) {
    applyDamage(state, thrown, 2, ctx);
    appendLog(
      state,
      `${thrownDef.name} is Smashed Against the Turnbuckle (+2 DMG)!`
    );
  } else if (isInBaseContactWithRope(landedOcc, ctx.ring)) {
    triggerBouncedFromRopes(state, thrown, ctx);
  }

  checkVictoryCondition(state);
  return { thrownOutOfRing: false, liveAmmunitionHitId: null };
}
