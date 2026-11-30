'use client';

import React, { useRef } from 'react';
import { fmtClock, fmtTimeOfDay } from '../../lib/replay/engine';

export const SPEEDS = [0.25, 0.5, 1, 2, 4];

interface TransportProps {
  playing: boolean;
  time: number;
  startMs: number;
  endMs: number;
  speed: number;
  smooth: boolean;
  onToggle: () => void;
  onSeek: (t: number) => void;
  onStep: (deltaMs: number) => void;
  onSpeed: (s: number) => void;
  onSmooth: (v: boolean) => void;
}

export function Transport({
  playing,
  time,
  startMs,
  endMs,
  speed,
  smooth,
  onToggle,
  onSeek,
  onStep,
  onSpeed,
  onSmooth,
}: TransportProps) {
  const scrubRef = useRef<HTMLDivElement | null>(null);
  const span = Math.max(1, endMs - startMs);
  const frac = Math.min(1, Math.max(0, (time - startMs) / span));

  const seekAt = (clientX: number) => {
    const r = scrubRef.current?.getBoundingClientRect();
    if (!r) return;
    const f = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
    onSeek(startMs + f * span);
  };

  const ticks: number[] = [];
  for (let s = 10_000; s < span; s += 10_000) ticks.push(s / span);

  return (
    <div className="transport">
      <div className="transport-btns">
        <button className="btn icon ghost" onClick={() => onSeek(startMs)} title="Back to start (Home)" aria-label="Back to start">
          <Icon d="M6 5v14M19 5 9 12l10 7z" />
        </button>
        <button className="btn icon ghost" onClick={() => onStep(-5000)} title="Back 5s (Shift+←)" aria-label="Back 5 seconds">
          <Icon d="M11 6 5 12l6 6M19 6l-6 6 6 6" />
        </button>
        <button className="play" onClick={onToggle} aria-label={playing ? 'Pause' : 'Play'} title="Play / pause (Space)">
          {playing ? (
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
              <rect x="3" y="2" width="3.5" height="12" rx="1" fill="#fff" />
              <rect x="9.5" y="2" width="3.5" height="12" rx="1" fill="#fff" />
            </svg>
          ) : (
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
              <path d="M4 2.5v11a.5.5 0 0 0 .77.42l8.5-5.5a.5.5 0 0 0 0-.84l-8.5-5.5A.5.5 0 0 0 4 2.5z" fill="#fff" />
            </svg>
          )}
        </button>
        <button className="btn icon ghost" onClick={() => onStep(5000)} title="Forward 5s (Shift+→)" aria-label="Forward 5 seconds">
          <Icon d="M13 6l6 6-6 6M5 6l6 6-6 6" />
        </button>
      </div>

      <div className="timeline">
        <div className="timeline-meta">
          <span>
            <b>{fmtClock(time - startMs)}</b> / {fmtClock(span)}
          </span>
          <span>{fmtTimeOfDay(time)}</span>
        </div>
        <div
          ref={scrubRef}
          className="scrub"
          role="slider"
          aria-label="Replay position"
          aria-valuemin={0}
          aria-valuemax={Math.round(span / 1000)}
          aria-valuenow={Math.round((time - startMs) / 1000)}
          tabIndex={0}
          onPointerDown={(e) => {
            (e.target as Element).setPointerCapture(e.pointerId);
            seekAt(e.clientX);
          }}
          onPointerMove={(e) => {
            if (e.buttons === 1) seekAt(e.clientX);
          }}
        >
          <div className="scrub-rail">
            <div className="scrub-fill" style={{ width: `${frac * 100}%` }} />
          </div>
          {ticks.map((f) => (
            <span key={f} className="scrub-tick" style={{ left: `${f * 100}%` }} />
          ))}
          <span className="scrub-thumb" style={{ left: `${frac * 100}%` }} />
        </div>
      </div>

      <div className="transport-right">
        <div className="seg" role="group" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button key={s} className={speed === s ? 'active' : undefined} onClick={() => onSpeed(s)}>
              {s}×
            </button>
          ))}
        </div>
        <div className="seg sans" role="group" aria-label="Motion mode">
          <button
            className={smooth ? 'active' : undefined}
            onClick={() => onSmooth(true)}
            title="Interpolate car positions between samples (visual only)"
          >
            Smooth
          </button>
          <button
            className={!smooth ? 'active' : undefined}
            onClick={() => onSmooth(false)}
            title="Show only the last observed sample — strict zero-lookahead"
          >
            Causal
          </button>
        </div>
        <div className="keys" aria-hidden>
          <kbd>Space</kbd>
          <kbd>←</kbd>
          <kbd>→</kbd>
          <kbd>F</kbd>
        </div>
      </div>
    </div>
  );
}

function Icon({ d }: { d: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}
