import React from 'react';
import type {
  DicePool,
  SpecialKeyword,
  WrestlerDefinition,
  WrestlerInstance,
} from '@rumbleslam/engine';

export interface WrestlerCardPanelProps {
  definition: WrestlerDefinition;
  instance?: WrestlerInstance | null;
}

export function formatDicePool(pool?: DicePool): string {
  if (!pool) return '-';
  const parts: string[] = [];
  if (pool.gold) parts.push(`${pool.gold}G`);
  if (pool.silver) parts.push(`${pool.silver}S`);
  if (pool.copper) parts.push(`${pool.copper}C`);
  if (parts.length === 0 && !pool.modifier) return '0';
  const base = parts.join(' ');
  if (pool.modifier) {
    return pool.modifier > 0
      ? `${base}+${pool.modifier}`
      : `${base}${pool.modifier}`;
  }
  return base;
}

function formatKeywords(keywords?: SpecialKeyword[]): string {
  if (!keywords || keywords.length === 0) return '';
  return keywords
    .map((kw) => {
      switch (kw.type) {
        case 'AP_MOD':
          return `(${kw.value > 0 ? `+${kw.value}` : kw.value}AP)`;
        case 'MP_MOD':
          return `(${kw.value > 0 ? `+${kw.value}` : kw.value}MP)`;
        case 'SHOVE':
          return `(SHOVE ${kw.distance})`;
        case 'BOUNCEBACK':
          return `(BOUNCEBACK ${kw.distance})`;
        case 'THROW':
          return `(THROW ${kw.distance})`;
        default:
          return `(${kw.type})`;
      }
    })
    .join(' ');
}

export const WrestlerCardPanel: React.FC<WrestlerCardPanelProps> = ({
  definition,
  instance,
}) => {
  const cpActive = Boolean(instance?.counters.CrowdPleaser);
  const cpAp =
    definition.crowdPleaser.apCost ?? definition.additionalStats.pop ?? 1;

  return (
    <section className="wrestler-card-panel">
      <header className="wc-header">
        <div>
          <h3>{definition.name}</h3>
          <span className="muted">
            {definition.casino}
            {definition.team ? ` · ${definition.team}` : ''} ·{' '}
            {definition.rank.toUpperCase()}
          </span>
        </div>
        <div className="wc-header-right">
          <span className="dosh-tag">{definition.doshCostK}K</span>
          {cpActive && <span className="cp-active-pill">★ CP aktiv</span>}
        </div>
      </header>

      <div className="wc-stats-grid">
        <div>
          <span className="wc-stat-label">ATT</span>
          <strong>{formatDicePool(definition.stats.att)}</strong>
        </div>
        <div>
          <span className="wc-stat-label">DEF</span>
          <strong>{formatDicePool(definition.stats.def)}</strong>
        </div>
        <div>
          <span className="wc-stat-label">GRP</span>
          <strong>{formatDicePool(definition.stats.grp)}</strong>
        </div>
        <div>
          <span className="wc-stat-label">DEX</span>
          <strong>{formatDicePool(definition.stats.dex)}</strong>
        </div>
        <div>
          <span className="wc-stat-label">STA</span>
          <strong>
            {instance
              ? `${instance.currentStamina}/${definition.stats.stamina}`
              : definition.stats.stamina}
          </strong>
        </div>
        <div>
          <span className="wc-stat-label">AP / MP</span>
          <strong>
            {definition.stats.ap} / {definition.stats.mp}
          </strong>
        </div>
        <div>
          <span className="wc-stat-label">WT / THROW</span>
          <strong>
            {definition.additionalStats.weight} /{' '}
            {definition.additionalStats.throwDistance}
          </strong>
        </div>
      </div>

      <div className="wc-section">
        <h4>Abilities & Aktionen</h4>
        {definition.abilities.length === 0 ? (
          <p className="muted">Keine Spezial-Abilities.</p>
        ) : (
          <div className="wc-abilities-list">
            {definition.abilities.map((ab) => (
              <div key={ab.id} className="wc-ability-item">
                <div className="wc-ability-top">
                  <strong>
                    {ab.name}{' '}
                    <span className="wc-cat-tag">{ab.category}</span>{' '}
                    {formatKeywords(ab.keywords)}
                  </strong>
                  <span className="wc-ability-nums">
                    {ab.apCost !== undefined ? `AP ${ab.apCost}` : 'Passiv'}
                    {ab.attDice ? ` · ATT ${formatDicePool(ab.attDice)}` : ''}
                    {ab.damage !== undefined ? ` · DMG ${ab.damage}` : ''}
                    {ab.range !== undefined ? ` · RNG ${ab.range}` : ''}
                  </span>
                </div>
                {ab.description && (
                  <p className="wc-ability-desc">{ab.description}</p>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={`wc-section wc-cp-box ${cpActive ? 'is-cp-active' : ''}`}>
        <div className="wc-ability-top">
          <h4>
            Crowd Pleaser: {definition.crowdPleaser.name}{' '}
            <span className="wc-cat-tag">
              {definition.crowdPleaser.isHeel ? 'HEEL (Boo)' : 'Cheer'}
            </span>
          </h4>
          <span className="wc-ability-nums">
            AP {cpAp} {cpActive ? '· AKTIV' : ''}
          </span>
        </div>
        <p className="wc-ability-desc">{definition.crowdPleaser.description}</p>
      </div>
    </section>
  );
};
