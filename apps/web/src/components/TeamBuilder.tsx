import React, { useMemo, useState } from 'react';
import type { WrestlerDefinition } from '@rumbleslam/engine';

export interface PlayerDraft {
  name: string;
  wrestlerIds: string[];
}

export interface TeamBuilderProps {
  allWrestlers: WrestlerDefinition[];
  definitions: Record<string, WrestlerDefinition>;
  onStartMatch: (options: {
    budgetK: number;
    player1: PlayerDraft;
    player2: PlayerDraft;
  }) => void;
}

const PRESET_BUDGETS = [
  { label: 'Lightweight Bout (1.000K)', value: 1000 },
  { label: 'Middleweight Match (1.500K)', value: 1500 },
  { label: 'RUMBLESLAM Madness (2.500K)', value: 2500 },
];

export const TeamBuilder: React.FC<TeamBuilderProps> = ({
  allWrestlers,
  definitions,
  onStartMatch,
}) => {
  const [budgetK, setBudgetK] = useState<number>(1000);
  const [customBudget, setCustomBudget] = useState<string>('1000');

  const [p1Name, setP1Name] = useState<string>('Spieler 1');
  const [p2Name, setP2Name] = useState<string>('Spieler 2');
  const [p1Ids, setP1Ids] = useState<string[]>([]);
  const [p2Ids, setP2Ids] = useState<string[]>([]);

  const [editingPlayer, setEditingPlayer] = useState<1 | 2>(1);
  const [casinoFilter, setCasinoFilter] = useState<string>('ALL');

  const casinos = useMemo(() => {
    const set = new Set(allWrestlers.map((w) => w.casino));
    return ['ALL', ...Array.from(set)];
  }, [allWrestlers]);

  const teamPresets = useMemo(() => {
    const groups = new Map<string, WrestlerDefinition[]>();
    for (const w of allWrestlers) {
      if (!w.team) continue;
      const list = groups.get(w.team) ?? [];
      list.push(w);
      groups.set(w.team, list);
    }
    return Array.from(groups.entries()).map(([teamName, members]) => ({
      teamName,
      casino: members[0]?.casino ?? '',
      totalDoshK: members.reduce((sum, m) => sum + m.doshCostK, 0),
      memberIds: members.map((m) => m.id),
    }));
  }, [allWrestlers]);

  const calcSpent = (ids: string[]) =>
    ids.reduce((sum, id) => sum + (definitions[id]?.doshCostK ?? 0), 0);

  const p1Spent = calcSpent(p1Ids);
  const p2Spent = calcSpent(p2Ids);

  const currentIds = editingPlayer === 1 ? p1Ids : p2Ids;
  const setCurrentIds = editingPlayer === 1 ? setP1Ids : setP2Ids;
  const currentSpent = editingPlayer === 1 ? p1Spent : p2Spent;

  const canAddWrestler = (w: WrestlerDefinition): boolean => {
    if (currentSpent + w.doshCostK > budgetK) return false;
    if (w.rank === 'superstar' && currentIds.includes(w.id)) return false;
    return true;
  };

  const handleAddWrestler = (w: WrestlerDefinition) => {
    if (!canAddWrestler(w)) return;
    setCurrentIds([...currentIds, w.id]);
  };

  const handleRemoveAt = (playerNum: 1 | 2, index: number) => {
    const list = playerNum === 1 ? p1Ids : p2Ids;
    const setter = playerNum === 1 ? setP1Ids : setP2Ids;
    setter(list.filter((_, idx) => idx !== index));
  };

  const handleBuyWholeTeam = (memberIds: string[], totalDoshK: number) => {
    if (totalDoshK > budgetK) return;
    setCurrentIds([...memberIds]);
  };

  const filteredWrestlers = allWrestlers.filter(
    (w) => casinoFilter === 'ALL' || w.casino === casinoFilter
  );

  const canStart =
    p1Ids.length > 0 &&
    p2Ids.length > 0 &&
    p1Spent <= budgetK &&
    p2Spent <= budgetK &&
    p1Name.trim().length > 0 &&
    p2Name.trim().length > 0;

  return (
    <div className="team-builder">
      <section className="tb-card tb-settings">
        <h2>1. Spielgröße (Dosh-Budget) wählen</h2>
        <div className="tb-budget-row">
          {PRESET_BUDGETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              className={`btn ${
                budgetK === preset.value ? 'btn-primary' : 'btn-secondary'
              }`}
              onClick={() => {
                setBudgetK(preset.value);
                setCustomBudget(String(preset.value));
              }}
            >
              {preset.label}
            </button>
          ))}
          <label className="tb-custom-budget">
            <span>Eigenes Budget (K):</span>
            <input
              type="number"
              min={150}
              step={25}
              value={customBudget}
              onChange={(e) => {
                setCustomBudget(e.target.value);
                const parsed = Number(e.target.value);
                if (Number.isFinite(parsed) && parsed >= 150) {
                  setBudgetK(parsed);
                }
              }}
            />
          </label>
        </div>
      </section>

      <div className="tb-grid">
        {/* Spieler 1 & 2 Team-Übersicht */}
        <section className="tb-card">
          <h2>2. Teams benennen & zusammenstellen</h2>

          <div className="tb-players-tabs">
            <button
              type="button"
              className={`btn ${
                editingPlayer === 1 ? 'btn-primary' : 'btn-secondary'
              }`}
              onClick={() => setEditingPlayer(1)}
            >
              Bearbeite: {p1Name || 'Spieler 1'} ({p1Spent}/{budgetK}K)
            </button>
            <button
              type="button"
              className={`btn ${
                editingPlayer === 2 ? 'btn-primary' : 'btn-secondary'
              }`}
              onClick={() => setEditingPlayer(2)}
            >
              Bearbeite: {p2Name || 'Spieler 2'} ({p2Spent}/{budgetK}K)
            </button>
          </div>

          <div className="tb-team-columns">
            {[
              {
                num: 1 as const,
                name: p1Name,
                setName: setP1Name,
                ids: p1Ids,
                setIds: setP1Ids,
                spent: p1Spent,
              },
              {
                num: 2 as const,
                name: p2Name,
                setName: setP2Name,
                ids: p2Ids,
                setIds: setP2Ids,
                spent: p2Spent,
              },
            ].map((p) => (
              <div
                key={p.num}
                className={`tb-team-box ${
                  editingPlayer === p.num ? 'is-editing' : ''
                }`}
                onClick={() => setEditingPlayer(p.num)}
              >
                <label className="tb-name-field">
                  <span>Team / Spieler {p.num}:</span>
                  <input
                    type="text"
                    value={p.name}
                    onChange={(e) => p.setName(e.target.value)}
                    placeholder={`Spieler ${p.num}`}
                  />
                </label>

                <div
                  className={`tb-budget-status ${
                    p.spent > budgetK ? 'over-budget' : ''
                  }`}
                >
                  Ausgegeben: <strong>{p.spent}K</strong> / {budgetK}K Dosh (
                  {p.ids.length} Wrestler)
                </div>

                {p.ids.length === 0 ? (
                  <p className="tb-empty">
                    Noch keine Wrestler gekauft – wähle rechts einzelne
                    Wrestler oder ein komplettes Team.
                  </p>
                ) : (
                  <ul className="tb-roster-list">
                    {p.ids.map((id, idx) => {
                      const def = definitions[id];
                      return (
                        <li key={`${id}-${idx}`} className="tb-roster-item">
                          <span>
                            {def.name}{' '}
                            <small className="muted">({def.doshCostK}K)</small>
                          </span>
                          <button
                            type="button"
                            className="btn-remove"
                            title="Entfernen"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleRemoveAt(p.num, idx);
                            }}
                          >
                            ✕
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}

                {p.ids.length > 0 && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      p.setIds([]);
                    }}
                  >
                    Team leeren
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>

        {/* Wrestler-Shop */}
        <section className="tb-card">
          <h2>
            3. Wrestler kaufen für{' '}
            <span className="accent">
              {editingPlayer === 1 ? p1Name || 'Spieler 1' : p2Name || 'Spieler 2'}
            </span>
          </h2>

          {teamPresets.length > 0 && (
            <div className="tb-presets">
              <span className="muted">Optional komplettes Team kaufen:</span>
              <div className="tb-preset-buttons">
                {teamPresets.map((preset) => (
                  <button
                    key={preset.teamName}
                    type="button"
                    disabled={preset.totalDoshK > budgetK}
                    className="btn btn-secondary"
                    onClick={() =>
                      handleBuyWholeTeam(preset.memberIds, preset.totalDoshK)
                    }
                  >
                    {preset.teamName} ({preset.casino} · {preset.totalDoshK}K)
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="tb-filter-row">
            <span>Casino:</span>
            {casinos.map((c) => (
              <button
                key={c}
                type="button"
                className={`btn btn-sm ${
                  casinoFilter === c ? 'btn-primary' : 'btn-secondary'
                }`}
                onClick={() => setCasinoFilter(c)}
              >
                {c === 'ALL' ? 'Alle' : c}
              </button>
            ))}
          </div>

          <div className="tb-shop-list">
            {filteredWrestlers.map((w) => {
              const affordable = canAddWrestler(w);
              return (
                <div key={w.id} className="tb-shop-item">
                  <div className="tb-shop-info">
                    <div className="tb-shop-title">
                      <strong>{w.name}</strong>
                      <span className="dosh-tag">{w.doshCostK}K</span>
                    </div>
                    <div className="tb-shop-meta">
                      {w.casino}
                      {w.team ? ` · ${w.team}` : ''} · {w.rank} · STA{' '}
                      {w.stats.stamina} · AP {w.stats.ap} · MP {w.stats.mp} ·
                      WT {w.additionalStats.weight}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!affordable}
                    className="btn btn-primary"
                    onClick={() => handleAddWrestler(w)}
                  >
                    + Kaufen
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      </div>

      <footer className="tb-footer">
        {!canStart && (
          <span className="muted">
            Beide Teams brauchen mindestens 1 Wrestler innerhalb des Budgets von{' '}
            {budgetK}K.
          </span>
        )}
        <button
          type="button"
          disabled={!canStart}
          className="btn btn-primary btn-lg"
          onClick={() =>
            onStartMatch({
              budgetK,
              player1: { name: p1Name.trim(), wrestlerIds: p1Ids },
              player2: { name: p2Name.trim(), wrestlerIds: p2Ids },
            })
          }
        >
          Match starten →
        </button>
      </footer>
    </div>
  );
};
