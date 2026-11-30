'use client';

import React from 'react';
import { ReplayDriver } from '../../types/replay';
import { StandingRow, fmtGap, teamColor } from '../../lib/replay/engine';

export type GapMode = 'interval' | 'leader';

interface TimingTowerProps {
  rows: StandingRow[];
  drivers: Record<number, ReplayDriver>;
  selected: number | null;
  onSelect: (n: number) => void;
  mode: GapMode;
}

const ROW_H = 34;

export function TimingTower({ rows, drivers, selected, onSelect, mode }: TimingTowerProps) {
  // Render in stable driver-number order and move rows with transforms, so
  // overtakes animate instead of the list re-shuffling instantly.
  const stable = [...rows].sort((a, b) => a.driver_number - b.driver_number);

  return (
    <div className="tower" style={{ height: rows.length * ROW_H }} role="list" aria-label="Running order">
      {stable.map((r) => {
        const d = drivers[r.driver_number];
        const col = teamColor(d?.color);
        const delta = r.startPosition !== null && r.active ? r.startPosition - r.position : 0;
        const gap = r.position === 1 ? null : mode === 'interval' ? r.interval : r.gapToLeader;
        return (
          <div
            key={r.driver_number}
            role="listitem"
            className={`tower-row${selected === r.driver_number ? ' sel' : ''}${r.active ? '' : ' out'}`}
            style={{ transform: `translateY(${(r.position - 1) * ROW_H}px)` }}
            onClick={() => onSelect(r.driver_number)}
            title={d ? `${d.name} · ${d.team}` : `#${r.driver_number}`}
          >
            <span className="tower-pos">{r.position}</span>
            <span className="team-chip" style={{ background: col }} />
            <span className="tower-code">{d?.code ?? r.driver_number}</span>
            <span className="tower-team">{d?.team ?? ''}</span>
            {r.position === 1 ? (
              <span className="tower-gap leader">{r.active ? 'LEADER' : '—'}</span>
            ) : (
              <span className="tower-gap">{r.active ? fmtGap(gap) : 'NO DATA'}</span>
            )}
            <span className={`tower-delta ${delta > 0 ? 'up' : delta < 0 ? 'down' : 'same'}`}>
              {delta > 0 ? `▲${delta}` : delta < 0 ? `▼${-delta}` : '–'}
            </span>
          </div>
        );
      })}
    </div>
  );
}
