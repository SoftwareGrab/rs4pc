import type {
  Coordinate,
  CornerId,
  GameState,
  PlayerState,
  WrestlerDefinition,
  WrestlerInstance,
} from '../types/index.js';
import {
  buildOccupiedSquareSet,
  canDeployAt,
} from '../ring/index.js';
import {
  rollCombatDie,
  rollCrowdDie,
  rollDicePool,
} from '../dice/index.js';
import {
  appendLog,
  applyDamage,
  canUsePassiveAbilities,
  getDefinition,
  getInRingPlacements,
  healStamina,
  isKOd,
  removeCounter,
  resolveMaxAp,
  resolveMaxMp,
  resolveStatDicePool,
  type MatchContext,
} from './statsResolver.js';

export interface CreateMatchPlayerInput {
  id: string;
  name: string;
  isAi: boolean;
  wrestlerDefinitionIds: string[];
  endorsementsCount?: number;
  sponsorshipIds?: string[];
}

export interface CreateMatchOptions {
  matchId: string;
  players: [CreateMatchPlayerInput, CreateMatchPlayerInput];
  maxRounds?: number;
}

const OPPOSITE_CORNER: Record<CornerId, CornerId> = {
  'top-left': 'bottom-right',
  'bottom-right': 'top-left',
  'top-right': 'bottom-left',
  'bottom-left': 'top-right',
};

export function createMatch(
  options: CreateMatchOptions,
  definitions: Record<string, WrestlerDefinition>
): GameState {
  const wrestlers: Record<string, WrestlerInstance> = {};
  const players: PlayerState[] = [];

  for (const pInput of options.players) {
    players.push({
      id: pInput.id,
      name: pInput.name,
      isAi: pInput.isAi,
      corner: null,
      endorsementsRemaining: Math.min(8, pInput.endorsementsCount ?? 0),
      sponsorshipIds: pInput.sponsorshipIds ?? [],
      usedSponsorshipIds: [],
      nominatedFirstWrestlerId: null,
      initiativeRollTotal: null,
    });

    pInput.wrestlerDefinitionIds.forEach((defId, idx) => {
      const def = definitions[defId];
      if (!def) {
        throw new Error(`Unknown wrestler definition: ${defId}`);
      }
      const instanceId = `${pInput.id}-${defId}-${idx + 1}`;
      wrestlers[instanceId] = {
        instanceId,
        definitionId: defId,
        ownerPlayerId: pInput.id,
        position: null,
        onTurnbuckle: null,
        inRing: false,
        onSidelines: true,
        removedFromGame: false,
        currentStamina: def.stats.stamina,
        remainingAp: def.stats.ap,
        remainingMp: def.stats.mp,
        counters: {},
        liftedByInstanceId: null,
        carryingInstanceId: null,
        activatedThisRound: false,
        actionUsageThisActivation: {},
        dirtyActionsThisActivation: 0,
        crowdPleaserAttemptedThisRound: false,
        modifiers: [],
      };
    });
  }

  const state: GameState = {
    matchId: options.matchId,
    round: 1,
    maxRounds: options.maxRounds ?? 5,
    phase: 'SETUP_ROLL',
    initiativeCardHolderId: null,
    activePlayerId: null,
    activeWrestlerId: null,
    hasActedThisActivation: false,
    players,
    wrestlers,
    bonusDicePools: [],
    pendingPrompt: null,
    winnerPlayerId: null,
    winReason: null,
    combatLog: [],
  };

  appendLog(state, 'Match created. Roll 1G to determine who deploys first.');
  return state;
}

/**
 * Jeder Spieler würfelt 1G; der niedrigere Wurf (Gleichstand wird neu gewürfelt)
 * wählt die erste Ecke und erhält die Initiative Card (Regelbuch S. 8-9).
 */
export function performSetupRoll(
  state: GameState,
  firstDeployerCorner: CornerId,
  ctx: MatchContext
): { rolls: Record<string, number>; firstDeployerId: string } {
  if (state.phase !== 'SETUP_ROLL') {
    throw new Error(`Cannot perform setup roll in phase ${state.phase}`);
  }

  let p0Roll = 0;
  let p1Roll = 0;
  do {
    p0Roll = rollCombatDie('gold', ctx.dice, ctx.rng);
    p1Roll = rollCombatDie('gold', ctx.dice, ctx.rng);
  } while (p0Roll === p1Roll);

  const firstIdx = p0Roll < p1Roll ? 0 : 1;
  const secondIdx = firstIdx === 0 ? 1 : 0;

  state.players[firstIdx].corner = firstDeployerCorner;
  state.players[secondIdx].corner = OPPOSITE_CORNER[firstDeployerCorner];

  const firstDeployerId = state.players[firstIdx].id;
  state.initiativeCardHolderId = firstDeployerId;
  state.activePlayerId = firstDeployerId;
  state.phase = 'DEPLOYMENT';

  appendLog(
    state,
    `Setup roll: ${state.players[0].name}=${p0Roll}, ${state.players[1].name}=${p1Roll}. ${state.players[firstIdx].name} deploys first in ${firstDeployerCorner}.`
  );

  return {
    rolls: {
      [state.players[0].id]: p0Roll,
      [state.players[1].id]: p1Roll,
    },
    firstDeployerId,
  };
}

export function deployWrestler(
  state: GameState,
  playerId: string,
  wrestlerInstanceId: string,
  position: Coordinate,
  ctx: MatchContext
): void {
  if (state.phase !== 'DEPLOYMENT') {
    throw new Error(`Cannot deploy in phase ${state.phase}`);
  }
  const player = state.players.find((p) => p.id === playerId);
  if (!player || !player.corner) {
    throw new Error(`Player ${playerId} has no assigned corner`);
  }
  const wrestler = state.wrestlers[wrestlerInstanceId];
  if (!wrestler || wrestler.ownerPlayerId !== playerId) {
    throw new Error(`Invalid wrestler ${wrestlerInstanceId} for ${playerId}`);
  }
  if (wrestler.inRing) {
    throw new Error(`Wrestler ${wrestlerInstanceId} is already in ring`);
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
    throw new Error(
      `Cannot deploy ${def.name} at (${position.x},${position.y}) in ${player.corner}`
    );
  }

  wrestler.position = { ...position };
  wrestler.inRing = true;
  wrestler.onSidelines = false;

  appendLog(
    state,
    `${player.name} deploys ${def.name} at (${position.x},${position.y}).`
  );
}

/**
 * Beendet die Aufstellung für den aktuellen Spieler.
 * Wenn beide Spieler fertig sind, beginnt Runde 1 mit INITIATIVE_NOMINATION.
 */
export function finishDeployment(state: GameState, playerId: string): void {
  if (state.phase !== 'DEPLOYMENT') {
    throw new Error(`Cannot finish deployment in phase ${state.phase}`);
  }
  if (state.activePlayerId !== playerId) {
    throw new Error(`Not ${playerId}'s turn to deploy`);
  }

  const firstDeployerId = state.initiativeCardHolderId;
  if (playerId === firstDeployerId) {
    const other = state.players.find((p) => p.id !== playerId)!;
    state.activePlayerId = other.id;
    return;
  }

  // Beide Spieler sind fertig -> Initiative-Phase starten
  state.phase = 'INITIATIVE_NOMINATION';
  state.activePlayerId = state.initiativeCardHolderId;
  appendLog(state, `Round ${state.round}: Nominate first wrestler for Initiative.`);
}

export function nominateInitiativeWrestler(
  state: GameState,
  playerId: string,
  wrestlerInstanceId: string,
  ctx: MatchContext
): { resolved: boolean; winnerPlayerId?: string } {
  if (state.phase !== 'INITIATIVE_NOMINATION') {
    throw new Error(`Cannot nominate in phase ${state.phase}`);
  }
  const player = state.players.find((p) => p.id === playerId);
  if (!player) throw new Error(`Unknown player: ${playerId}`);

  const wrestler = state.wrestlers[wrestlerInstanceId];
  if (
    !wrestler ||
    wrestler.ownerPlayerId !== playerId ||
    !wrestler.inRing ||
    wrestler.removedFromGame
  ) {
    throw new Error(`Invalid wrestler ${wrestlerInstanceId} for nomination`);
  }

  player.nominatedFirstWrestlerId = wrestlerInstanceId;

  const other = state.players.find((p) => p.id !== playerId)!;
  if (!other.nominatedFirstWrestlerId) {
    state.activePlayerId = other.id;
    return { resolved: false };
  }

  // Beide haben nominiert -> DEX-Wurf auswerten (S. 9)
  for (const p of state.players) {
    const nomWrestler = state.wrestlers[p.nominatedFirstWrestlerId!];
    const dexPool = resolveStatDicePool(nomWrestler, 'dex', ctx, {
      forInitiative: true,
    });
    const roll = rollDicePool(dexPool, ctx.dice, ctx.rng, `init-${p.id}`);
    p.initiativeRollTotal = roll.total;
    appendLog(
      state,
      `${p.name} rolls Initiative (${getDefinition(nomWrestler, ctx).name} DEX): ${roll.total}`
    );
  }

  const [p0, p1] = state.players;
  let winner: PlayerState;
  if (p0.initiativeRollTotal! > p1.initiativeRollTotal!) {
    winner = p0;
  } else if (p1.initiativeRollTotal! > p0.initiativeRollTotal!) {
    winner = p1;
  } else {
    // Gleichstand gewinnt der Inhaber der Initiative Card (S. 9)
    winner = state.players.find((p) => p.id === state.initiativeCardHolderId)!;
  }

  state.phase = 'ACTIVATION';
  state.activePlayerId = winner.id;
  state.activeWrestlerId = null;
  state.hasActedThisActivation = false;

  appendLog(state, `${winner.name} wins Initiative for Round ${state.round}!`);
  return { resolved: true, winnerPlayerId: winner.id };
}

/**
 * Startet die Aktivierung eines Wrestlers inkl. Regeneration, Bleeding, KO'd-Recovery und AP/MP-Countern.
 */
export function beginWrestlerActivation(
  state: GameState,
  playerId: string,
  wrestlerInstanceId: string,
  ctx: MatchContext
): { activationEndedImmediately: boolean } {
  if (state.phase !== 'ACTIVATION') {
    throw new Error(`Cannot activate in phase ${state.phase}`);
  }
  if (state.activePlayerId !== playerId) {
    throw new Error(`Not ${playerId}'s turn`);
  }
  if (state.activeWrestlerId !== null) {
    throw new Error(`Another wrestler (${state.activeWrestlerId}) is already active`);
  }

  const player = state.players.find((p) => p.id === playerId)!;
  const wrestler = state.wrestlers[wrestlerInstanceId];
  if (
    !wrestler ||
    wrestler.ownerPlayerId !== playerId ||
    !wrestler.inRing ||
    wrestler.removedFromGame ||
    wrestler.activatedThisRound
  ) {
    throw new Error(`Wrestler ${wrestlerInstanceId} cannot be activated`);
  }

  // Erste Aktivierung eines Spielers in der Runde muss der nominierte Wrestler sein (falls noch aktivierbar, S. 9)
  const playerHasActivatedBefore = Object.values(state.wrestlers).some(
    (w) => w.ownerPlayerId === playerId && w.activatedThisRound
  );
  if (
    !playerHasActivatedBefore &&
    player.nominatedFirstWrestlerId &&
    player.nominatedFirstWrestlerId !== wrestlerInstanceId
  ) {
    const nominated = state.wrestlers[player.nominatedFirstWrestlerId];
    if (nominated && nominated.inRing && !nominated.removedFromGame) {
      const nomName = getDefinition(nominated, ctx).name;
      throw new Error(
        `Must activate nominated wrestler "${nomName}" first this round`
      );
    }
  }

  const def = getDefinition(wrestler, ctx);
  state.activeWrestlerId = wrestlerInstanceId;
  state.hasActedThisActivation = false;
  wrestler.actionUsageThisActivation = {};
  wrestler.dirtyActionsThisActivation = 0;

  // AP & MP auffüllen + Counter anwenden (S. 9 & 21)
  let startAp = resolveMaxAp(wrestler, ctx);
  let startMp = resolveMaxMp(wrestler, ctx);

  if (wrestler.counters['+AP']) {
    startAp += wrestler.counters['+AP'];
    removeCounter(wrestler, '+AP');
    state.hasActedThisActivation = true;
  }
  if (wrestler.counters['-AP']) {
    startAp = Math.max(0, startAp - wrestler.counters['-AP']);
    removeCounter(wrestler, '-AP');
    state.hasActedThisActivation = true;
  }
  if (wrestler.counters['+MP']) {
    startMp += wrestler.counters['+MP'];
    removeCounter(wrestler, '+MP');
    state.hasActedThisActivation = true;
  }
  if (wrestler.counters['-MP']) {
    startMp = Math.max(0, startMp - wrestler.counters['-MP']);
    removeCounter(wrestler, '-MP');
    state.hasActedThisActivation = true;
  }

  wrestler.remainingAp = startAp;
  wrestler.remainingMp = startMp;

  // Passive Regeneration (onStartOfActivation)
  if (canUsePassiveAbilities(wrestler)) {
    for (const ab of def.abilities) {
      if (ab.category !== 'passive' || !ab.effects) continue;
      for (const eff of ab.effects) {
        if (
          eff.kind === 'replenishStamina' &&
          eff.triggers.includes('onStartOfActivation')
        ) {
          healStamina(wrestler, eff.amount, ctx);
          state.hasActedThisActivation = true;
          appendLog(state, `${def.name} regenerates ${eff.amount} STA.`);
        }
      }
    }
  }

  // Bleeding-Check (S. 21)
  if ((wrestler.counters.Bleeding ?? 0) > 0) {
    state.hasActedThisActivation = true;
    const bleedRoll = rollCrowdDie(ctx.dice, ctx.rng);
    if (bleedRoll === 'Cheer') {
      removeCounter(wrestler, 'Bleeding');
      appendLog(state, `${def.name} stops bleeding (Cheer).`);
    } else {
      applyDamage(state, wrestler, 1, ctx);
      appendLog(state, `${def.name} bleeds for 1 DMG (${bleedRoll}).`);
    }
  }

  // KO'd Recovery-Check (S. 11)
  if (isKOd(wrestler)) {
    state.hasActedThisActivation = true;
    const koRoll = rollCrowdDie(ctx.dice, ctx.rng);
    if (koRoll === 'Cheer') {
      healStamina(wrestler, 1, ctx);
      appendLog(state, `${def.name} recovers 1 STA from KO'd (Cheer)!`);
    } else {
      appendLog(
        state,
        `${def.name} fails KO'd recovery (${koRoll}) – activation ends.`
      );
      endWrestlerActivation(state, ctx);
      return { activationEndedImmediately: true };
    }
  }

  appendLog(
    state,
    `${player.name} activates ${def.name} (${wrestler.remainingAp} AP, ${wrestler.remainingMp} MP).`
  );
  return { activationEndedImmediately: false };
}

/**
 * Nimmt eine Aktivierung zurück, solange noch keine Aktion/Bewegung/Wurf stattgefunden hat.
 */
export function cancelWrestlerActivation(state: GameState): void {
  if (state.phase !== 'ACTIVATION' || !state.activeWrestlerId) {
    throw new Error('No active wrestler to cancel');
  }
  if (state.hasActedThisActivation) {
    throw new Error(
      'Cannot switch wrestler after performing an action or roll'
    );
  }
  const active = state.wrestlers[state.activeWrestlerId];
  if (active) {
    active.remainingAp = 0;
    active.remainingMp = 0;
  }
  state.activeWrestlerId = null;
  state.hasActedThisActivation = false;
}

export function endWrestlerActivation(
  state: GameState,
  ctx: MatchContext
): void {
  if (state.phase !== 'ACTIVATION' || !state.activeWrestlerId) {
    return;
  }

  const active = state.wrestlers[state.activeWrestlerId];
  if (active) {
    active.activatedThisRound = true;
    active.remainingAp = 0;
    active.remainingMp = 0;

    // Abgelaufene Modifikatoren aufräumen
    active.modifiers = active.modifiers.filter(
      (m) =>
        m.duration !== 'untilEndOfActivation' &&
        !(
          m.duration === 'untilEndOfNextActivation' &&
          m.expiresAfterActivationOfWrestlerId === active.instanceId
        )
    );
    if (
      active.counters.CrowdPleaser &&
      !active.modifiers.some(
        (m) => m.sourceWrestlerId === active.instanceId
      )
    ) {
      removeCounter(active, 'CrowdPleaser');
    }
  }

  state.activeWrestlerId = null;
  state.hasActedThisActivation = false;

  if (checkVictoryCondition(state)) {
    return;
  }

  // Nächsten Spieler bestimmen (Alternating Activations, S. 9)
  const currentId = state.activePlayerId!;
  const other = state.players.find((p) => p.id !== currentId)!;

  const hasUnactivated = (pid: string) =>
    Object.values(state.wrestlers).some(
      (w) =>
        w.ownerPlayerId === pid &&
        w.inRing &&
        !w.removedFromGame &&
        !w.activatedThisRound
    );

  if (hasUnactivated(other.id)) {
    state.activePlayerId = other.id;
    return;
  }
  if (hasUnactivated(currentId)) {
    state.activePlayerId = currentId;
    return;
  }

  // Alle Wrestler im Ring wurden aktiviert -> Rundenende
  endRound(state, ctx);
}

export function endRound(state: GameState, ctx: MatchContext): void {
  // onEndOfRound Passive (z. B. Regeneration)
  for (const w of Object.values(state.wrestlers)) {
    if (!canUsePassiveAbilities(w)) continue;
    const def = getDefinition(w, ctx);
    for (const ab of def.abilities) {
      if (ab.category !== 'passive' || !ab.effects) continue;
      for (const eff of ab.effects) {
        if (
          eff.kind === 'replenishStamina' &&
          eff.triggers.includes('onEndOfRound')
        ) {
          healStamina(w, eff.amount, ctx);
        }
      }
    }
  }

  // Runden-Modifikatoren & Bonus-Pools zurücksetzen
  for (const w of Object.values(state.wrestlers)) {
    w.activatedThisRound = false;
    w.crowdPleaserAttemptedThisRound = false;
    w.modifiers = w.modifiers.filter((m) => m.duration !== 'untilEndOfRound');
    if (
      w.counters.CrowdPleaser &&
      !w.modifiers.some((m) => m.sourceWrestlerId === w.instanceId)
    ) {
      removeCounter(w, 'CrowdPleaser');
    }
  }
  state.bonusDicePools = state.bonusDicePools.filter(
    (p) => p.expiresAtEndOfRound > state.round
  );

  if (checkVictoryCondition(state)) {
    return;
  }

  if (state.round >= state.maxRounds) {
    resolveEndOfMatchByDosh(state, ctx);
    return;
  }

  state.round += 1;

  // Initiative Card weitergeben (S. 9)
  const currentHolderIdx = state.players.findIndex(
    (p) => p.id === state.initiativeCardHolderId
  );
  const nextHolder =
    state.players[(currentHolderIdx + 1) % state.players.length];
  state.initiativeCardHolderId = nextHolder.id;
  state.activePlayerId = nextHolder.id;

  for (const p of state.players) {
    p.nominatedFirstWrestlerId = null;
    p.initiativeRollTotal = null;
  }

  state.phase = 'INITIATIVE_NOMINATION';
  appendLog(
    state,
    `Round ${state.round} begins! ${nextHolder.name} holds the Initiative Card.`
  );
}

/**
 * Prüft, ob nur noch ein Team Wrestler im Ring hat (sofortiger Sieg, S. 7).
 */
export function checkVictoryCondition(state: GameState): boolean {
  const playersInRing = state.players.filter((p) =>
    Object.values(state.wrestlers).some(
      (w) => w.ownerPlayerId === p.id && w.inRing && !w.removedFromGame
    )
  );

  if (playersInRing.length === 1) {
    state.phase = 'GAME_OVER';
    state.winnerPlayerId = playersInRing[0].id;
    state.winReason = 'last_team_in_ring';
    appendLog(
      state,
      `${playersInRing[0].name} wins – only team left in the ring!`
    );
    return true;
  }

  if (playersInRing.length === 0) {
    state.phase = 'GAME_OVER';
    state.winnerPlayerId = null;
    state.winReason = 'draw';
    appendLog(state, 'Match ends in a draw – no wrestlers left in the ring.');
    return true;
  }

  return false;
}

/**
 * Tie-Breaker nach Runde 5: höchster Dosh-Wert im Ring (KO'd zählt halb, Sidelines 0; S. 7-8).
 */
export function resolveEndOfMatchByDosh(
  state: GameState,
  ctx: MatchContext
): void {
  const scores = state.players.map((p) => {
    const totalDosh = Object.values(state.wrestlers)
      .filter(
        (w) => w.ownerPlayerId === p.id && w.inRing && !w.removedFromGame
      )
      .reduce((sum, w) => {
        const dosh = getDefinition(w, ctx).doshCostK;
        return sum + (isKOd(w) ? dosh / 2 : dosh);
      }, 0);
    return { player: p, totalDosh };
  });

  state.phase = 'GAME_OVER';
  if (scores[0].totalDosh > scores[1].totalDosh) {
    state.winnerPlayerId = scores[0].player.id;
    state.winReason = 'highest_dosh';
  } else if (scores[1].totalDosh > scores[0].totalDosh) {
    state.winnerPlayerId = scores[1].player.id;
    state.winReason = 'highest_dosh';
  } else {
    state.winnerPlayerId = null;
    state.winReason = 'draw';
  }

  appendLog(
    state,
    `End of Round ${state.maxRounds}: ${scores[0].player.name}=${scores[0].totalDosh}K vs ${scores[1].player.name}=${scores[1].totalDosh}K.`
  );
}
