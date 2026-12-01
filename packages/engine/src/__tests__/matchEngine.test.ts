import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addCounter,
  beginWrestlerActivation,
  createMatch,
  createSeededRng,
  deployWrestler,
  endWrestlerActivation,
  finishDeployment,
  moveWrestler,
  nominateInitiativeWrestler,
  performBrawl,
  performClimbTurnbuckle,
  performPin,
  performSetupRoll,
  standUpFromKnockdown,
  type MatchContext,
} from '../index.js';
import type {
  DiceConfig,
  RingConfig,
  WrestlerDefinition,
} from '../types/index.js';

const RING: RingConfig = {
  width: 12,
  height: 12,
  deploymentRangeFromTurnbuckle: 5,
  turnbuckles: [
    { corner: 'top-left', position: { x: 1, y: 1 } },
    { corner: 'top-right', position: { x: 12, y: 1 } },
    { corner: 'bottom-left', position: { x: 1, y: 12 } },
    { corner: 'bottom-right', position: { x: 12, y: 12 } },
  ],
};

const DICE: DiceConfig = {
  copper: [0, 0, 0, 1, 2, 3],
  silver: [0, 0, 1, 2, 2, 3],
  gold: [0, 1, 2, 2, 3, 4],
  crowd: ['Blank', 'Cheer', 'Cheer', 'Cheer', 'Boo', 'Boo'],
};

const DEFINITIONS: Record<string, WrestlerDefinition> = {
  'goblin-brawler': {
    id: 'goblin-brawler',
    name: 'Goblin Brawler',
    rank: 'rookie',
    casino: 'Rolling Bones',
    doshCostK: 150,
    stats: {
      att: { gold: 2 },
      def: { copper: 1 },
      grp: { copper: 1 },
      dex: { copper: 3 },
      mp: 5,
      ap: 5,
      stamina: 4,
    },
    additionalStats: { weight: 1, throwDistance: 2 },
    abilities: [],
    crowdPleaser: {
      name: 'Fight or Fight',
      apCost: 1,
      isHeel: true,
      description: 'Test',
      effects: [],
    },
  },
  'halfling-brawler': {
    id: 'halfling-brawler',
    name: 'Halfling Brawler',
    rank: 'rookie',
    casino: "Kaiser's Palace",
    doshCostK: 150,
    stats: {
      att: { copper: 1, modifier: 1 },
      def: { silver: 1 },
      grp: { copper: 1 },
      dex: { silver: 2 },
      mp: 4,
      ap: 5,
      stamina: 5,
    },
    additionalStats: { weight: 1, throwDistance: 2 },
    abilities: [],
    crowdPleaser: {
      name: 'Dynamo',
      apCost: 1,
      isHeel: false,
      description: 'Test',
      effects: [],
    },
  },
};

function makeContext(seed = 7): MatchContext {
  return {
    ring: RING,
    dice: DICE,
    definitions: DEFINITIONS,
    rng: createSeededRng(seed),
  };
}

describe('Match-State-Machine', () => {
  it('durchläuft Setup, Deployment, Initiative, Bewegung, StandUp und Pin bis GAME_OVER', () => {
    const ctx = makeContext(10);
    const state = createMatch(
      {
        matchId: 'match-1',
        players: [
          {
            id: 'p1',
            name: 'Rolling Bones',
            isAi: false,
            wrestlerDefinitionIds: ['goblin-brawler'],
          },
          {
            id: 'p2',
            name: "Kaiser's Palace",
            isAi: true,
            wrestlerDefinitionIds: ['halfling-brawler'],
          },
        ],
      },
      DEFINITIONS
    );

    assert.equal(state.phase, 'SETUP_ROLL');

    const setup = performSetupRoll(state, 'top-left', ctx);
    assert.equal(state.phase, 'DEPLOYMENT');
    const firstId = setup.firstDeployerId;
    const secondId = firstId === 'p1' ? 'p2' : 'p1';

    const firstWrestler = Object.values(state.wrestlers).find(
      (w) => w.ownerPlayerId === firstId
    )!;
    const secondWrestler = Object.values(state.wrestlers).find(
      (w) => w.ownerPlayerId === secondId
    )!;

    // Erste Ecke = top-left (z.B. (2,2)), zweite Ecke = bottom-right (z.B. (11,11))
    deployWrestler(state, firstId, firstWrestler.instanceId, { x: 2, y: 2 }, ctx);
    finishDeployment(state, firstId);
    assert.equal(state.activePlayerId, secondId);

    deployWrestler(
      state,
      secondId,
      secondWrestler.instanceId,
      { x: 11, y: 11 },
      ctx
    );
    finishDeployment(state, secondId);
    assert.equal(state.phase, 'INITIATIVE_NOMINATION');

    // Beide nominieren ihren Wrestler
    const nom1 = nominateInitiativeWrestler(
      state,
      state.activePlayerId!,
      state.activePlayerId === firstId
        ? firstWrestler.instanceId
        : secondWrestler.instanceId,
      ctx
    );
    assert.equal(nom1.resolved, false);

    const nom2 = nominateInitiativeWrestler(
      state,
      state.activePlayerId!,
      state.activePlayerId === firstId
        ? firstWrestler.instanceId
        : secondWrestler.instanceId,
      ctx
    );
    assert.equal(nom2.resolved, true);
    assert.equal(state.phase, 'ACTIVATION');

    const activePlayer = state.activePlayerId!;
    const activeWrestler = Object.values(state.wrestlers).find(
      (w) => w.ownerPlayerId === activePlayer
    )!;
    const opponentWrestler = Object.values(state.wrestlers).find(
      (w) => w.ownerPlayerId !== activePlayer
    )!;

    // Knockdown-Regel prüfen: erst StandUp, vorher keine andere Aktion
    addCounter(activeWrestler, 'Knockdown', 1);
    const startRes = beginWrestlerActivation(
      state,
      activePlayer,
      activeWrestler.instanceId,
      ctx
    );
    assert.equal(startRes.activationEndedImmediately, false);

    // Turnbuckle besteigen geht erst nach StandUp
    assert.throws(
      () => performClimbTurnbuckle(state, activeWrestler.instanceId, 'top-left', ctx),
      /Knocked Down/
    );
    standUpFromKnockdown(state, activeWrestler.instanceId, ctx);
    assert.equal(activeWrestler.counters.Knockdown, undefined);

    // Bewegung testen
    const targetMove =
      activeWrestler.position!.x === 2 ? { x: 4, y: 4 } : { x: 9, y: 9 };
    const moveRes = moveWrestler(
      state,
      activeWrestler.instanceId,
      targetMove,
      ctx
    );
    assert.equal(moveRes.mpSpent, 2);

    // Aktivierung beenden -> Gegner ist dran
    endWrestlerActivation(state, ctx);
    assert.equal(state.activePlayerId, opponentWrestler.ownerPlayerId);

    // Zweite Aktivierung in Runde 1 -> Rundenwechsel nach Ende
    beginWrestlerActivation(
      state,
      opponentWrestler.ownerPlayerId,
      opponentWrestler.instanceId,
      ctx
    );
    endWrestlerActivation(state, ctx);
    assert.equal(state.round, 2);
    assert.equal(state.phase, 'INITIATIVE_NOMINATION');
  });

  it('beendet das Match sofort (GAME_OVER), wenn der letzte Gegner gepinnt wird', () => {
    const ctx = makeContext(42);
    const state = createMatch(
      {
        matchId: 'match-pin',
        players: [
          {
            id: 'p1',
            name: 'P1',
            isAi: false,
            wrestlerDefinitionIds: ['goblin-brawler'],
          },
          {
            id: 'p2',
            name: 'P2',
            isAi: true,
            wrestlerDefinitionIds: ['halfling-brawler'],
          },
        ],
      },
      DEFINITIONS
    );

    const w1 = state.wrestlers['p1-goblin-brawler-1'];
    const w2 = state.wrestlers['p2-halfling-brawler-1'];
    w1.inRing = true;
    w1.onSidelines = false;
    w1.position = { x: 5, y: 5 };
    w2.inRing = true;
    w2.onSidelines = false;
    w2.position = { x: 6, y: 5 };
    w2.currentStamina = 0; // KO'd -> rollt nur 1C bei Pin
    addCounter(w2, 'Knockdown', 1);

    state.phase = 'ACTIVATION';
    state.activePlayerId = 'p1';
    state.activeWrestlerId = w1.instanceId;
    w1.remainingAp = 5;

    // Brawl-Test + Pin-Test (wir pinnen bis es klappt oder Ende)
    const brawlRes = performBrawl(state, w1.instanceId, w2.instanceId, ctx);
    assert.equal(typeof brawlRes.hit, 'boolean');

    if (state.phase === 'ACTIVATION' && state.activeWrestlerId === w1.instanceId) {
      w1.remainingAp = 5;
      const pinRes = performPin(state, w1.instanceId, w2.instanceId, ctx);
      if (pinRes.pinnedOut) {
        assert.equal(state.phase, 'GAME_OVER');
        assert.equal(state.winnerPlayerId, 'p1');
        assert.equal(state.winReason, 'last_team_in_ring');
      }
    }
  });
});
