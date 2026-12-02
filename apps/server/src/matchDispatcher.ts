import {
  beginWrestlerActivation,
  cancelWrestlerActivation,
  deployFromSidelines,
  deployWrestler,
  endWrestlerActivation,
  finishDeployment,
  moveWrestler,
  nominateInitiativeWrestler,
  performBounceOffRopes,
  performBrawl,
  performClimbTurnbuckle,
  performCrowdPleaser,
  performDismountTurnbuckle,
  performGrapple,
  performLift,
  performPin,
  performSetupRoll,
  performThrow,
  performTrip,
  performTurnbuckleAttack,
  performWrestlerAbility,
  resolvePendingPrompt,
  standUpFromKnockdown,
  type Coordinate,
  type GameState,
  type MatchCommand,
  type MatchContext,
} from '@rumbleslam/engine';

export type { MatchCommand };

function autoActivateMandatoryWrestler(
  state: GameState,
  ctx: MatchContext
): void {
  if (
    state.phase !== 'ACTIVATION' ||
    state.activeWrestlerId !== null ||
    !state.activePlayerId
  ) {
    return;
  }
  const p = state.players.find((pl) => pl.id === state.activePlayerId);
  if (!p || !p.nominatedFirstWrestlerId) return;
  const hasActivatedBefore = Object.values(state.wrestlers).some(
    (w) => w.ownerPlayerId === p.id && w.activatedThisRound
  );
  if (hasActivatedBefore) return;
  const nom = state.wrestlers[p.nominatedFirstWrestlerId];
  if (nom && nom.inRing && !nom.removedFromGame && !nom.activatedThisRound) {
    beginWrestlerActivation(state, p.id, nom.instanceId, ctx);
  }
}

/**
 * Führt einen Spieler-Befehl autoritativ auf dem Server-GameState aus.
 */
export function dispatchMatchCommand(
  state: GameState,
  playerId: string,
  command: MatchCommand,
  ctx: MatchContext
): void {
  if (state.pendingPrompt) {
    if (command.type !== 'resolvePrompt') {
      throw new Error('Must resolve pending prompt first');
    }
    resolvePendingPrompt(
      state,
      playerId,
      {
        statChoice: command.statChoice,
        dodgeSquare: command.dodgeSquare,
      },
      ctx
    );
    autoActivateMandatoryWrestler(state, ctx);
    return;
  }

  if (state.phase === 'SETUP_ROLL') {
    if (command.type !== 'setupRoll') {
      throw new Error('Expected setupRoll command');
    }
    performSetupRoll(state, command.corner, ctx);
    return;
  }

  if (state.activePlayerId && state.activePlayerId !== playerId) {
    throw new Error('Not your turn');
  }

  switch (command.type) {
    case 'deployWrestler':
      deployWrestler(state, playerId, command.wrestlerId, command.position, ctx);
      break;
    case 'finishDeployment':
      finishDeployment(state, playerId);
      break;
    case 'nominateInitiative':
      nominateInitiativeWrestler(state, playerId, command.wrestlerId, ctx);
      break;
    case 'beginActivation':
      beginWrestlerActivation(state, playerId, command.wrestlerId, ctx);
      break;
    case 'cancelActivation':
      cancelWrestlerActivation(state);
      break;
    case 'endActivation':
      endWrestlerActivation(state, ctx);
      break;
    case 'move':
      moveWrestler(state, command.wrestlerId, command.targetPos, ctx);
      break;
    case 'standUp':
      standUpFromKnockdown(state, command.wrestlerId, ctx);
      break;
    case 'brawl':
      performBrawl(state, command.attackerId, command.defenderId, ctx);
      break;
    case 'grapple':
      performGrapple(state, command.attackerId, command.defenderId, ctx);
      break;
    case 'pin':
      performPin(state, command.attackerId, command.defenderId, ctx);
      break;
    case 'trip':
      performTrip(state, command.attackerId, command.defenderId, ctx);
      break;
    case 'lift':
      performLift(state, command.attackerId, command.targetId, ctx);
      break;
    case 'throw':
      performThrow(state, command.throwerId, command.targetSquare, ctx);
      break;
    case 'bounce':
      performBounceOffRopes(state, command.wrestlerId, command.direction, ctx);
      break;
    case 'climbTurnbuckle':
      performClimbTurnbuckle(state, command.wrestlerId, command.corner, ctx);
      break;
    case 'dismountTurnbuckle':
      performDismountTurnbuckle(
        state,
        command.wrestlerId,
        command.targetPos,
        ctx
      );
      break;
    case 'turnbuckleAttack':
      performTurnbuckleAttack(
        state,
        command.attackerId,
        command.defenderId,
        command.landingSquare,
        ctx
      );
      break;
    case 'crowdPleaser':
      performCrowdPleaser(state, command.wrestlerId, ctx, {
        targetFriendlyId: command.targetFriendlyId,
      });
      break;
    case 'ability':
      performWrestlerAbility(
        state,
        command.wrestlerId,
        command.abilityId,
        ctx,
        command.options
      );
      break;
    case 'deployFromSidelines':
      deployFromSidelines(
        state,
        playerId,
        command.wrestlerId,
        command.position,
        ctx
      );
      break;
    default:
      throw new Error(`Unsupported command type`);
  }

  autoActivateMandatoryWrestler(state, ctx);
}
