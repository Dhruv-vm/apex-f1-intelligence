'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './replay.css';
import { apexApi } from '../../lib/api-client';
import { CircuitGeometry, ReplayDriver, ReplayManifest } from '../../types/replay';
import { ReplayModel, loadAllFrames } from '../../lib/replay/engine';
import { TrackCanvas, TrackCanvasHandle, LabelMode } from '../../components/replay/TrackCanvas';
import { TimingTower, GapMode } from '../../components/replay/TimingTower';
import { DriverPanel } from '../../components/replay/DriverPanel';
import { Transport, SPEEDS } from '../../components/replay/Transport';

interface ReplayEvent {
  id: string;
  title: string;
  short: string;
  circuitRef: string;
  sessionId: number;
  session: string;
}

const EVENTS: ReplayEvent[] = [
  {
    id: 'abu-dhabi-2024',
    title: 'Abu Dhabi Grand Prix 2024',
    short: 'Abu Dhabi',
    circuitRef: 'yas_marina',
    sessionId: 9662,
    session: 'Race',
  },
  {
    id: 'british-2024',
    title: 'British Grand Prix 2024',
    short: 'Silverstone',
    circuitRef: 'silverstone',
    sessionId: 9558,
    session: 'Race',
  },
];

const FRAME_INTERVAL_MS = 250;
const UI_TICK_MS = 80;

type Phase = 'idle' | 'meta' | 'frames' | 'ready' | 'error';

export default function ReplayPage() {
  const [eventId, setEventId] = useState(EVENTS[0].id);
  const event = EVENTS.find((e) => e.id === eventId) ?? EVENTS[0];

  const [geometry, setGeometry] = useState<CircuitGeometry | null>(null);
  const [manifest, setManifest] = useState<ReplayManifest | null>(null);
  const [model, setModel] = useState<ReplayModel | null>(null);
  const [phase, setPhase] = useState<Phase>('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [smooth, setSmooth] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const [labels, setLabels] = useState<LabelMode>('all');
  const [trails, setTrails] = useState(true);
  const [follow, setFollow] = useState(false);
  const [gapMode, setGapMode] = useState<GapMode>('interval');

  // Replay clock lives in a ref (read by the canvas every animation frame);
  // React state is only updated at UI_TICK_MS for the tower / HUD.
  const timeRef = useRef(0);
  const [uiTime, setUiTime] = useState(0);
  const canvasApi = useRef<TrackCanvasHandle | null>(null);

  /* ---------------- Loading ---------------- */

  useEffect(() => {
    const signal = { cancelled: false };
    setPlaying(false);
    setModel(null);
    setGeometry(null);
    setManifest(null);
    setError(null);
    setProgress(0);
    setPhase('meta');

    (async () => {
      try {
        const [geom, man] = await Promise.all([
          apexApi.getCircuitGeometry(event.circuitRef),
          apexApi.getReplayManifest(event.sessionId),
        ]);
        if (signal.cancelled) return;
        setGeometry(geom);
        setManifest(man);
        timeRef.current = man.start_epoch_ms;
        setUiTime(man.start_epoch_ms);
        setPhase('frames');

        const frames = await loadAllFrames(man, FRAME_INTERVAL_MS, (f) => setProgress(f), signal);
        if (signal.cancelled) return;
        const m = new ReplayModel(frames, geom, man);
        setModel(m);

        // Default selection: the race leader at the first frame.
        const first = m.standingsAt(man.start_epoch_ms, false).find((r) => r.active);
        setSelected((prev) =>
          prev !== null && man.drivers.some((d) => d.driver_number === prev)
            ? prev
            : first?.driver_number ?? man.drivers[0]?.driver_number ?? null
        );
        setPhase('ready');
      } catch (err) {
        if (signal.cancelled) return;
        console.error('Replay load failed', err);
        setError(err instanceof Error ? err.message : 'Unknown error loading replay');
        setPhase('error');
      }
    })();

    return () => {
      signal.cancelled = true;
    };
  }, [event.circuitRef, event.sessionId, reloadKey]);

  /* ---------------- Clock ---------------- */

  const startMs = manifest?.start_epoch_ms ?? 0;
  const endMs = manifest?.end_epoch_ms ?? 0;

  const seek = useCallback(
    (t: number) => {
      if (!manifest) return;
      const c = Math.max(manifest.start_epoch_ms, Math.min(manifest.end_epoch_ms, t));
      timeRef.current = c;
      setUiTime(c);
    },
    [manifest]
  );

  useEffect(() => {
    if (!playing || !manifest) return;
    let raf = 0;
    let last: number | null = null;
    let lastUi = 0;
    const tick = (now: number) => {
      if (last === null) last = now;
      const dt = Math.min(100, now - last) * speed; // clamp to avoid jumps after tab switch
      last = now;
      let t = timeRef.current + dt;
      if (t >= manifest.end_epoch_ms) {
        t = manifest.end_epoch_ms;
        timeRef.current = t;
        setUiTime(t);
        setPlaying(false);
        return;
      }
      timeRef.current = t;
      if (now - lastUi >= UI_TICK_MS) {
        lastUi = now;
        setUiTime(t);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, manifest]);

  const togglePlay = useCallback(() => {
    if (!manifest || phase !== 'ready') return;
    if (!playing && timeRef.current >= manifest.end_epoch_ms) seek(manifest.start_epoch_ms);
    setPlaying((p) => !p);
  }, [manifest, phase, playing, seek]);

  /* ---------------- Keyboard ---------------- */

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        seek(timeRef.current - (e.shiftKey ? 5000 : 1000));
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        seek(timeRef.current + (e.shiftKey ? 5000 : 1000));
      } else if (e.key === 'Home') {
        seek(startMs);
      } else if (e.key === 'f' || e.key === 'F') {
        setFollow((f) => !f);
      } else if (e.key === 'l' || e.key === 'L') {
        setLabels((l) => (l === 'all' ? 'selected' : 'all'));
      } else if (e.key === ']') {
        setSpeed((s) => SPEEDS[Math.min(SPEEDS.length - 1, SPEEDS.indexOf(s) + 1)] ?? s);
      } else if (e.key === '[') {
        setSpeed((s) => SPEEDS[Math.max(0, SPEEDS.indexOf(s) - 1)] ?? s);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, seek, startMs]);

  /* ---------------- Derived ---------------- */

  const drivers = useMemo<Record<number, ReplayDriver>>(() => {
    const map: Record<number, ReplayDriver> = {};
    manifest?.drivers.forEach((d) => (map[d.driver_number] = d));
    return map;
  }, [manifest]);

  const standings = useMemo(() => (model ? model.standingsAt(uiTime, smooth) : []), [model, uiTime, smooth]);
  const leaderLap = standings[0]?.active ? standings[0].lap : null;
  const selectedStanding = standings.find((r) => r.driver_number === selected) ?? null;
  const selectedTelemetry = model && selected !== null ? model.telemetryAt(selected, uiTime) : null;
  const activeCount = standings.filter((r) => r.active).length;

  const coverageLabel =
    manifest?.coverage_type === 'OPENING_LAP_REPLAY_WINDOW' ? 'Opening lap' : manifest?.coverage_type?.replace(/_/g, ' ').toLowerCase();

  /* ---------------- Render ---------------- */

  return (
    <div className="rp">
      <div className="rp-head">
        <div className="rp-title">
          <div className="row" style={{ gap: 8 }}>
            <span className="dot archive" />
            <span className="eyebrow" style={{ color: 'var(--blue)' }}>Historical archive replay</span>
          </div>
          <h1>{event.title}</h1>
          <div className="sub">
            {manifest?.circuit_name ?? '—'} · {event.session}
            <span className="badge" style={{ marginLeft: 6, background: 'var(--surface-3)', color: 'var(--text-2)' }}>
              Opening-Lap Replay Window (Historical Archive)
            </span>
            {manifest ? ` · ${manifest.driver_count} cars · ${manifest.sample_rate_hz} Hz` : ''}
          </div>
        </div>
        <div className="spacer" />
        <div className="rp-events" role="tablist" aria-label="Replay session">
          {EVENTS.map((e) => (
            <button
              key={e.id}
              role="tab"
              aria-selected={e.id === eventId}
              className={`rp-event${e.id === eventId ? ' active' : ''}`}
              onClick={() => setEventId(e.id)}
            >
              <span className="e-name">{e.short}</span>
              <span className="e-meta">
                2024 · {e.session} · #{e.sessionId}
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="rp-main">
        {/* Timing tower */}
        <section className="rp-col tower-col" aria-label="Timing tower">
          <div className="rp-col-head">
            <span className="tower-lap">
              {leaderLap !== null ? (
                <>
                  <span>LAP </span>
                  {leaderLap}
                </>
              ) : (
                <span>TIMING</span>
              )}
            </span>
            <div className="seg sans">
              <button className={gapMode === 'interval' ? 'active' : undefined} onClick={() => setGapMode('interval')}>
                Interval
              </button>
              <button className={gapMode === 'leader' ? 'active' : undefined} onClick={() => setGapMode('leader')}>
                Leader
              </button>
            </div>
          </div>
          <div className="rp-col-body">
            {phase === 'ready' ? (
              <TimingTower rows={standings} drivers={drivers} selected={selected} onSelect={setSelected} mode={gapMode} />
            ) : (
              <TowerSkeleton />
            )}
          </div>
        </section>

        {/* Circuit */}
        <section className="rp-col stage-col" aria-label="Circuit map">
          <div style={{ position: 'relative', flex: 1, minHeight: 0, display: 'flex' }}>
            <TrackCanvas
              ref={canvasApi}
              model={model}
              geometry={geometry}
              drivers={drivers}
              timeRef={timeRef}
              smooth={smooth}
              selected={selected}
              onSelect={setSelected}
              labels={labels}
              trails={trails}
              follow={follow}
            />

            {geometry && (
              <div className="stage-chip stage-tl">
                <b>{geometry.name}</b>
                <span className="mono dim">{(geometry.length_meters / 1000).toFixed(3)} km</span>
                {geometry.corners_count ? <span className="mono dim">{geometry.corners_count} turns</span> : null}
                {geometry.validation_status && <span className="badge green">{geometry.validation_status}</span>}
              </div>
            )}

            <div className="stage-chip stage-tr" role="toolbar" aria-label="Map view">
              <button className="btn" onClick={() => canvasApi.current?.zoomBy(1.3)} aria-label="Zoom in" title="Zoom in (scroll)">
                +
              </button>
              <button className="btn" onClick={() => canvasApi.current?.zoomBy(1 / 1.3)} aria-label="Zoom out" title="Zoom out">
                −
              </button>
              <button className="btn" onClick={() => canvasApi.current?.reset()} title="Fit track (double-click map)">
                Fit
              </button>
              <span className="sep" />
              <button className={`btn${follow ? ' on' : ''}`} onClick={() => setFollow((f) => !f)} title="Follow selected car (F)">
                Follow
              </button>
              <button
                className={`btn${labels === 'all' ? ' on' : ''}`}
                onClick={() => setLabels((l) => (l === 'all' ? 'selected' : 'all'))}
                title="Show all driver labels (L)"
              >
                Labels
              </button>
              <button className={`btn${trails ? ' on' : ''}`} onClick={() => setTrails((v) => !v)} title="Show trails">
                Trails
              </button>
            </div>

            {phase === 'ready' && (
              <div className="stage-chip stage-bl">
                <span className="mono">{activeCount} cars on track</span>
                <span>·</span>
                <span>{smooth ? 'Interpolated motion' : 'Causal samples only'}</span>
                <span>·</span>
                <span>Scroll to zoom, drag to pan</span>
              </div>
            )}

            {phase !== 'ready' && (
              <div className="stage-overlay">
                {phase === 'error' ? (
                  <div className="box" style={{ maxWidth: 440, textAlign: 'center' }}>
                    <div className="alert">
                      <b>Couldn’t load this replay.</b>
                      <div style={{ marginTop: 4, wordBreak: 'break-word' }}>{error}</div>
                    </div>
                    <span className="dim" style={{ fontSize: 12 }}>Check that the backend is running on :8000.</span>
                    <button className="btn" onClick={() => setReloadKey((k) => k + 1)}>
                      Retry
                    </button>
                  </div>
                ) : (
                  <div className="box">
                    <div className="spinner" />
                    <span>{phase === 'meta' ? 'Loading circuit & session…' : 'Loading telemetry frames…'}</span>
                    <div className="progress">
                      <span style={{ width: `${phase === 'meta' ? 8 : 10 + progress * 90}%` }} />
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Driver */}
        <section className="rp-col hud-col" aria-label="Driver telemetry">
          <div className="rp-col-head">
            <span className="panel-title">Driver telemetry</span>
            {manifest && (
              <select
                className="select"
                style={{ width: 150, height: 28, fontSize: 12 }}
                value={selected ?? ''}
                onChange={(e) => setSelected(Number(e.target.value))}
                aria-label="Select driver"
              >
                {manifest.drivers
                  .slice()
                  .sort((a, b) => a.code.localeCompare(b.code))
                  .map((d) => (
                    <option key={d.driver_number} value={d.driver_number}>
                      {d.code} · #{d.driver_number}
                    </option>
                  ))}
              </select>
            )}
          </div>
          <div className="rp-col-body">
            <DriverPanel
              model={model}
              driver={selected !== null ? drivers[selected] ?? null : null}
              standing={selectedStanding}
              telemetry={selectedTelemetry}
              time={uiTime}
              smooth={smooth}
              onSeek={seek}
            />
          </div>
        </section>
      </div>

      <Transport
        playing={playing}
        time={uiTime}
        startMs={startMs}
        endMs={endMs}
        speed={speed}
        smooth={smooth}
        onToggle={togglePlay}
        onSeek={seek}
        onStep={(d) => seek(timeRef.current + d)}
        onSpeed={setSpeed}
        onSmooth={setSmooth}
      />
    </div>
  );
}

function TowerSkeleton() {
  return (
    <div style={{ padding: '6px 12px' }}>
      {Array.from({ length: 12 }).map((_, i) => (
        <div key={i} className="row" style={{ height: 34 }}>
          <div className="skeleton" style={{ width: 16, height: 10 }} />
          <div className="skeleton" style={{ width: 36, height: 10 }} />
          <div className="skeleton grow" style={{ height: 10, opacity: 0.6 }} />
          <div className="skeleton" style={{ width: 48, height: 10 }} />
        </div>
      ))}
    </div>
  );
}
