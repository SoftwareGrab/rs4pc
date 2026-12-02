import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  DiceConfig,
  RingConfig,
  WrestlerDefinition,
} from '@rumbleslam/engine';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

/**
 * Löst das `packages/data`-Verzeichnis relativ zu `apps/server/src` oder `apps/server/dist` auf.
 */
function resolveDataDir(): string {
  const candidates = [
    path.resolve(__dirname, '../../../packages/data'),
    path.resolve(__dirname, '../../../../packages/data'),
    path.resolve(process.cwd(), '../../packages/data'),
    path.resolve(process.cwd(), 'packages/data'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'ring.json'))) {
      return dir;
    }
  }
  throw new Error('Could not locate packages/data directory');
}

export interface LoadedGameData {
  ring: RingConfig;
  dice: DiceConfig;
  wrestlerList: WrestlerDefinition[];
  definitions: Record<string, WrestlerDefinition>;
}

export function loadGameData(): LoadedGameData {
  const dataDir = resolveDataDir();

  const ring = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'ring.json'), 'utf8')
  ) as RingConfig;
  const dice = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'dice.json'), 'utf8')
  ) as DiceConfig;

  const wrestlerIds = JSON.parse(
    fs.readFileSync(path.join(dataDir, 'wrestlers/index.json'), 'utf8')
  ) as string[];

  const wrestlerList: WrestlerDefinition[] = wrestlerIds.map((id) => {
    const filePath = path.join(dataDir, 'wrestlers', `${id}.json`);
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as WrestlerDefinition;
  });

  const definitions = Object.fromEntries(
    wrestlerList.map((w) => [w.id, w])
  );

  return { ring, dice, wrestlerList, definitions };
}
