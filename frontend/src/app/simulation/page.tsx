'use client';

import React, { useEffect, useMemo, useState } from 'react';
import './simulation.css';
import { apexApi } from '../../lib/api-client';
import {
  SimulationCircuit,
  SimulationRunResult,
  CounterfactualComparisonReport,
  StrategyMetrics,
} from '../../types/simulation';

interface PresetEvent {
  id: string;
  name: string;
  season: number;
  roundNum: number;
  circuitId: string;
  defaultLaps: number;
  baselineDriver: string;
}

const PRESET_EVENTS: PresetEvent[] = [
  { id: 'abu_dhabi_2024', name: '2024 Abu Dhabi Grand Prix (Round 24)', season: 2024, roundNum: 24, circuitId: 'yas_marina', defaultLaps: 58, baselineDriver: 'norris' },
  { id: 'silverstone_2024', name: '2024 British Grand Prix (Round 12)', season: 2024, roundNum: 12, circuitId: 'silverstone', defaultLaps: 52, baselineDriver: 'hamilton' },
  { id: 'bahrain_2024', name: '2024 Bahrain Grand Prix (Round 1)', season: 2024, roundNum: 1, circuitId: 'bahrain', defaultLaps: 57, baselineDriver: 'verstappen' },
];

const PRESET_DRIVERS = [
  { id: 'norris', name: 'Lando Norris', team: 'McLaren', startPos: 1 },
  { id: 'verstappen', name: 'Max Verstappen', team: 'Red Bull Racing', startPos: 2 },
  { id: 'leclerc', name: 'Charles Leclerc', team: 'Ferrari', startPos: 3 },
  { id: 'piastri', name: 'Oscar Piastri', team: 'McLaren', startPos: 4 },
  { id: 'russell', name: 'George Russell', team: 'Mercedes', startPos: 5 },
  { id: 'sainz', name: 'Carlos Sainz', team: 'Ferrari', startPos: 6 },
  { id: 'hamilton', name: 'Lewis Hamilton', team: 'Mercedes', startPos: 7 },
  { id: 'perez', name: 'Sergio Perez', team: 'Red Bull Racing', startPos: 8 },
  { id: 'alonso', name: 'Fernando Alonso', team: 'Aston Martin', startPos: 9 },
  { id: 'gasly', name: 'Pierre Gasly', team: 'Alpine', startPos: 10 },
];

type Tab = 'counterfactual' | 'paired' | 'simulation';
type Objective = 'position' | 'win' | 'podium' | 'top5' | 'time';

const OBJECTIVES: Array<{ id: Objective; label: string; describe: (s: StrategyMetrics) => string }> = [
  { id: 'position', label: 'Expected position', describe: (s) => `P${s.expected_finishing_position.toFixed(2)}` },
  { id: 'win', label: 'Win probability', describe: (s) => pct(s.win_probability) },
  { id: 'podium', label: 'Podium probability', describe: (s) => pct(s.podium_probability) },
  { id: 'top5', label: 'Top-5 probability', describe: (s) => pct(s.top5_probability) },
  { id: 'time', label: 'Race time', describe: (s) => `${s.mean_race_time_seconds.toFixed(1)}s mean` },
];

const MODALITIES = [
  { tag: 'Simulated', color: 'var(--blue)', text: 'Synthetic rollouts governed by degradation, pit-loss and traffic models.' },
  { tag: 'Assumed', color: 'var(--yellow)', text: 'Fuel burn-off 1.75 kg/lap at 0.033 s/kg — unobserved in public timing.' },
  { tag: 'Estimated', color: 'var(--purple)', text: 'Service time N(2.45s, 0.35s), pit transit loss, SC delta discount (~50%).' },
  { tag: 'Observed', color: 'var(--green)', text: 'Official grid, track length, lap counts and classification logs.' },
  { tag: 'Configured', color: 'var(--accent-2)', text: 'Iteration count, master seed and candidate tactics (left panel).' },
];

export default function SimulationPage() {
  const [selectedEventId, setSelectedEventId] = useState('abu_dhabi_2024');
  const [circuits, setCircuits] = useState<SimulationCircuit[]>([]);
  const [targetDriverId, setTargetDriverId] = useState('norris');
  const [trackCondition, setTrackCondition] = useState('DRY');
  const [iterations, setIterations] = useState(100);
  const [randomSeed, setRandomSeed] = useState(42);

  const [running, setRunning] = useState<null | 'counterfactual' | 'simulation'>(null);
  const [error, setError] = useState<string | null>(null);

  const [simRunResult, setSimRunResult] = useState<SimulationRunResult | null>(null);
  const [cfResult, setCfResult] = useState<CounterfactualComparisonReport | null>(null);
  const [activeTab, setActiveTab] = useState<Tab>('counterfactual');
  const [objective, setObjective] = useState<Objective>('position');

  useEffect(() => {
    apexApi
      .getSimulationCircuits()
      .then(setCircuits)
      .catch((err) => console.warn('Backend circuits fetch failed, using preset data:', err));
  }, []);

  const currentEvent = PRESET_EVENTS.find((e) => e.id === selectedEventId) || PRESET_EVENTS[0];
  const circuit = circuits.find((c) => c.circuit_id === currentEvent.circuitId);

  const pollJobUntilDone = async (jobId: string): Promise<any> => {
    for (let i = 0; i < 120; i++) {
      await new Promise((r) => setTimeout(r, 600));
      const status = await apexApi.getSimulationJob(jobId);
      if (status.status === 'COMPLETED') {
        return status.result;
      }
      if (status.status === 'FAILED') {
        throw new Error(status.error || 'Simulation job failed');
      }
    }
    throw new Error('Simulation job polling timed out');
  };

  const runCounterfactual = async () => {
    try {
      setRunning('counterfactual');
      setError(null);
      setActiveTab('counterfactual');
      const response = await apexApi.runCounterfactualStrategy({
        season: currentEvent.season,
        round_num: currentEvent.roundNum,
        target_driver_id: targetDriverId,
        n_iterations: iterations,
        master_seed: randomSeed,
        track_condition: trackCondition,
      });
      if (response && (response as any).status === 'PENDING' && (response as any).job_id) {
        const result = await pollJobUntilDone((response as any).job_id);
        setCfResult(result);
      } else {
        setCfResult(response);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Counterfactual analysis failed');
    } finally {
      setRunning(null);
    }
  };

  const runField = async () => {
    try {
      setRunning('simulation');
      setError(null);
      setActiveTab('simulation');
      const response = await apexApi.runSimulation({
        season: currentEvent.season,
        round_num: currentEvent.roundNum,
        n_iterations: iterations,
        master_seed: randomSeed,
        track_condition: trackCondition,
      });
      if (response && (response as any).status === 'PENDING' && (response as any).job_id) {
        const result = await pollJobUntilDone((response as any).job_id);
        setSimRunResult(result);
      } else {
        setSimRunResult(response);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Simulation execution failed');
    } finally {
      setRunning(null);
    }
  };

  const ranked = useMemo(() => {
    if (!cfResult) return [];
    return [...cfResult.evaluated_strategies].sort((a, b) => {
      if (objective === 'win') return b.win_probability - a.win_probability;
      if (objective === 'podium') return b.podium_probability - a.podium_probability;
      if (objective === 'top5') return b.top5_probability - a.top5_probability;
      if (objective === 'time') return a.mean_race_time_seconds - b.mean_race_time_seconds;
      return a.expected_finishing_position - b.expected_finishing_position;
    });
  }, [cfResult, objective]);

  const objectiveDef = OBJECTIVES.find((o) => o.id === objective)!;
  const best = ranked[0];

  return (
    <main className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow accent">Strategy & race simulator</div>
          <h1 className="h1">Counterfactual strategy lab</h1>
          <p className="lede">
            Paired Monte Carlo rollouts with common random numbers — so differences between strategies reflect the
            strategy, not the dice.
          </p>
        </div>
        <span className="badge blue">HYP-STRAT-001 · Supported under simulation conditions</span>
      </div>

      <div className="sim-modalities">
        {MODALITIES.map((m) => (
          <div key={m.tag} className="sim-modality">
            <span className="sim-modality-tag" style={{ color: m.color }}>
              <i style={{ background: m.color }} />
              {m.tag}
            </span>
            <p>{m.text}</p>
          </div>
        ))}
      </div>

      <div className="sim-grid">
        {/* ---------------- Setup ---------------- */}
        <aside className="panel sim-setup">
          <div className="panel-head">
            <span className="panel-title">Setup</span>
          </div>
          <div className="panel-body stack">
            <div className="field">
              <label className="label" htmlFor="sim-event">
                Historical Event Preset (2024 Season)
              </label>
              <select
                id="sim-event"
                className="select"
                value={selectedEventId}
                onChange={(e) => {
                  setSelectedEventId(e.target.value);
                  const ev = PRESET_EVENTS.find((x) => x.id === e.target.value);
                  if (ev) setTargetDriverId(ev.baselineDriver);
                }}
              >
                {PRESET_EVENTS.map((evt) => (
                  <option key={evt.id} value={evt.id}>
                    {evt.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="sim-circuit mono">
              <div>
                <span className="dim">Laps</span>
                <b>{circuit?.total_laps ?? currentEvent.defaultLaps}</b>
              </div>
              <div>
                <span className="dim">Pit loss</span>
                <b>{circuit ? `${circuit.pit_transit_loss_seconds.toFixed(1)}s` : '—'}</b>
              </div>
              <div>
                <span className="dim">SC hazard</span>
                <b>{circuit ? circuit.safety_car_hazard_rate.toFixed(3) : '—'}</b>
              </div>
              <div>
                <span className="dim">Overtake idx</span>
                <b>{circuit ? circuit.overtaking_difficulty_index.toFixed(2) : '—'}</b>
              </div>
            </div>

            <div className="field">
              <label className="label" htmlFor="sim-driver">
                Target Driver Preset
              </label>
              <select id="sim-driver" className="select" value={targetDriverId} onChange={(e) => setTargetDriverId(e.target.value)}>
                {PRESET_DRIVERS.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} — {d.team}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <span className="label">Track condition</span>
              <div className="seg sans" style={{ width: '100%' }}>
                {[
                  { v: 'DRY', l: 'Dry' },
                  { v: 'DAMP', l: 'Damp' },
                  { v: 'WET', l: 'Wet' },
                ].map((o) => (
                  <button
                    key={o.v}
                    style={{ flex: 1 }}
                    className={trackCondition === o.v ? 'active' : undefined}
                    onClick={() => setTrackCondition(o.v)}
                  >
                    {o.l}
                  </button>
                ))}
              </div>
            </div>

            <div className="sim-two">
              <div className="field">
                <label className="label" htmlFor="sim-iter">
                  Iterations
                </label>
                <select id="sim-iter" className="select mono" value={iterations} onChange={(e) => setIterations(parseInt(e.target.value))}>
                  <option value={50}>50 · fast</option>
                  <option value={100}>100 · standard</option>
                  <option value={250}>250 · precise</option>
                  <option value={500}>500 · high-res</option>
                </select>
              </div>
              <div className="field">
                <label className="label" htmlFor="sim-seed">
                  Seed
                </label>
                <input
                  id="sim-seed"
                  type="number"
                  className="input mono"
                  value={randomSeed}
                  onChange={(e) => setRandomSeed(parseInt(e.target.value) || 42)}
                />
              </div>
            </div>

            <div className="stack" style={{ gap: 8, marginTop: 4 }}>
              <button className="btn primary block" style={{ height: 40 }} onClick={runCounterfactual} disabled={running !== null}>
                {running === 'counterfactual' ? (
                  <>
                    <span className="spinner" style={{ width: 14, height: 14, borderTopColor: '#fff' }} /> Simulating…
                  </>
                ) : (
                  'Compare strategies'
                )}
              </button>
              <button className="btn block" onClick={runField} disabled={running !== null}>
                {running === 'simulation' ? (
                  <>
                    <span className="spinner" style={{ width: 14, height: 14 }} /> Simulating field…
                  </>
                ) : (
                  'Full-field Monte Carlo'
                )}
              </button>
            </div>

            {error && (
              <div className="alert">
                <b>Run failed.</b> {error}
              </div>
            )}
          </div>
        </aside>

        {/* ---------------- Output ---------------- */}
        <section className="stack" style={{ minWidth: 0 }}>
          <div className="tabs" role="tablist">
            <button role="tab" className={activeTab === 'counterfactual' ? 'active' : undefined} onClick={() => setActiveTab('counterfactual')}>
              Strategy comparison
            </button>
            <button role="tab" className={activeTab === 'paired' ? 'active' : undefined} onClick={() => setActiveTab('paired')}>
              Paired differences
            </button>
            <button role="tab" className={activeTab === 'simulation' ? 'active' : undefined} onClick={() => setActiveTab('simulation')}>
              Field distribution
            </button>
          </div>

          {/* ---- Strategy comparison ---- */}
          {activeTab === 'counterfactual' &&
            (running === 'counterfactual' ? (
              <Loading label={`Running ${iterations} paired rollouts…`} />
            ) : cfResult ? (
              <>
                <div className="kpis">
                  <div className="kpi">
                    <div className="kpi-label">Driver</div>
                    <div className="kpi-value" style={{ fontSize: 18 }}>
                      {cfResult.target_driver_name}
                    </div>
                    <div className="kpi-sub">Starts P{cfResult.starting_grid}</div>
                  </div>
                  <div className="kpi">
                    <div className="kpi-label">Best for {objectiveDef.label.toLowerCase()}</div>
                    <div className="kpi-value" style={{ fontSize: 18, color: 'var(--blue)' }}>
                      {best?.strategy_name ?? '—'}
                    </div>
                    <div className="kpi-sub mono">{best ? objectiveDef.describe(best) : ''}</div>
                  </div>
                  <div className="kpi">
                    <div className="kpi-label">Paired rollouts</div>
                    <div className="kpi-value mono">{cfResult.n_simulations}</div>
                    <div className="kpi-sub mono">seed {cfResult.master_seed}</div>
                  </div>
                  {cfResult.measured_mean_variance_reduction_percent !== undefined && (
                    <div className="kpi">
                      <div className="kpi-label">CRN variance reduction</div>
                      <div className="kpi-value mono" style={{ color: 'var(--green)' }}>
                        {cfResult.measured_mean_variance_reduction_percent.toFixed(1)}%
                      </div>
                      <div className="kpi-sub">mean across pairs</div>
                    </div>
                  )}
                </div>

                <div className="panel">
                  <div className="panel-head" style={{ flexWrap: 'wrap' }}>
                    <span className="panel-title">Rank strategies by</span>
                    <div className="seg sans" style={{ flexWrap: 'wrap' }}>
                      {OBJECTIVES.map((o) => (
                        <button key={o.id} className={objective === o.id ? 'active' : undefined} onClick={() => setObjective(o.id)}>
                          {o.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th className="num">#</th>
                          <th>Strategy</th>
                          <th className="num">Exp. pos</th>
                          <th>Win</th>
                          <th className="num">95% CI</th>
                          <th>Podium</th>
                          <th className="num">Stops</th>
                          <th className="num">Regret</th>
                        </tr>
                      </thead>
                      <tbody>
                        {ranked.map((s, idx) => (
                          <tr key={s.strategy_name} className={idx === 0 ? 'hl' : undefined}>
                            <td className="num dim">{idx + 1}</td>
                            <td>
                              <span className="row" style={{ gap: 8 }}>
                                <span style={{ fontWeight: 650 }}>{s.strategy_name}</span>
                                {idx === 0 && <span className="badge blue">Best</span>}
                              </span>
                            </td>
                            <td className="num" style={{ fontWeight: 700 }}>
                              P{s.expected_finishing_position.toFixed(2)}
                            </td>
                            <td>
                              <ProbCell p={s.win_probability} se={s.win_standard_error} color="var(--blue)" />
                            </td>
                            <td className="num dim" style={{ fontSize: 11.5 }}>
                              {pct(s.win_probability_ci_95[0])}–{pct(s.win_probability_ci_95[1])}
                            </td>
                            <td>
                              <ProbCell p={s.podium_probability} color="var(--green)" />
                            </td>
                            <td className="num">{s.mean_pit_stops.toFixed(1)}</td>
                            <td
                              className="num"
                              style={{
                                fontWeight: 650,
                                color:
                                  s.time_regret_vs_best_seconds > 15
                                    ? 'var(--red)'
                                    : s.time_regret_vs_best_seconds > 0
                                    ? 'var(--amber)'
                                    : 'var(--green)',
                              }}
                            >
                              {s.time_regret_vs_best_seconds > 0 ? `+${s.time_regret_vs_best_seconds.toFixed(2)}s` : '0.00s'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="sim-note">
                  <span className="eyebrow" style={{ color: 'var(--blue)' }}>
                    Research finding
                  </span>
                  <p>{cfResult.scientific_summary}</p>
                </div>
              </>
            ) : (
              <Empty
                title="No strategy comparison yet"
                body="Pick a Grand Prix and driver, then run “Compare strategies” to evaluate candidate tactics with paired rollouts."
              />
            ))}

          {/* ---- Paired differences ---- */}
          {activeTab === 'paired' &&
            (cfResult?.paired_comparisons?.length ? (
              <>
                <div className="panel">
                  <div className="panel-head">
                    <span className="panel-title">Paired comparisons</span>
                    <span className="dim" style={{ fontSize: 12 }}>
                      Negative position difference = A finishes ahead
                    </span>
                  </div>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>A vs B</th>
                          <th className="num">Mean Δ pos</th>
                          <th className="num">95% CI</th>
                          <th>P(A ahead)</th>
                          <th className="num" title="Holm-Bonferroni adjusted or raw paired test">Significance (p)</th>
                          <th className="num">ρ time</th>
                          <th className="num">Var. reduction</th>
                        </tr>
                      </thead>
                      <tbody>
                        {cfResult.paired_comparisons.map((pair, idx) => {
                          const isHolm = pair.p_value_adjusted_holm_bonferroni !== undefined && pair.p_value_adjusted_holm_bonferroni !== null;
                          const p = isHolm ? pair.p_value_adjusted_holm_bonferroni : pair.p_value_paired_test;
                          return (
                            <tr key={idx}>
                              <td>
                                <span style={{ fontWeight: 650 }}>{pair.strategy_a}</span>
                                <span className="dim"> vs </span>
                                <span className="muted">{pair.strategy_b}</span>
                              </td>
                              <td className="num" style={{ fontWeight: 650 }}>
                                {pair.mean_position_difference > 0 ? '+' : ''}
                                {pair.mean_position_difference.toFixed(2)}
                              </td>
                              <td className="num dim" style={{ fontSize: 11.5 }}>
                                [{pair.ci_pos_diff_95[0].toFixed(2)}, {pair.ci_pos_diff_95[1].toFixed(2)}]
                              </td>
                              <td>
                                <ProbCell p={pair.prob_a_finishes_ahead} color="var(--green)" />
                              </td>
                              <td className="num" style={{ color: p !== undefined && p < 0.05 ? 'var(--text)' : 'var(--text-3)' }}>
                                {p === undefined ? '—' : (
                                  <>
                                    <span>{p < 0.001 ? '<0.001' : p.toFixed(4)}</span>{' '}
                                    <span className="dim" style={{ fontSize: 10 }}>{isHolm ? '(Holm)' : '(raw)'}</span>
                                  </>
                                )}
                              </td>
                              <td className="num" style={{ color: 'var(--purple)' }}>
                                {pair.time_correlation.toFixed(3)}
                              </td>
                              <td className="num" style={{ fontWeight: 700, color: 'var(--blue)' }}>
                                {pair.variance_reduction_percent.toFixed(1)}%
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
                <div className="sim-note">
                  <span className="eyebrow" style={{ color: 'var(--blue)' }}>
                    Why common random numbers
                  </span>
                  <p>
                    Weather, safety-car, opponent-pace and failure streams are synchronised across strategies, so paired
                    draws are strongly correlated (ρ ≈ 0.95–1.0). That removes most of the shared noise from the
                    difference between two strategies — typically 70–100% less variance than independent draws.
                  </p>
                </div>
              </>
            ) : (
              <Empty
                title="No paired results"
                body="Run a strategy comparison first — paired differences and variance reduction are computed from it."
              />
            ))}

          {/* ---- Field distribution ---- */}
          {activeTab === 'simulation' &&
            (running === 'simulation' ? (
              <Loading label={`Simulating the full field × ${iterations}…`} />
            ) : simRunResult ? (
              <>
                <div className="kpis">
                  <div className="kpi">
                    <div className="kpi-label">Circuit</div>
                    <div className="kpi-value" style={{ fontSize: 18 }}>
                      {simRunResult.circuit_name}
                    </div>
                    <div className="kpi-sub">{simRunResult.total_laps} laps</div>
                  </div>
                  <div className="kpi">
                    <div className="kpi-label">Most likely winner</div>
                    <div className="kpi-value" style={{ fontSize: 18, color: 'var(--blue)' }}>
                      {simRunResult.most_likely_winner}
                    </div>
                    <div className="kpi-sub mono">{pct(simRunResult.winner_win_probability)} win probability</div>
                  </div>
                  <div className="kpi">
                    <div className="kpi-label">Iterations</div>
                    <div className="kpi-value mono">{simRunResult.n_iterations}</div>
                    <div className="kpi-sub mono">seed {simRunResult.master_seed}</div>
                  </div>
                </div>

                <div className="panel">
                  <div className="panel-head">
                    <span className="panel-title">Finishing distribution</span>
                    <span className="dim" style={{ fontSize: 12 }}>
                      Histogram: P1 → P{simRunResult.candidates.length || 20}
                    </span>
                  </div>
                  <div className="table-wrap">
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Driver</th>
                          <th className="num">Grid</th>
                          <th>Win</th>
                          <th>Podium</th>
                          <th>Top 5</th>
                          <th className="num">Exp. pos</th>
                          <th>Distribution</th>
                          <th className="num">DNF</th>
                        </tr>
                      </thead>
                      <tbody>
                        {simRunResult.candidates.map((row) => (
                          <tr key={row.driver_id}>
                            <td>
                              <span style={{ fontWeight: 650 }}>{row.driver_name}</span>
                              <span className="dim" style={{ fontSize: 12 }}>
                                {' '}
                                · {row.constructor_id}
                              </span>
                            </td>
                            <td className="num dim">P{row.starting_grid}</td>
                            <td>
                              <ProbCell p={row.win_probability} color="var(--blue)" />
                            </td>
                            <td>
                              <ProbCell p={row.podium_probability} color="var(--green)" />
                            </td>
                            <td>
                              <ProbCell p={row.top5_probability} color="var(--purple)" />
                            </td>
                            <td className="num" style={{ fontWeight: 650 }}>
                              P{row.expected_finish_position.toFixed(2)}
                              <span className="dim" style={{ fontWeight: 400 }}>
                                {' '}
                                ±{row.finish_position_std.toFixed(1)}
                              </span>
                            </td>
                            <td>
                              <Histogram dist={row.position_distribution} />
                            </td>
                            <td className="num" style={{ color: row.dnf_probability > 0.1 ? 'var(--red)' : 'var(--text-2)' }}>
                              {pct(row.dnf_probability)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            ) : (
              <Empty title="No field simulation yet" body="Run “Full-field Monte Carlo” to generate finishing distributions across the grid." />
            ))}
        </section>
      </div>
    </main>
  );
}

/* ---------------- small pieces ---------------- */

function pct(v: number) {
  return `${(v * 100).toFixed(1)}%`;
}

function ProbCell({ p, se, color }: { p: number; se?: number; color: string }) {
  return (
    <span className="prob">
      <span className="bar">
        <span style={{ width: `${Math.min(100, p * 100)}%`, background: color }} />
      </span>
      <span className="mono">
        {pct(p)}
        {se ? <span className="dim"> ±{(se * 100).toFixed(1)}</span> : null}
      </span>
    </span>
  );
}

function Histogram({ dist }: { dist: Record<number, number> }) {
  const keys = Object.keys(dist || {}).map(Number).filter((k) => !isNaN(k) && k > 0);
  const n = keys.length > 0 ? Math.max(20, Math.max(...keys)) : 20;
  const vals = Array.from({ length: n }, (_, i) => Number(dist?.[i + 1] ?? (dist as Record<string, number>)?.[String(i + 1)] ?? 0));
  const max = Math.max(...vals, 1e-9);
  return (
    <svg className="hist" width={n * 5} height={22} viewBox={`0 0 ${n * 5} 22`} aria-label={`Finishing position distribution P1 to P${n}`}>
      {vals.map((v, i) => {
        const h = (v / max) * 20;
        return <rect key={i} x={i * 5} y={22 - h} width={4} height={Math.max(h, 0.5)} rx={1} fill={i < 3 ? 'var(--green)' : 'var(--line-3)'} />;
      })}
    </svg>
  );
}

function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      <p>{body}</p>
    </div>
  );
}

function Loading({ label }: { label: string }) {
  return (
    <div className="empty" style={{ borderStyle: 'solid' }}>
      <div className="spinner" />
      <p>{label}</p>
    </div>
  );
}
