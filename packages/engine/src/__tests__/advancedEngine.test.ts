import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createMatch,
  createSeededRng,
  performBounceOffRopes,
  performCrowdPleaser,
  performLift,
  performThrow,
  performTrip,
  performWrestlerAbility,
  resolvePendingPrompt,
  resolveStatDicePool,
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

// Deterministische Würfel für gezielte Szenarien
const DICE: DiceConfig = {
  copper: [0, 0, 0, 1, 2, 3],
  silver: [0, 0, 1, 2, 2, 3],
  gold: [0, 1, 2, 2, 3, 4],
  crowd: ['Blank', 'Cheer', 'Cheer', 'Cheer', 'Boo', 'Boo'],
};

const DEFS: Record<string, WrestlerDefinition> = {
  'orc-brawler': {
    id: 'orc-brawler',
    name: 'Orc Brawler',
    rank: 'rookie',
    casino: 'Rolling Bones',
    doshCostK: 200,
    stats: {
      att: { silver: 2, copper: 1 },
      def: { silver: 1, copper: 1 },
      grp: { copper: 2 },
      dex: { copper: 2 },
      mp: 4,
      ap: 4,
      stamina: 8,
    },
    additionalStats: { weight: 2, throwDistance: 4 },
    abilities: [
      {
        id: 'da-boss',
        name: 'Da Boss',
        category: 'active',
        apCost: 1,
        effects: [
          {
            kind: 'autoLiftAndThrowFriendly',
            allowedWeights: [1, 2],
            throwApCost: 0,
          },
        ],
      },
      {
        id: 'to-waaaar',
        name: 'To Waaaar!',
        category: 'passive',
        effects: [
          {
            kind: 'damageAdjacentDuringRopeMove',
            damage: 1,
            ignoreTarget: true,
            affectsFriendly: true,
          },
        ],
      },
    ],
    crowdPleaser: {
      name: "Oi! Get Movin'!",
      apCost: 2,
      isHeel: false,
      description: 'All friendly +1MP',
      effects: [
        { kind: 'addCounter', counter: '+MP', count: 1, target: 'allFriendly' },
      ],
    },
  },
  'goblin-brawler': {
    id: 'goblin-brawler',
    name: 'Goblin Brawler',
    rank: 'rookie',
    casino: 'Rolling Bones',
    doshCostK: 150,
    stats: {
      att: { copper: 2 },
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
      description: 'ATT becomes 1G+1',
      effects: [
        {
          kind: 'overrideStatDice',
          stat: 'att',
          dice: { gold: 1, modifier: 1 },
          duration: 'untilEndOfNextActivation',
        },
      ],
    },
  },
  'orc-grappler': {
    id: 'orc-grappler',
    name: 'Orc Grappler',
    rank: 'rookie',
    casino: 'Rolling Bones',
    doshCostK: 200,
    stats: {
      att: { copper: 2 },
      def: { silver: 1, copper: 1 },
      grp: { gold: 3 }, // hoch für sicheren Headlock-Test
      dex: { copper: 2 },
      mp: 4,
      ap: 4,
      stamina: 8,
    },
    additionalStats: { weight: 2, throwDistance: 4 },
    abilities: [
      {
        id: 'headlock',
        name: 'Headlock',
        category: 'grapple',
        apCost: 1,
        attDice: { gold: 3 },
        damage: 0,
        effects: [
          { kind: 'setDefZeroAgainstBrawl', duration: 'whileInBaseContact' },
        ],
      },
    ],
    crowdPleaser: {
      name: 'Iron Grip',
      apCost: 1,
      isHeel: false,
      description: 'GRP 3S+1',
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
      description: '+1AP +1MP',
      effects: [
        { kind: 'addCounter', counter: '+AP', count: 1, target: 'self' },
        { kind: 'addCounter', counter: '+MP', count: 1, target: 'self' },
      ],
    },
  },
};

function setupActiveState(seed = 5): {
  state: ReturnType<typeof createMatch>;
  ctx: MatchContext;
} {
  const ctx: MatchContext = {
    ring: RING,
    dice: DICE,
    definitions: DEFS,
    rng: createSeededRng(seed),
  };
  const state = createMatch(
    {
      matchId: 'adv-1',
      players: [
        {
          id: 'p1',
          name: 'Rolling Bones',
          isAi: false,
          wrestlerDefinitionIds: [
            'orc-brawler',
            'goblin-brawler',
            'orc-grappler',
          ],
        },
        {
          id: 'p2',
          name: "Kaiser's Palace",
          isAi: false,
          wrestlerDefinitionIds: ['halfling-brawler', 'halfling-brawler'],
        },
      ],
    },
    DEFS
  );
  state.phase = 'ACTIVATION';
  state.activePlayerId = 'p1';
  return { state, ctx };
}

describe('Erweiterte Engine-Mechaniken', () => {
  it('führt Rope Bounce inkl. To Waaaar! Passiv-Schaden an Umstehenden aus', () => {
    const { state, ctx } = setupActiveState(11);
    const orc = state.wrestlers['p1-orc-brawler-1'];
    const bystander = state.wrestlers['p2-halfling-brawler-1'];
    const target = state.wrestlers['p2-halfling-brawler-2'];

    orc.inRing = true;
    orc.position = { x: 2, y: 5 };
    bystander.inRing = true;
    bystander.position = { x: 4, y: 4 }; // in Base Contact während des Laufwegs!
    target.inRing = true;
    target.position = { x: 6, y: 5 }; // blockiert den Weg -> Ziel des Rope Attacks

    state.activeWrestlerId = orc.instanceId;
    orc.remainingAp = 4;

    const res = performBounceOffRopes(state, orc.instanceId, 'right', ctx);
    assert.equal(res.stepsMoved, 3);
    assert.equal(res.attackedTargetId, target.instanceId);
    // Bystander hat durch To Waaaar! 1 DMG kassiert
    assert.equal(bystander.currentStamina, 4);
  });

  it('erstellt bei Trip einen PendingPrompt für Verteidiger-Wahl und löst ihn auf', () => {
    const { state, ctx } = setupActiveState(3);
    // Crowd Die auf Cheer erzwingen, damit Dirty-Check sicher durchgeht
    ctx.dice = {
      ...DICE,
      crowd: ['Cheer', 'Cheer', 'Cheer', 'Cheer', 'Cheer', 'Cheer'],
    };

    const orc = state.wrestlers['p1-orc-brawler-1'];
    const halfling = state.wrestlers['p2-halfling-brawler-1'];
    orc.inRing = true;
    orc.position = { x: 5, y: 5 };
    halfling.inRing = true;
    halfling.position = { x: 6, y: 5 };

    state.activeWrestlerId = orc.instanceId;
    orc.remainingAp = 4;

    const tripRes = performTrip(state, orc.instanceId, halfling.instanceId, ctx);
    assert.equal(tripRes.pendingPromptCreated, true);
    assert.equal(state.pendingPrompt?.type, 'DEFENDER_STAT_CHOICE');
    assert.equal(state.pendingPrompt?.awaitingPlayerId, 'p2');

    resolvePendingPrompt(state, 'p2', { statChoice: 'def' }, ctx);
    assert.equal(state.pendingPrompt, null);
  });

  it('hebt KO-Gegner auf und wirft ihn Out of the Ring (sofortiges Entfernen)', () => {
    const { state, ctx } = setupActiveState(1);
    ctx.dice = {
      ...DICE,
      gold: [4, 4, 4, 4, 4, 4],
      copper: [3, 3, 3, 3, 3, 3],
    };

    const orc = state.wrestlers['p1-orc-brawler-1'];
    const halfling = state.wrestlers['p2-halfling-brawler-1'];
    orc.inRing = true;
    orc.position = { x: 3, y: 3 };
    halfling.inRing = true;
    halfling.position = { x: 3, y: 2 };
    halfling.currentStamina = 0; // KO'd -> kein Dirty-Wurf & kein 3+ DEX-Save möglich!

    state.activeWrestlerId = orc.instanceId;
    orc.remainingAp = 4;

    const liftRes = performLift(state, orc.instanceId, halfling.instanceId, ctx);
    assert.equal(liftRes.lifted, true);
    assert.equal(orc.carryingInstanceId, halfling.instanceId);

    const throwRes = performThrow(state, orc.instanceId, { x: 3, y: 1 }, ctx);
    assert.equal(throwRes.thrownOutOfRing, true);
    assert.equal(halfling.removedFromGame, true);
    assert.equal(halfling.inRing, false);
  });

  it('unterstützt Heel Crowd Pleaser (Boo) und Da Boss Ability', () => {
    const { state, ctx } = setupActiveState(7);
    ctx.dice = {
      ...DICE,
      crowd: ['Boo', 'Boo', 'Boo', 'Boo', 'Boo', 'Boo'],
    };

    const goblin = state.wrestlers['p1-goblin-brawler-2'];
    const orc = state.wrestlers['p1-orc-brawler-1'];
    goblin.inRing = true;
    goblin.position = { x: 5, y: 5 };
    orc.inRing = true;
    orc.position = { x: 4, y: 5 };

    // Heel Crowd Pleaser auf Boo
    state.activeWrestlerId = goblin.instanceId;
    goblin.remainingAp = 5;
    const cpRes = performCrowdPleaser(state, goblin.instanceId, ctx);
    assert.equal(cpRes.activated, true);
    assert.deepEqual(resolveStatDicePool(goblin, 'att', ctx), {
      gold: 1,
      modifier: 1,
    });

    // Da Boss: Orc wirft freundlichen Goblin (Weight 1) für 0 AP Throw
    state.activeWrestlerId = orc.instanceId;
    orc.remainingAp = 4;
    const daBossRes = performWrestlerAbility(
      state,
      orc.instanceId,
      'da-boss',
      ctx,
      {
        targetWrestlerId: goblin.instanceId,
        throwSquare: { x: 7, y: 5 },
      }
    );
    assert.equal(daBossRes.executed, true);
    assert.deepEqual(goblin.position, { x: 7, y: 5 });
    assert.equal(orc.remainingAp, 3); // 1 AP für Da Boss, 0 AP für Throw
  });

  it('setzt DEF gegen Brawl bei Headlock auf 0', () => {
    const { state, ctx } = setupActiveState(9);
    ctx.dice = {
      ...DICE,
      gold: [4, 4, 4, 4, 4, 4],
      silver: [0, 0, 0, 0, 0, 0],
    };

    const orcGrappler = state.wrestlers['p1-orc-grappler-3'];
    const halfling = state.wrestlers['p2-halfling-brawler-1'];
    orcGrappler.inRing = true;
    orcGrappler.position = { x: 5, y: 5 };
    halfling.inRing = true;
    halfling.position = { x: 6, y: 5 };

    state.activeWrestlerId = orcGrappler.instanceId;
    orcGrappler.remainingAp = 4;

    const res = performWrestlerAbility(
      state,
      orcGrappler.instanceId,
      'headlock',
      ctx,
      { targetWrestlerId: halfling.instanceId }
    );
    assert.equal(res.hit, true);
    assert.deepEqual(
      resolveStatDicePool(halfling, 'def', ctx, { isBrawlDefense: true }),
      {}
    );
  });
});
