import type {
  DiceConfig,
  RingConfig,
  WrestlerDefinition,
} from '@rumbleslam/engine';

import ringJson from '@rumbleslam/data/ring.json';
import diceJson from '@rumbleslam/data/dice.json';

import goblinBrawler from '@rumbleslam/data/wrestlers/goblin-brawler.json';
import goblinGrappler from '@rumbleslam/data/wrestlers/goblin-grappler.json';
import orcBrawler from '@rumbleslam/data/wrestlers/orc-brawler.json';
import orcGrappler from '@rumbleslam/data/wrestlers/orc-grappler.json';
import troll from '@rumbleslam/data/wrestlers/troll.json';

import halflingBrawler from '@rumbleslam/data/wrestlers/halfling-brawler.json';
import halflingGrappler from '@rumbleslam/data/wrestlers/halfling-grappler.json';
import humanBrawler from '@rumbleslam/data/wrestlers/human-brawler.json';
import humanGrappler from '@rumbleslam/data/wrestlers/human-grappler.json';
import ogreBully from '@rumbleslam/data/wrestlers/ogre-bully.json';

export const STARTER_RING = ringJson as RingConfig;
export const STARTER_DICE = diceJson as DiceConfig;

export const ALL_WRESTLER_LIST: WrestlerDefinition[] = [
  goblinBrawler,
  goblinGrappler,
  orcBrawler,
  orcGrappler,
  troll,
  halflingBrawler,
  halflingGrappler,
  humanBrawler,
  humanGrappler,
  ogreBully,
] as WrestlerDefinition[];

export const WRESTLER_DEFINITIONS: Record<string, WrestlerDefinition> =
  Object.fromEntries(ALL_WRESTLER_LIST.map((w) => [w.id, w]));

export const GREEN_BRUISERS_IDS = [
  'goblin-brawler',
  'goblin-grappler',
  'orc-brawler',
  'orc-grappler',
  'troll',
];

export const HEAVY_POUNDERS_IDS = [
  'halfling-brawler',
  'halfling-grappler',
  'human-brawler',
  'human-grappler',
  'ogre-bully',
];
