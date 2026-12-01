import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createSeededRng,
  evaluateBeatdownOrReversal,
  rerollSingleDie,
  rollCrowdDie,
  rollDicePool,
} from '../dice/index.js';
import type { DiceConfig } from '../types/index.js';

const DICE_CONFIG: DiceConfig = {
  copper: [0, 0, 0, 1, 2, 3],
  silver: [0, 0, 1, 2, 2, 3],
  gold: [0, 1, 2, 2, 3, 4],
  crowd: ['Blank', 'Cheer', 'Cheer', 'Cheer', 'Boo', 'Boo'],
};

describe('Würfelsystem & Beatdown/Reversal', () => {
  it('würfelt deterministisch mit Seed und addiert Modifier korrekt', () => {
    const rng1 = createSeededRng(42);
    const rng2 = createSeededRng(42);

    const roll1 = rollDicePool(
      { gold: 1, silver: 2, copper: 1, modifier: 1 },
      DICE_CONFIG,
      rng1
    );
    const roll2 = rollDicePool(
      { gold: 1, silver: 2, copper: 1, modifier: 1 },
      DICE_CONFIG,
      rng2
    );

    assert.deepEqual(roll1, roll2);
    assert.equal(roll1.dice.length, 4);
    assert.equal(roll1.modifier, 1);
    const sum = roll1.dice.reduce(
      (acc, d) => acc + (typeof d.result === 'number' ? d.result : 0),
      0
    );
    assert.equal(roll1.total, sum + 1);
  });

  it('verbietet das doppelte Neu-Würfeln desselben Würfels (never re-roll a re-roll)', () => {
    const rng = createSeededRng(123);
    const initial = rollDicePool({ silver: 2 }, DICE_CONFIG, rng);
    const afterFirst = rerollSingleDie(
      initial.dice,
      initial.dice[0].id,
      DICE_CONFIG,
      0,
      rng
    );

    assert.equal(afterFirst.dice[0].rerolled, true);
    assert.equal(afterFirst.dice[1].rerolled, false);

    assert.throws(
      () =>
        rerollSingleDie(
          afterFirst.dice,
          afterFirst.dice[0].id,
          DICE_CONFIG,
          0,
          rng
        ),
      /Never re-roll a re-roll/
    );
  });

  it('liefert gültige Crowd-Die-Werte', () => {
    const rng = createSeededRng(99);
    const valid = new Set(['Blank', 'Cheer', 'Boo']);
    for (let i = 0; i < 20; i++) {
      assert.equal(valid.has(rollCrowdDie(DICE_CONFIG, rng)), true);
    }
  });

  it('wertet Beatdowns und Reversals nach Regelbuch-Tabellen aus', () => {
    assert.equal(evaluateBeatdownOrReversal(5, 2).kind, 'none');

    const bd4 = evaluateBeatdownOrReversal(6, 2);
    assert.equal(bd4.kind, 'beatdown');
    if (bd4.kind === 'beatdown') assert.equal(bd4.bonusDamage, 1);

    const bd8 = evaluateBeatdownOrReversal(10, 2);
    assert.equal(bd8.kind, 'beatdown');
    if (bd8.kind === 'beatdown') assert.equal(bd8.instantKo, true);

    const rev6 = evaluateBeatdownOrReversal(1, 7);
    assert.equal(rev6.kind, 'reversal');
    if (rev6.kind === 'reversal') {
      assert.equal(rev6.endActivation, true);
      assert.equal(rev6.redirectAttackToAttacker, true);
    }

    // Bei Pin oder DEVASTATING gibt es weder Beatdown noch Reversal
    assert.equal(
      evaluateBeatdownOrReversal(12, 1, { isPin: true }).kind,
      'none'
    );
    assert.equal(
      evaluateBeatdownOrReversal(1, 12, { isDevastating: true }).kind,
      'none'
    );
  });
});
