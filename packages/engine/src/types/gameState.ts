import type { Coordinate, CornerId } from './ring.js';
import type { DicePool, RolledDie } from './dice.js';
import type { DurationScope } from './abilities.js';

export type CounterType =
  | '-AP'
  | '+AP'
  | '-MP'
  | '+MP'
  | 'Bleeding'
  | 'Knockdown'
  | 'CrowdPleaser';

export interface ActiveModifier {
  id: string;
  sourceWrestlerId: string;
  duration: DurationScope;
  /** Bis wann gültig (Runde/Aktivierung). */
  expiresAfterActivationOfWrestlerId?: string;
  expiresAtEndOfRound?: number;
  statOverride?: {
    stat: 'att' | 'def' | 'grp' | 'dex';
    dice: DicePool;
  };
  numericOverride?: {
    stat: 'throw' | 'mp' | 'ap';
    value: number;
  };
  numericDelta?: {
    stat: 'attBonus' | 'defBonus' | 'grpBonus' | 'dexBonus';
    delta: number;
  };
  actionDamageOverride?: {
    actionType: 'brawl' | 'grapple' | 'rope' | 'turnbuckle';
    damage: number;
  };
  actionDamageDelta?: {
    actionType: 'brawl' | 'grapple' | 'rope' | 'turnbuckle';
    delta: number;
  };
  defZeroAgainstBrawl?: boolean;
}

export interface BonusDicePoolState {
  id: string;
  ownerWrestlerId: string;
  dieType: 'copper' | 'silver' | 'gold';
  remainingCount: number;
  expiresAtEndOfRound: number;
}

/** Laufzeit-Zustand eines Wrestlers im Match. */
export interface WrestlerInstance {
  instanceId: string;
  definitionId: string;
  ownerPlayerId: string;
  /** Aktuelle Position der oberen linken Base-Ecke (bei Weight 3: 2x2). */
  position: Coordinate | null;
  onTurnbuckle: CornerId | null;
  inRing: boolean;
  onSidelines: boolean;
  removedFromGame: boolean;

  currentStamina: number;
  remainingAp: number;
  remainingMp: number;

  counters: Partial<Record<CounterType, number>>;
  liftedByInstanceId: string | null;
  carryingInstanceId: string | null;

  activatedThisRound: boolean;
  /** Verfolgt identische Aktionen pro Aktivierung für "No Class" (3+). */
  actionUsageThisActivation: Record<string, number>;
  dirtyActionsThisActivation: number;
  crowdPleaserAttemptedThisRound: boolean;

  activeChoiceAbilityId?: string;
  modifiers: ActiveModifier[];
}

export interface PlayerState {
  id: string;
  name: string;
  isAi: boolean;
  corner: CornerId | null;
  endorsementsRemaining: number;
  sponsorshipIds: string[];
  usedSponsorshipIds: string[];
  nominatedFirstWrestlerId: string | null;
  initiativeRollTotal: number | null;
}

export type GamePhase =
  | 'SETUP_ROLL'
  | 'DEPLOYMENT'
  | 'INITIATIVE_NOMINATION'
  | 'INITIATIVE_ROLL'
  | 'ACTIVATION'
  | 'ROUND_END'
  | 'GAME_OVER';

/**
 * Interaktive Unterbrechungen, bei denen die Engine auf eine Entscheidung
 * eines bestimmten Spielers (Mensch über WebSocket oder KI) wartet.
 */
export type PendingPrompt =
  | {
      type: 'DEFENDER_STAT_CHOICE';
      awaitingPlayerId: string;
      actionName: 'trip' | 'lift';
      attackerId: string;
      defenderId: string;
      options: ('def' | 'grp' | 'dex')[];
    }
  | {
      type: 'DEFENDER_DODGE_MOVE';
      awaitingPlayerId: string;
      defenderId: string;
      validSquares: Coordinate[];
    }
  | {
      type: 'DEFENDER_ROPE_PLACEMENT';
      awaitingPlayerId: string;
      wrestlerId: string;
      validSquares: Coordinate[];
    }
  | {
      type: 'REROLL_WINDOW';
      awaitingPlayerId: string;
      context: string;
      rolledDice: RolledDie[];
      canRerollCount: number;
    }
  | {
      type: 'CHOOSE_BOUNCE_DIRECTION';
      awaitingPlayerId: string;
      wrestlerId: string;
      directions: ('up' | 'down' | 'left' | 'right')[];
    }
  | {
      type: 'IMPACT_PUSH_CHOICE';
      awaitingPlayerId: string;
      movingWrestlerId: string;
      displacedWrestlerId: string;
      validSquares: Coordinate[];
    };

export interface CombatLogEntry {
  id: string;
  round: number;
  timestamp: number;
  message: string;
}

export interface GameState {
  matchId: string;
  round: number;
  maxRounds: number;
  phase: GamePhase;
  initiativeCardHolderId: string | null;
  activePlayerId: string | null;
  activeWrestlerId: string | null;
  /** true, sobald der aktive Wrestler bewegt/gehandelt/gewürfelt hat (danach kein Umentscheiden mehr). */
  hasActedThisActivation: boolean;
  players: PlayerState[];
  wrestlers: Record<string, WrestlerInstance>;
  bonusDicePools: BonusDicePoolState[];
  pendingPrompt: PendingPrompt | null;
  winnerPlayerId: string | null;
  winReason: 'last_team_in_ring' | 'highest_dosh' | 'draw' | null;
  combatLog: CombatLogEntry[];
}
