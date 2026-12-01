import React from 'react';
import type { CombatLogEntry } from '@rumbleslam/engine';

export interface CombatLogProps {
  entries: CombatLogEntry[];
}

export const CombatLog: React.FC<CombatLogProps> = ({ entries }) => {
  const reversed = [...entries].reverse();
  return (
    <section className="combat-log">
      <h3>Combat Log</h3>
      <div className="combat-log-list">
        {reversed.map((entry) => (
          <div key={entry.id} className="combat-log-item">
            <span className="log-round">R{entry.round}</span>
            <span>{entry.message}</span>
          </div>
        ))}
      </div>
    </section>
  );
};
