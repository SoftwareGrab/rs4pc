import type { Coordinate, CornerId } from './ring.js';
import type { CardinalDirection } from '../ring/index.js';
import type { PerformAbilityOptions } from '../match/abilitiesRunner.js';

export type MatchCommand =
  | { type: 'setupRoll'; corner: CornerId }
  | { type: 'deployWrestler'; wrestlerId: string; position: Coordinate }
  | { type: 'finishDeployment' }
  | { type: 'nominateInitiative'; wrestlerId: string }
  | { type: 'beginActivation'; wrestlerId: string }
  | { type: 'cancelActivation' }
  | { type: 'endActivation' }
  | { type: 'move'; wrestlerId: string; targetPos: Coordinate }
  | { type: 'standUp'; wrestlerId: string }
  | { type: 'brawl'; attackerId: string; defenderId: string }
  | { type: 'grapple'; attackerId: string; defenderId: string }
  | { type: 'pin'; attackerId: string; defenderId: string }
  | { type: 'trip'; attackerId: string; defenderId: string }
  | { type: 'lift'; attackerId: string; targetId: string }
  | { type: 'throw'; throwerId: string; targetSquare: Coordinate }
  | { type: 'bounce'; wrestlerId: string; direction?: CardinalDirection }
  | { type: 'climbTurnbuckle'; wrestlerId: string; corner: CornerId }
  | { type: 'dismountTurnbuckle'; wrestlerId: string; targetPos: Coordinate }
  | {
      type: 'turnbuckleAttack';
      attackerId: string;
      defenderId: string;
      landingSquare: Coordinate;
    }
  | {
      type: 'crowdPleaser';
      wrestlerId: string;
      targetFriendlyId?: string;
    }
  | {
      type: 'ability';
      wrestlerId: string;
      abilityId: string;
      options: PerformAbilityOptions;
    }
  | {
      type: 'resolvePrompt';
      statChoice?: 'def' | 'grp' | 'dex';
      dodgeSquare?: Coordinate;
    }
  | { type: 'deployFromSidelines'; wrestlerId: string; position: Coordinate };
