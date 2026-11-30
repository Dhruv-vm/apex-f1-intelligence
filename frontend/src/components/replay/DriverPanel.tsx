'use client';

import React, { useMemo } from 'react';
import { ReplayDriver } from '../../types/replay';
import { ReplayModel, StandingRow, Telemetry, fmtGap, teamColor } from '../../lib/replay/engine';

interface DriverPanelProps {
  model: ReplayModel | null;
  driver: ReplayDriver | null;
  standing: StandingRow | null;
  telemetry: Telemetry | null;
  time: number;
  smooth?: boolean;
  onSeek: (t: number) => void;
}

const RPM_MAX = 13000;
const RPM_LEDS = 15;

export function DriverPanel({ model, driver, standing, telemetry, time, smooth = true, onSeek }: DriverPanelProps) {
  if (!driver) {
    return (
      <div className="hud">
        <div className="empty">
          <h3>No driver selected</h3>
          <p>Click a car on the map or a row in the timing tower.</p>
        </div>
      </div>
    );
  }

  const col = teamColor(driver.color);
  const speed = telemetry?.speed;
  const gear = telemetry?.gear;
  const rpm = telemetry?.rpm ?? 0;
  const throttle = clamp(telemetry?.throttle ?? 0);
  const brake = clamp(telemetry?.brake ?? 0);
  const drsOpen = (telemetry?.drs ?? 0) >= 10; // OpenF1: 10/12/14 = flap open
  const litLeds = Math.round((Math.min(rpm, RPM_MAX) / RPM_MAX) * RPM_LEDS);

  return (
    <div className="hud">
      <div className="hud-driver">
        <span className="team-chip" style={{ background: col, height: 40, width: 4 }} />
        <div className="hud-number" style={{ color: col }}>
          {driver.driver_number}
        </div>
        <div style={{ minWidth: 0 }}>
          <div className="hud-name">{driver.name}</div>
          <div className="hud-team">{driver.team}</div>
        </div>
        <div className="hud-pos">
          <div className="p">{standing?.active ? `P${standing.position}` : '—'}</div>
          <div className="g">
            {standing?.active
              ? standing.position === 1
                ? 'Leader'
                : `${fmtGap(standing.gapToLeader)} to P1`
              : 'No data'}
          </div>
        </div>
      </div>

      <div>
        <div className="hud-grid">
          <div className="hud-cell">
            <div className="kpi-label">Speed</div>
            <div className="v">
              {speed ?? '—'}
              <span className="u">km/h</span>
            </div>
          </div>
          <div className="hud-cell">
            <div className="kpi-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span>Gear</span>
              <span className="mono" style={{ letterSpacing: 0, textTransform: 'none' }}>
                {rpm ? `${rpm.toLocaleString()} rpm` : ''}
              </span>
            </div>
            <div className="v">{gear == null ? '—' : gear === 0 ? 'N' : gear}</div>
          </div>
        </div>
        <div className="rpm" aria-label={`Engine ${rpm} rpm`}>
          {Array.from({ length: RPM_LEDS }).map((_, i) => (
            <i
              key={i}
              style={{
                background:
                  i < litLeds ? (i < 5 ? 'var(--green)' : i < 10 ? 'var(--red)' : 'var(--purple)') : undefined,
              }}
            />
          ))}
        </div>
      </div>

      <div className="row" style={{ gap: 12, alignItems: 'stretch' }}>
        <div className="pedals grow">
          <Pedal label="Throttle" value={throttle} color="var(--green)" />
          <Pedal label="Brake" value={brake} color="var(--red)" />
        </div>
        <div className={`drs${drsOpen ? ' on' : ''}`} style={{ alignSelf: 'flex-end' }}>
          DRS
        </div>
      </div>

      <Traces model={model} num={driver.driver_number} time={time} color={col} smooth={smooth} onSeek={onSeek} />
    </div>
  );
}

function Pedal({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="pedal">
      <div className="pedal-head">
        <span>{label.toUpperCase()}</span>
        <b>{Math.round(value)}%</b>
      </div>
      <div className="pedal-track">
        <span style={{ width: `${value}%`, background: color }} />
      </div>
    </div>
  );
}

const W = 300;

function Traces({
  model,
  num,
  time,
  color,
  smooth = true,
  onSeek,
}: {
  model: ReplayModel | null;
  num: number;
  time: number;
  color: string;
  smooth?: boolean;
  onSeek: (t: number) => void;
}) {
  const data = useMemo(() => {
    if (!model) return null;
    const s = model.series(num);
    if (!s || s.t.length < 2) return null;
    const t0 = model.startMs;
    const span = model.endMs - model.startMs || 1;
    let vMax = 0;
    for (let i = 0; i < s.speed.length; i++) if (s.speed[i] > vMax) vMax = s.speed[i];
    vMax = Math.max(100, Math.ceil(vMax / 50) * 50);
    const path = (arr: Float32Array, h: number, max: number) => {
      let d = '';
      let pen = false;
      for (let i = 0; i < arr.length; i++) {
        const v = arr[i];
        if (Number.isNaN(v)) {
          pen = false;
          continue;
        }
        const x = ((s.t[i] - t0) / span) * W;
        const y = h - (Math.min(v, max) / max) * (h - 4) - 2;
        d += `${pen ? 'L' : 'M'}${x.toFixed(1)},${y.toFixed(1)}`;
        pen = true;
      }
      return d;
    };
    return {
      speed: path(s.speed, 90, vMax),
      throttle: path(s.throttle, 54, 100),
      brake: path(s.brake, 54, 100),
      vMax,
      t0,
      span,
    };
  }, [model, num]);

  if (!data) return null;
  const cx = ((time - data.t0) / data.span) * W;
  const clipWidth = Math.max(0, Math.min(W, cx));
  const clipId = `causal-clip-${num}`;

  const seekFrom = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const f = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width));
    onSeek(data.t0 + f * data.span);
  };

  return (
    <>
      <div className="chart">
        <div className="chart-head">
          <span>
            Speed trace{' '}
            <span style={{ fontSize: '10px', color: 'var(--text-3)', fontWeight: 400 }}>
              {smooth ? '(Retrospective)' : '(Strict Causal: t ≤ cursor)'}
            </span>
          </span>
          <span className="mono" style={{ letterSpacing: 0 }}>
            0–{data.vMax} km/h
          </span>
        </div>
        <svg viewBox={`0 0 ${W} 90`} height={90} preserveAspectRatio="none" onClick={seekFrom}>
          <defs>
            {!smooth && (
              <clipPath id={`${clipId}-speed`}>
                <rect x={0} y={0} width={clipWidth} height={90} />
              </clipPath>
            )}
          </defs>
          {[0.25, 0.5, 0.75].map((g) => (
            <line key={g} x1={0} x2={W} y1={90 * g} y2={90 * g} stroke="var(--line)" strokeWidth={1} vectorEffect="non-scaling-stroke" />
          ))}
          <path
            d={data.speed}
            fill="none"
            stroke={color}
            strokeWidth={1.6}
            vectorEffect="non-scaling-stroke"
            clipPath={!smooth ? `url(#${clipId}-speed)` : undefined}
          />
          <line x1={cx} x2={cx} y1={0} y2={90} stroke="#fff" strokeWidth={1} vectorEffect="non-scaling-stroke" opacity={0.8} />
        </svg>
      </div>
      <div className="chart">
        <div className="chart-head">
          <span>
            Inputs{' '}
            <span style={{ fontSize: '10px', color: 'var(--text-3)', fontWeight: 400 }}>
              {smooth ? '(Retrospective)' : '(Strict Causal)'}
            </span>
          </span>
          <span className="legend">
            <span>
              <i style={{ background: 'var(--green)' }} />
              Throttle
            </span>
            <span>
              <i style={{ background: 'var(--red)' }} />
              Brake
            </span>
          </span>
        </div>
        <svg viewBox={`0 0 ${W} 54`} height={54} preserveAspectRatio="none" onClick={seekFrom}>
          <defs>
            {!smooth && (
              <clipPath id={`${clipId}-inputs`}>
                <rect x={0} y={0} width={clipWidth} height={54} />
              </clipPath>
            )}
          </defs>
          <path
            d={data.throttle}
            fill="none"
            stroke="var(--green)"
            strokeWidth={1.4}
            vectorEffect="non-scaling-stroke"
            clipPath={!smooth ? `url(#${clipId}-inputs)` : undefined}
          />
          <path
            d={data.brake}
            fill="none"
            stroke="var(--red)"
            strokeWidth={1.4}
            vectorEffect="non-scaling-stroke"
            clipPath={!smooth ? `url(#${clipId}-inputs)` : undefined}
          />
          <line x1={cx} x2={cx} y1={0} y2={54} stroke="#fff" strokeWidth={1} vectorEffect="non-scaling-stroke" opacity={0.8} />
        </svg>
      </div>
    </>
  );
}

function clamp(v: number) {
  return Math.max(0, Math.min(100, v));
}
