'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import './overview.css';
import { apexApi } from '../lib/api-client';
import { Event, Session, RaceResult } from '../types/api';

export default function OverviewPage() {
  const [events, setEvents] = useState<Event[]>([]);
  const [season, setSeason] = useState<number | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [results, setResults] = useState<RaceResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apexApi
      .getEvents()
      .then((evs) => {
        const sorted = [...evs].sort((a, b) => b.season_year - a.season_year || a.round - b.round);
        setEvents(sorted);
        if (sorted.length) {
          setSeason(sorted[0].season_year);
          setSelectedId(sorted[0].id);
        }
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Failed to reach the APEX backend'))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (selectedId === null) return;
    let alive = true;
    setDetailLoading(true);
    Promise.all([apexApi.getEventSessions(selectedId), apexApi.getEventResults(selectedId)])
      .then(([s, r]) => {
        if (!alive) return;
        setSessions(s);
        setResults([...r].sort((a, b) => a.position_order - b.position_order));
      })
      .catch((e) => {
        console.error('Event detail failed', e);
        if (alive) {
          setSessions([]);
          setResults([]);
        }
      })
      .finally(() => alive && setDetailLoading(false));
    return () => {
      alive = false;
    };
  }, [selectedId]);

  const seasons = useMemo(() => Array.from(new Set(events.map((e) => e.season_year))).sort((a, b) => b - a), [events]);
  const visible = events.filter((e) => season === null || e.season_year === season);
  const event = events.find((e) => e.id === selectedId) ?? null;
  const podium = results.filter((r) => r.position !== null && r.position <= 3);
  const winner = results.find((r) => r.position === 1);
  const fastest = results.find((r) => r.fastest_lap_rank === 1);
  const finishers = results.filter((r) => r.position !== null).length;

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow accent">Data hub</div>
          <h1 className="h1">Race weekends</h1>
          <p className="lede">
            Persisted events, sessions and official classifications. Open a replay to watch the opening lap, or run the
            strategy simulator against a grid.
          </p>
        </div>
        <div className="ov-tools">
          <Link href="/replay" className="ov-tool">
            <span className="ov-tool-icon">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M5 4v16l14-8z" />
              </svg>
            </span>
            <span>
              <b>Race replay</b>
              <small>Multi-car telemetry on track</small>
            </span>
          </Link>
          <Link href="/simulation" className="ov-tool">
            <span className="ov-tool-icon">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M3 3v18h18M7 15l4-4 3 3 6-6" />
              </svg>
            </span>
            <span>
              <b>Strategy simulator</b>
              <small>Monte Carlo + CRN counterfactuals</small>
            </span>
          </Link>
        </div>
      </div>

      {error && (
        <div className="alert" style={{ marginBottom: 20 }}>
          <b>Backend unreachable.</b> {error}
        </div>
      )}

      <div className="ov-grid">
        {/* Event rail */}
        <aside className="panel ov-rail">
          <div className="panel-head">
            <span className="panel-title">Events</span>
            {seasons.length > 1 && (
              <div className="seg">
                {seasons.map((s) => (
                  <button key={s} className={season === s ? 'active' : undefined} onClick={() => setSeason(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="ov-rail-list">
            {loading &&
              Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="ov-ev">
                  <div className="skeleton" style={{ width: 26, height: 12 }} />
                  <div className="grow">
                    <div className="skeleton" style={{ width: '70%', height: 12 }} />
                    <div className="skeleton" style={{ width: '40%', height: 10, marginTop: 6 }} />
                  </div>
                </div>
              ))}
            {!loading && visible.length === 0 && (
              <div className="empty" style={{ margin: 12 }}>
                <h3>No events yet</h3>
                <p>Run the ingestion scripts to persist race weekends.</p>
              </div>
            )}
            {visible.map((ev) => (
              <button
                key={ev.id}
                className={`ov-ev${ev.id === selectedId ? ' active' : ''}`}
                onClick={() => setSelectedId(ev.id)}
              >
                <span className="ov-round mono">R{String(ev.round).padStart(2, '0')}</span>
                <span className="grow" style={{ minWidth: 0 }}>
                  <span className="ov-ev-name">{ev.event_name}</span>
                  <span className="ov-ev-meta">
                    {ev.circuit.country ?? ev.circuit.location} · {fmtDate(ev.date)}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </aside>

        {/* Detail */}
        <section className="stack" style={{ minWidth: 0 }}>
          {event ? (
            <>
              <div className="panel ov-hero">
                <div>
                  <div className="eyebrow">
                    {event.season_year} · Round {event.round}
                  </div>
                  <h2 className="ov-hero-title">{event.event_name}</h2>
                  <div className="muted" style={{ fontSize: 13 }}>
                    {event.circuit.name} · {[event.circuit.location, event.circuit.country].filter(Boolean).join(', ')}
                  </div>
                </div>
                <div className="ov-hero-meta mono">
                  <span>{fmtDate(event.date, true)}</span>
                  {event.time && <span className="dim">{event.time.replace('Z', ' UTC')}</span>}
                </div>
              </div>

              <div className="kpis">
                <Kpi label="Winner" value={winner ? winner.driver.code ?? winner.driver.last_name : '—'} sub={winner?.constructor.name} />
                <Kpi label="Race time" value={winner?.time_string ?? '—'} sub={winner ? `${winner.laps} laps` : undefined} mono />
                <Kpi
                  label="Fastest lap"
                  value={fastest?.fastest_lap_time ?? '—'}
                  sub={fastest ? fastest.driver.full_name : undefined}
                  mono
                  accent="var(--purple)"
                />
                <Kpi label="Classified" value={results.length ? `${finishers}/${results.length}` : '—'} sub="finishers / starters" mono />
              </div>

              {sessions.length > 0 && (
                <div className="ov-sessions">
                  {sessions.map((s) => (
                    <div key={s.id} className="ov-session">
                      <span className="badge">{s.session_type}</span>
                      <div className="ov-session-name">{s.session_name}</div>
                      <div className="mono dim" style={{ fontSize: 11.5 }}>
                        {s.date_start ? new Date(s.date_start).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'Date TBD'}
                      </div>
                      {s.source_session_key && <div className="mono dim" style={{ fontSize: 11 }}>OpenF1 {s.source_session_key}</div>}
                    </div>
                  ))}
                </div>
              )}

              {podium.length === 3 && (
                <div className="ov-podium">
                  {[podium[1], podium[0], podium[2]].map((r) => (
                    <div key={r.id} className={`ov-step p${r.position}`}>
                      <span className="ov-step-pos mono">P{r.position}</span>
                      <span className="ov-step-code">{r.driver.code ?? r.driver.last_name}</span>
                      <span className="ov-step-name">{r.driver.full_name}</span>
                      <span className="dim" style={{ fontSize: 12 }}>
                        {r.constructor.name}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="panel">
                <div className="panel-head">
                  <span className="panel-title">Classification</span>
                  {detailLoading && <div className="spinner" style={{ width: 14, height: 14 }} />}
                </div>
                {results.length === 0 && !detailLoading ? (
                  <div className="empty" style={{ margin: 16 }}>
                    <h3>No classification stored</h3>
                    <p>Results for this event haven’t been ingested.</p>
                  </div>
                ) : (
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th className="num">Pos</th>
                          <th>Driver</th>
                          <th>Constructor</th>
                          <th className="num">Grid</th>
                          <th className="num">+/−</th>
                          <th className="num">Laps</th>
                          <th>Time / status</th>
                          <th className="num">Pts</th>
                        </tr>
                      </thead>
                      <tbody>
                        {results.map((r) => {
                          const delta = r.position !== null && r.grid_position > 0 ? r.grid_position - r.position : null;
                          return (
                            <tr key={r.id}>
                              <td className="num" style={{ fontWeight: 700, color: r.position === null ? 'var(--text-3)' : undefined }}>
                                {r.position_text}
                              </td>
                              <td>
                                <span className="row" style={{ gap: 8 }}>
                                  <span className="mono" style={{ fontWeight: 700, width: 36 }}>
                                    {r.driver.code ?? '—'}
                                  </span>
                                  <span>{r.driver.full_name}</span>
                                  {r.fastest_lap_rank === 1 && <span className="badge purple">FL</span>}
                                </span>
                              </td>
                              <td className="muted">{r.constructor.name}</td>
                              <td className="num dim">{r.grid_position || 'PL'}</td>
                              <td
                                className="num"
                                style={{
                                  color: delta === null || delta === 0 ? 'var(--text-4)' : delta > 0 ? 'var(--green)' : 'var(--red)',
                                  fontWeight: 600,
                                }}
                              >
                                {delta === null ? '' : delta > 0 ? `▲${delta}` : delta < 0 ? `▼${-delta}` : '–'}
                              </td>
                              <td className="num dim">{r.laps}</td>
                              <td className="mono" style={{ color: r.time_string ? 'var(--text)' : 'var(--text-3)', fontSize: 12.5 }}>
                                {r.time_string ?? r.status}
                              </td>
                              <td className="num" style={{ fontWeight: 700, color: r.points > 0 ? 'var(--text)' : 'var(--text-4)' }}>
                                {r.points || ''}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </>
          ) : (
            !loading && (
              <div className="empty">
                <h3>Select an event</h3>
                <p>Choose a race weekend on the left to see its sessions and classification.</p>
              </div>
            )
          )}
        </section>
      </div>
    </main>
  );
}

function Kpi({
  label,
  value,
  sub,
  mono,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  mono?: boolean;
  accent?: string;
}) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className={`kpi-value${mono ? ' mono' : ''}`} style={{ color: accent }}>
        {value}
      </div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}

function fmtDate(d: string, long = false) {
  const dt = new Date(d + (d.length === 10 ? 'T00:00:00Z' : ''));
  if (Number.isNaN(dt.getTime())) return d;
  return dt.toLocaleDateString(undefined, long ? { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', timeZone: 'UTC' });
}
