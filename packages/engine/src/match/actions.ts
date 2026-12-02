import type {
  Coordinate,
  CornerId,
  DicePool,
  GameState,
  WrestlerInstance,
} from '../types/index.js';
import {
  arePlacementsInBaseContact,
  buildOccupiedSquareSet,
  coordKey,
  getGridDistance,
  getOccupiedSquaresFor,
  getReachableMovePositions,
  getTurnbucklePosition,
  getTurnbucklesInBaseContact,
  isPlacementOnMat,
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
  isKOd,
  removeCounter,
  resolveActionDamage,
  resolveMaxMp,
  resolveStatDicePool,
  toRingEntityPlacement,
  type MatchContext,
} from './statsResolver.js';
import {
  checkVictoryCondition,
  endWrestlerActivation,
} from './matchLifecycle.js';

function assertActiveWrestler(
  state: GameState,
  wrestlerId: string
): WrestlerInstance {
  if (state.phase !== 'ACTIVATION') {
    throw new Error(`Action not allowed in phase ${state.phase}`);
  }
  if (state.activeWrestlerId !== wrestlerId) {
    throw new Error(`Wrestler ${wrestlerId} is not currently active`);
  }
  const w = state.wrestlers[wrestlerId];
  if (!w || !w.inRing || w.removedFromGame) {
    throw new Error(`Wrestler ${wrestlerId} is not in the ring`);
  }
  state.hasActedThisActivation = true;
  return w;
}

function assertCanPerformAction(
  wrestler: WrestlerInstance,
  apCost: number,
  options: { allowWhileKnockedDown?: boolean } = {}
): void {
  if (wrestler.remainingAp < apCost) {
    throw new Error(
      `Not enough AP (need ${apCost}, have ${wrestler.remainingAp})`
    );
  }
  if (!options.allowWhileKnockedDown && isKnockedDown(wrestler)) {
    throw new Error('Knocked Down wrestler must stand up (1 AP) before other actions');
  }
}

/**
 * Prüft Dirty / No Class (Regelbuch S. 10).
 * Gibt false zurück, wenn ein Boo gewürfelt wurde und die Aktivierung sofort endet.
 */
function checkDirtyAndNoClass(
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
    if (used >= 3) {
      isDirty = true;
    }
  }

  if (!isDirty) return true;

  wrestler.dirtyActionsThisActivation += 1;
  const diceCount = wrestler.dirtyActionsThisActivation === 1 ? 1 : 2;
  for (let i = 0; i < diceCount; i++) {
    const face = rollCrowdDie(ctx.dice, ctx.rng);
    if (face === 'Boo') {
      addCounter(wrestler, '-AP', 1);
      appendLog(
        state,
        `${getDefinition(wrestler, ctx).name} caught by the ref (Boo on Dirty check) – receives 1 (-AP) and activation ends!`
      );
      endWrestlerActivation(state, ctx);
      return false;
    }
  }
  return true;
}

/**
 * Bewegt den aktiven Wrestler per MP auf ein erreichbares Feld.
 */
export function moveWrestler(
  state: GameState,
  wrestlerId: string,
  targetPos: Coordinate,
  ctx: MatchContext
): { mpSpent: number } {
  const wrestler = assertActiveWrestler(state, wrestlerId);
  if (wrestler.onTurnbuckle || !wrestler.position) {
    throw new Error('Cannot spend MP while on turnbuckle');
  }

  const def = getDefinition(wrestler, ctx);
  const occupied = buildOccupiedSquareSet(
    getInRingPlacements(state, ctx, wrestlerId),
    ctx.ring
  );
  const reachable = getReachableMovePositions(
    wrestler.position,
    def.additionalStats.weight,
    wrestler.remainingMp,
    occupied,
    ctx.ring
  );

  const cost = reachable.get(coordKey(targetPos));
  if (cost === undefined) {
    throw new Error(
      `Target (${targetPos.x},${targetPos.y}) is not reachable within ${wrestler.remainingMp} MP`
    );
  }

  wrestler.position = { ...targetPos };
  wrestler.remainingMp -= cost;
  cleanupBrokenBaseContactModifiers(state, wrestler, ctx);

  appendLog(
    state,
    `${def.name} moves to (${targetPos.x},${targetPos.y}) (${cost} MP).`
  );
  return { mpSpent: cost };
}

/**
 * Entfernt einen Knockdown-Counter für 1 AP (Regelbuch S. 11).
 */
export function standUpFromKnockdown(
  state: GameState,
  wrestlerId: string,
  ctx: MatchContext
): void {
  const wrestler = assertActiveWrestler(state, wrestlerId);
  if (!isKnockedDown(wrestler)) {
    throw new Error('Wrestler is not Knocked Down');
  }
  assertCanPerformAction(wrestler, 1, { allowWhileKnockedDown: true });

  wrestler.remainingAp -= 1;
  removeCounter(wrestler, 'Knockdown');
  appendLog(state, `${getDefinition(wrestler, ctx).name} stands up (1 AP).`);
}

export interface CombatActionResult {
  hit: boolean;
  attackerTotal: number;
  defenderTotal: number;
  damageDealt: number;
  activationEnded: boolean;
}

/**
 * Brawl-Angriff (1 AP): ATT vs DEF, 1 DMG (oder modifiziert), Beatdown/Reversal (S. 12).
 */
export function performBrawl(
  state: GameState,
  attackerId: string,
  defenderId: string,
  ctx: MatchContext,
  options: { apCostOverride?: number } = {}
): CombatActionResult {
  const apCost = options.apCostOverride ?? 1;
  const attacker = assertActiveWrestler(state, attackerId);
  assertCanPerformAction(attacker, apCost);

  const defender = state.wrestlers[defenderId];
  if (!defender || !defender.inRing || defender.removedFromGame) {
    throw new Error(`Invalid target wrestler ${defenderId}`);
  }
  if (
    !arePlacementsInBaseContact(
      toRingEntityPlacement(attacker, ctx),
      toRingEntityPlacement(defender, ctx),
      ctx.ring
    )
  ) {
    throw new Error('Target is not in base contact for Brawl');
  }

  attacker.remainingAp -= apCost;

  if (!checkDirtyAndNoClass(state, attacker, 'brawl', apCost, false, ctx)) {
    return {
      hit: false,
      attackerTotal: 0,
      defenderTotal: 0,
      damageDealt: 0,
      activationEnded: true,
    };
  }

  const attPool = resolveStatDicePool(attacker, 'att', ctx);
  const defPool = resolveStatDicePool(defender, 'def', ctx, {
    isBrawlDefense: true,
  });

  const attRoll = rollDicePool(attPool, ctx.dice, ctx.rng, 'brawl-att');
  const defRoll = rollDicePool(defPool, ctx.dice, ctx.rng, 'brawl-def');
  const swing = evaluateBeatdownOrReversal(attRoll.total, defRoll.total);

  const attName = getDefinition(attacker, ctx).name;
  const defName = getDefinition(defender, ctx).name;

  if (attRoll.total > defRoll.total) {
    let dmg = resolveActionDamage(attacker, 'brawl', 1);
    if (swing.kind === 'beatdown') {
      dmg = swing.instantKo
        ? defender.currentStamina
        : dmg + swing.bonusDamage;
      if (swing.knockdown) addCounter(defender, 'Knockdown', 1);
    }
    applyDamage(state, defender, dmg, ctx);
    const swingInfo =
      swing.kind === 'beatdown' ? ` [${formatBeatdownSummary(swing)}]` : '';
    appendLog(
      state,
      `${attName} Brawls ${defName} (${attRoll.total} vs ${defRoll.total}) -> HIT for ${dmg} DMG!${swingInfo}`
    );
    checkVictoryCondition(state);
    return {
      hit: true,
      attackerTotal: attRoll.total,
      defenderTotal: defRoll.total,
      damageDealt: dmg,
      activationEnded: false,
    };
  }

  // Miss oder Reversal
  let activationEnded = false;
  if (swing.kind === 'reversal') {
    if (swing.damageToAttacker) {
      applyDamage(state, attacker, swing.damageToAttacker, ctx);
    }
    if (swing.redirectAttackToAttacker) {
      const redirectedDmg = 1 + (swing.bonusDamageOnRedirect ?? 0);
      applyDamage(state, attacker, redirectedDmg, ctx);
    }
    appendLog(
      state,
      `${attName} Brawls ${defName} (${attRoll.total} vs ${defRoll.total}) -> ${formatReversalSummary(swing)}`
    );
    endWrestlerActivation(state, ctx);
    activationEnded = true;
  } else {
    appendLog(
      state,
      `${attName} Brawls ${defName} (${attRoll.total} vs ${defRoll.total}) -> MISS.`
    );
  }

  return {
    hit: false,
    attackerTotal: attRoll.total,
    defenderTotal: defRoll.total,
    damageDealt: 0,
    activationEnded,
  };
}

/**
 * Grapple-Angriff (1 AP): GRP vs GRP, 1 DMG, Beatdown/Reversal (S. 12).
 */
export function performGrapple(
  state: GameState,
  attackerId: string,
  defenderId: string,
  ctx: MatchContext
): CombatActionResult {
  const apCost = 1;
  const attacker = assertActiveWrestler(state, attackerId);
  assertCanPerformAction(attacker, apCost);

  const defender = state.wrestlers[defenderId];
  if (!defender || !defender.inRing || defender.removedFromGame) {
    throw new Error(`Invalid target wrestler ${defenderId}`);
  }
  if (
    !arePlacementsInBaseContact(
      toRingEntityPlacement(attacker, ctx),
      toRingEntityPlacement(defender, ctx),
      ctx.ring
    )
  ) {
    throw new Error('Target is not in base contact for Grapple');
  }

  attacker.remainingAp -= apCost;

  if (!checkDirtyAndNoClass(state, attacker, 'grapple', apCost, false, ctx)) {
    return {
      hit: false,
      attackerTotal: 0,
      defenderTotal: 0,
      damageDealt: 0,
      activationEnded: true,
    };
  }

  const attPool = resolveStatDicePool(attacker, 'grp', ctx);
  const defPool = resolveStatDicePool(defender, 'grp', ctx);

  const attRoll = rollDicePool(attPool, ctx.dice, ctx.rng, 'grp-att');
  const defRoll = rollDicePool(defPool, ctx.dice, ctx.rng, 'grp-def');
  const swing = evaluateBeatdownOrReversal(attRoll.total, defRoll.total);

  const attName = getDefinition(attacker, ctx).name;
  const defName = getDefinition(defender, ctx).name;

  if (attRoll.total > defRoll.total) {
    let dmg = resolveActionDamage(attacker, 'grapple', 1);
    if (swing.kind === 'beatdown') {
      dmg = swing.instantKo
        ? defender.currentStamina
        : dmg + swing.bonusDamage;
      if (swing.knockdown) addCounter(defender, 'Knockdown', 1);
    }
    applyDamage(state, defender, dmg, ctx);
    const swingInfo =
      swing.kind === 'beatdown' ? ` [${formatBeatdownSummary(swing)}]` : '';
    appendLog(
      state,
      `${attName} Grapples ${defName} (${attRoll.total} vs ${defRoll.total}) -> HIT for ${dmg} DMG!${swingInfo}`
    );
    checkVictoryCondition(state);
    return {
      hit: true,
      attackerTotal: attRoll.total,
      defenderTotal: defRoll.total,
      damageDealt: dmg,
      activationEnded: false,
    };
  }

  let activationEnded = false;
  if (swing.kind === 'reversal') {
    if (swing.damageToAttacker) {
      applyDamage(state, attacker, swing.damageToAttacker, ctx);
    }
    if (swing.redirectAttackToAttacker) {
      applyDamage(
        state,
        attacker,
        1 + (swing.bonusDamageOnRedirect ?? 0),
        ctx
      );
    }
    appendLog(
      state,
      `${attName} Grapples ${defName} (${attRoll.total} vs ${defRoll.total}) -> ${formatReversalSummary(swing)}`
    );
    endWrestlerActivation(state, ctx);
    activationEnded = true;
  } else {
    appendLog(
      state,
      `${attName} Grapples ${defName} (${attRoll.total} vs ${defRoll.total}) -> MISS.`
    );
  }

  return {
    hit: false,
    attackerTotal: attRoll.total,
    defenderTotal: defRoll.total,
    damageDealt: 0,
    activationEnded,
  };
}

/**
 * Pin-Aktion (1 AP, CROWD): Ziel muss Knockdown-Counter haben (S. 13).
 * Keine Beatdowns/Reversals.
 */
export function performPin(
  state: GameState,
  attackerId: string,
  defenderId: string,
  ctx: MatchContext
): { pinnedOut: boolean; attackerTotal: number; defenderTotal: number } {
  const apCost = 1;
  const attacker = assertActiveWrestler(state, attackerId);
  assertCanPerformAction(attacker, apCost);

  const defender = state.wrestlers[defenderId];
  if (!defender || !defender.inRing || defender.removedFromGame) {
    throw new Error(`Invalid target wrestler ${defenderId}`);
  }
  if (!isKnockedDown(defender)) {
    throw new Error('Can only Pin a wrestler with a Knockdown counter');
  }
  if (
    !arePlacementsInBaseContact(
      toRingEntityPlacement(attacker, ctx),
      toRingEntityPlacement(defender, ctx),
      ctx.ring
    )
  ) {
    throw new Error('Target is not in base contact for Pin');
  }

  attacker.remainingAp -= apCost;

  if (!checkDirtyAndNoClass(state, attacker, 'pin', apCost, false, ctx)) {
    return { pinnedOut: false, attackerTotal: 0, defenderTotal: 0 };
  }

  const attDef = getDefinition(attacker, ctx);
  const defDef = getDefinition(defender, ctx);

  const attPool: DicePool = { copper: attDef.additionalStats.weight };
  let defCopper = 1;
  if (!isKOd(defender)) {
    defCopper = defDef.additionalStats.weight;
    const maxSta = defDef.stats.stamina;
    if (defender.currentStamina >= maxSta) {
      defCopper += 2;
    } else if (defender.currentStamina >= Math.ceil(maxSta / 2)) {
      defCopper += 1;
    }
  }
  const defPool: DicePool = { copper: defCopper };

  const attRoll = rollDicePool(attPool, ctx.dice, ctx.rng, 'pin-att');
  const defRoll = rollDicePool(defPool, ctx.dice, ctx.rng, 'pin-def');

  if (attRoll.total > defRoll.total) {
    defender.inRing = false;
    defender.removedFromGame = true;
    defender.position = null;
    defender.onTurnbuckle = null;
    appendLog(
      state,
      `${attDef.name} PINS ${defDef.name} (${attRoll.total} vs ${defRoll.total}) – YOU'RE OUTTA THERE!`
    );
    checkVictoryCondition(state);
    return {
      pinnedOut: true,
      attackerTotal: attRoll.total,
      defenderTotal: defRoll.total,
    };
  }

  appendLog(
    state,
    `${attDef.name} fails to Pin ${defDef.name} (${attRoll.total} vs ${defRoll.total}).`
  );
  return {
    pinnedOut: false,
    attackerTotal: attRoll.total,
    defenderTotal: defRoll.total,
  };
}

export function performClimbTurnbuckle(
  state: GameState,
  wrestlerId: string,
  corner: CornerId,
  ctx: MatchContext
): void {
  const wrestler = assertActiveWrestler(state, wrestlerId);
  assertCanPerformAction(wrestler, 1);
  if (wrestler.onTurnbuckle || !wrestler.position) {
    throw new Error('Wrestler is already on a turnbuckle');
  }

  const def = getDefinition(wrestler, ctx);
  const occ = getOccupiedSquaresFor(
    wrestler.position,
    null,
    def.additionalStats.weight,
    ctx.ring
  );
  const adjacentTurnbuckles = getTurnbucklesInBaseContact(occ, ctx.ring);
  if (!adjacentTurnbuckles.includes(corner)) {
    throw new Error(`Wrestler is not in base contact with ${corner} turnbuckle`);
  }

  const tbOccupied = Object.values(state.wrestlers).some(
    (w) => w.inRing && !w.removedFromGame && w.onTurnbuckle === corner
  );
  if (tbOccupied) {
    throw new Error(`Turnbuckle ${corner} is already occupied`);
  }

  wrestler.remainingAp -= 1;
  wrestler.position = null;
  wrestler.onTurnbuckle = corner;
  cleanupBrokenBaseContactModifiers(state, wrestler, ctx);

  appendLog(state, `${def.name} climbs the ${corner} turnbuckle.`);
}

export function performDismountTurnbuckle(
  state: GameState,
  wrestlerId: string,
  targetPos: Coordinate,
  ctx: MatchContext
): void {
  const wrestler = assertActiveWrestler(state, wrestlerId);
  assertCanPerformAction(wrestler, 1);
  if (!wrestler.onTurnbuckle) {
    throw new Error('Wrestler is not on a turnbuckle');
  }

  const def = getDefinition(wrestler, ctx);
  if (!isPlacementOnMat(targetPos, def.additionalStats.weight, ctx.ring)) {
    throw new Error('Dismount target is not on the mat');
  }

  const occupied = buildOccupiedSquareSet(
    getInRingPlacements(state, ctx, wrestlerId),
    ctx.ring
  );
  const targetSquares = getOccupiedSquaresFor(
    targetPos,
    null,
    def.additionalStats.weight,
    ctx.ring
  );
  if (targetSquares.some((sq) => occupied.has(coordKey(sq)))) {
    throw new Error('Dismount target square is occupied');
  }

  const tbPos = getTurnbucklePosition(wrestler.onTurnbuckle, ctx.ring);
  const inContactWithTb = targetSquares.some(
    (sq) => getGridDistance(sq, tbPos) === 1
  );
  if (!inContactWithTb) {
    throw new Error('Dismount target must be in base contact with turnbuckle');
  }

  wrestler.remainingAp -= 1;
  wrestler.onTurnbuckle = null;
  wrestler.position = { ...targetPos };

  appendLog(
    state,
    `${def.name} dismounts turnbuckle to (${targetPos.x},${targetPos.y}).`
  );
}

/**
 * Standard Turnbuckle-Angriff (2 AP, JUMP, CROWD): ATT+1G vs DEF, 2 DMG (S. 15).
 */
export function performTurnbuckleAttack(
  state: GameState,
  attackerId: string,
  defenderId: string,
  landingSquare: Coordinate,
  ctx: MatchContext
): CombatActionResult {
  const apCost = 2;
  const attacker = assertActiveWrestler(state, attackerId);
  assertCanPerformAction(attacker, apCost);
  if (!attacker.onTurnbuckle) {
    throw new Error('Wrestler must be on a turnbuckle for Turnbuckle Attack');
  }

  const defender = state.wrestlers[defenderId];
  if (!defender || !defender.inRing || defender.removedFromGame) {
    throw new Error(`Invalid target wrestler ${defenderId}`);
  }

  const attDef = getDefinition(attacker, ctx);
  const defDef = getDefinition(defender, ctx);
  const tbPos = getTurnbucklePosition(attacker.onTurnbuckle, ctx.ring);
  const defSquares = getOccupiedSquaresFor(
    defender.position,
    defender.onTurnbuckle,
    defDef.additionalStats.weight,
    ctx.ring
  );

  const maxRange = resolveMaxMp(attacker, ctx);
  const minDistance = Math.min(
    ...defSquares.map((sq) => getGridDistance(tbPos, sq))
  );
  if (minDistance > maxRange) {
    throw new Error(
      `Target out of Turnbuckle range (${minDistance} > ${maxRange})`
    );
  }

  if (
    !isPlacementOnMat(landingSquare, attDef.additionalStats.weight, ctx.ring)
  ) {
    throw new Error('Landing square must be on the mat');
  }
  const occupied = buildOccupiedSquareSet(
    getInRingPlacements(state, ctx, attackerId),
    ctx.ring
  );
  const landingSquares = getOccupiedSquaresFor(
    landingSquare,
    null,
    attDef.additionalStats.weight,
    ctx.ring
  );
  if (landingSquares.some((sq) => occupied.has(coordKey(sq)))) {
    throw new Error('Landing square is occupied');
  }
  if (
    !arePlacementsInBaseContact(
      {
        id: attackerId,
        position: landingSquare,
        onTurnbuckle: null,
        weight: attDef.additionalStats.weight,
      },
      toRingEntityPlacement(defender, ctx),
      ctx.ring
    )
  ) {
    throw new Error('Landing square must be in base contact with target');
  }

  attacker.remainingAp -= apCost;

  if (
    !checkDirtyAndNoClass(state, attacker, 'turnbuckle', apCost, false, ctx)
  ) {
    return {
      hit: false,
      attackerTotal: 0,
      defenderTotal: 0,
      damageDealt: 0,
      activationEnded: true,
    };
  }

  attacker.onTurnbuckle = null;
  attacker.position = { ...landingSquare };
  cleanupBrokenBaseContactModifiers(state, attacker, ctx);

  const baseAtt = resolveStatDicePool(attacker, 'att', ctx);
  const attPool: DicePool = {
    ...baseAtt,
    gold: (baseAtt.gold ?? 0) + 1,
  };
  const defPool = resolveStatDicePool(defender, 'def', ctx);

  const attRoll = rollDicePool(attPool, ctx.dice, ctx.rng, 'tb-att');
  const defRoll = rollDicePool(defPool, ctx.dice, ctx.rng, 'tb-def');
  const swing = evaluateBeatdownOrReversal(attRoll.total, defRoll.total);

  if (attRoll.total > defRoll.total) {
    let dmg = resolveActionDamage(attacker, 'turnbuckle', 2);
    if (swing.kind === 'beatdown') {
      dmg = swing.instantKo
        ? defender.currentStamina
        : dmg + swing.bonusDamage;
      if (swing.knockdown) addCounter(defender, 'Knockdown', 1);
    }
    applyDamage(state, defender, dmg, ctx);
    const swingInfo =
      swing.kind === 'beatdown' ? ` [${formatBeatdownSummary(swing)}]` : '';
    appendLog(
      state,
      `${attDef.name} lands Turnbuckle Attack on ${defDef.name} (${attRoll.total} vs ${defRoll.total}) -> ${dmg} DMG!${swingInfo}`
    );
    checkVictoryCondition(state);
    return {
      hit: true,
      attackerTotal: attRoll.total,
      defenderTotal: defRoll.total,
      damageDealt: dmg,
      activationEnded: false,
    };
  }

  let activationEnded = false;
  if (swing.kind === 'reversal') {
    if (swing.damageToAttacker) {
      applyDamage(state, attacker, swing.damageToAttacker, ctx);
    }
    if (swing.redirectAttackToAttacker) {
      applyDamage(
        state,
        attacker,
        2 + (swing.bonusDamageOnRedirect ?? 0),
        ctx
      );
    }
    appendLog(
      state,
      `${attDef.name} Turnbuckle Attack (${attRoll.total} vs ${defRoll.total}) -> ${formatReversalSummary(swing)}`
    );
    endWrestlerActivation(state, ctx);
    activationEnded = true;
  } else {
    appendLog(
      state,
      `${attDef.name} misses Turnbuckle Attack on ${defDef.name} (${attRoll.total} vs ${defRoll.total}).`
    );
  }

  return {
    hit: false,
    attackerTotal: attRoll.total,
    defenderTotal: defRoll.total,
    damageDealt: 0,
    activationEnded,
  };
}
