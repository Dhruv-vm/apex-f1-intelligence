'use client';

import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { CircuitGeometry, Point2D, ReplayDriver } from '../../types/replay';
import { ReplayModel, teamColor } from '../../lib/replay/engine';

export type LabelMode = 'all' | 'selected';

export interface TrackCanvasHandle {
  zoomBy: (factor: number) => void;
  reset: () => void;
}

interface TrackCanvasProps {
  model: ReplayModel | null;
  geometry: CircuitGeometry | null;
  drivers: Record<number, ReplayDriver>;
  /** Read the current replay time without causing React re-renders. */
  timeRef: React.MutableRefObject<number>;
  smooth: boolean;
  selected: number | null;
  onSelect: (n: number) => void;
  labels: LabelMode;
  trails: boolean;
  follow: boolean;
}

interface View {
  zoom: number;
  panX: number;
  panY: number;
}

const ZOOM_MIN = 0.6;
const ZOOM_MAX = 8;

export const TrackCanvas = forwardRef<TrackCanvasHandle, TrackCanvasProps>(function TrackCanvas({
  model,
  geometry,
  drivers,
  timeRef,
  smooth,
  selected,
  onSelect,
  labels,
  trails,
  follow,
}, ref) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ w: 0, h: 0, dpr: 1 });
  const viewRef = useRef<View>({ zoom: 1, panX: 0, panY: 0 });
  const camRef = useRef<Point2D | null>(null);
  const hoverRef = useRef<number | null>(null);
  const carPxRef = useRef<Array<{ n: number; x: number; y: number }>>([]);
  const dragRef = useRef<{ x: number; y: number; moved: boolean; id: number } | null>(null);
  const [cursor, setCursor] = useState('grab');

  useImperativeHandle(ref, () => ({
    zoomBy: (factor: number) => {
      const v = viewRef.current;
      const nz = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom * factor));
      const k = nz / v.zoom;
      viewRef.current = { zoom: nz, panX: v.panX * k, panY: v.panY * k };
    },
    reset: () => {
      viewRef.current = { zoom: propsRef.current.follow ? 3 : 1, panX: 0, panY: 0 };
    },
  }));

  // Latest props for the render loop without restarting it.
  const propsRef = useRef({ model, geometry, drivers, smooth, selected, labels, trails, follow });
  propsRef.current = { model, geometry, drivers, smooth, selected, labels, trails, follow };

  // Track bounding box in normalized space, for a tight uniform fit.
  const fitRef = useRef({ cx: 0.5, cy: 0.5, ex: 1, ey: 1 });
  useEffect(() => {
    const pts = geometry?.normalized_centerline;
    if (!pts || pts.length < 2) return;
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    fitRef.current = { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, ex: maxX - minX || 1, ey: maxY - minY || 1 };
    viewRef.current = { zoom: 1, panX: 0, panY: 0 };
    camRef.current = null;
  }, [geometry]);

  // When follow is toggled on, zoom in; when off, return to the full-track view.
  useEffect(() => {
    viewRef.current = follow ? { zoom: 3, panX: 0, panY: 0 } : { zoom: 1, panX: 0, panY: 0 };
    camRef.current = null;
  }, [follow]);

  // Resize handling
  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ro = new ResizeObserver(() => {
      const r = wrap.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      sizeRef.current = { w: r.width, h: r.height, dpr };
      canvas.width = Math.max(1, Math.round(r.width * dpr));
      canvas.height = Math.max(1, Math.round(r.height * dpr));
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  /** Base scale (px per normalized unit) and the current camera centre. */
  const transform = useCallback(() => {
    const { w, h } = sizeRef.current;
    const f = fitRef.current;
    const pad = Math.max(48, Math.min(w, h) * 0.08);
    const base = Math.min((w - pad * 2) / f.ex, (h - pad * 2) / f.ey);
    const v = viewRef.current;
    const cam = camRef.current ?? { x: f.cx, y: f.cy };
    const s = base * v.zoom;
    const toPx = (x: number, y: number) => ({
      x: w / 2 + (x - cam.x) * s + v.panX,
      y: h / 2 - (y - cam.y) * s + v.panY,
    });
    return { s, base, toPx, cam };
  }, []);

  // Render loop
  useEffect(() => {
    let raf = 0;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    const draw = () => {
      raf = requestAnimationFrame(draw);
      const { w, h, dpr } = sizeRef.current;
      if (w === 0 || h === 0) return;
      const p = propsRef.current;
      const t = timeRef.current;

      // Camera follow (smoothed)
      const f = fitRef.current;
      if (p.follow && p.selected !== null && p.model) {
        const target = p.model.positionAt(p.selected, t, p.smooth);
        if (target) {
          const c = camRef.current ?? target;
          camRef.current = { x: c.x + (target.x - c.x) * 0.18, y: c.y + (target.y - c.y) * 0.18 };
        }
      } else {
        camRef.current = { x: f.cx, y: f.cy };
      }

      const { s, base, toPx } = transform();

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      // Dot grid
      const gridStep = 28;
      ctx.fillStyle = 'rgba(255,255,255,0.035)';
      for (let gx = (w / 2) % gridStep; gx < w; gx += gridStep)
        for (let gy = (h / 2) % gridStep; gy < h; gy += gridStep) ctx.fillRect(gx, gy, 1, 1);

      const pts = p.geometry?.normalized_centerline;
      if (!pts || pts.length < 2) return;

      // ---- Track ribbon
      const trackW = Math.max(7, Math.min(26, base * 0.016 * Math.sqrt(viewRef.current.zoom)));
      ctx.beginPath();
      pts.forEach((pt, i) => {
        const q = toPx(pt.x, pt.y);
        if (i === 0) ctx.moveTo(q.x, q.y);
        else ctx.lineTo(q.x, q.y);
      });
      ctx.closePath();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = 'rgba(255,255,255,0.04)';
      ctx.lineWidth = trackW + 14;
      ctx.stroke();
      ctx.strokeStyle = '#2a303c';
      ctx.lineWidth = trackW + 3;
      ctx.stroke();
      ctx.strokeStyle = '#151922';
      ctx.lineWidth = trackW;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      ctx.setLineDash([6, 8]);
      ctx.stroke();
      ctx.setLineDash([]);

      const track = p.model?.track ?? null;

      // ---- Sector boundaries
      p.geometry?.sectors?.forEach((sec) => {
        // The final sector boundary is the finish line — drawn separately below.
        if (sec.distance_pct >= 99.5) return;
        const q = toPx(sec.point.x, sec.point.y);
        drawTick(ctx, track, sec.point, toPx, trackW + 6, '#f5b301', 2);
        pill(ctx, `S${sec.sector}`, q.x + trackW * 0.6 + 6, q.y - trackW * 0.6 - 6, '#f5b301', 'rgba(245,179,1,0.12)');
      });

      // ---- Corner numbers
      if (p.geometry?.corners && s / base > 0.9) {
        ctx.font = '600 10px ' + monoFont();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(160,168,184,0.55)';
        for (const c of p.geometry.corners) {
          const q = toPx(c.point.x, c.point.y);
          ctx.fillText(String(c.number), q.x, q.y - trackW - 6);
        }
      }

      // ---- Start / finish (checkered)
      if (p.geometry?.start_finish) {
        drawCheckered(ctx, track, p.geometry.start_finish, toPx, trackW + 8);
      }

      // ---- Cars
      if (!p.model) return;
      const nums = Array.from(p.model.drivers.keys());
      const placed: Array<{ n: number; x: number; y: number }> = [];
      for (const n of nums) {
        const pos = p.model.positionAt(n, t, p.smooth);
        if (!pos) continue;
        const q = toPx(pos.x, pos.y);
        placed.push({ n, x: q.x, y: q.y });
      }
      carPxRef.current = placed;

      // Trails
      if (p.trails) {
        for (const c of placed) {
          const isSel = c.n === p.selected;
          const trail = p.model.trail(c.n, t, isSel ? 3500 : 1400);
          if (trail.length < 2) continue;
          const col = teamColor(p.drivers[c.n]?.color);
          for (let i = 1; i < trail.length; i++) {
            const a = toPx(trail[i - 1].x, trail[i - 1].y);
            const b = i === trail.length - 1 ? { x: c.x, y: c.y } : toPx(trail[i].x, trail[i].y);
            ctx.strokeStyle = hexA(col, (i / trail.length) * (isSel ? 0.85 : 0.45));
            ctx.lineWidth = isSel ? 3 : 2;
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.lineTo(b.x, b.y);
            ctx.stroke();
          }
          // join last keyframe to the interpolated car position
          const last = toPx(trail[trail.length - 1].x, trail[trail.length - 1].y);
          ctx.strokeStyle = hexA(col, isSel ? 0.85 : 0.45);
          ctx.beginPath();
          ctx.moveTo(last.x, last.y);
          ctx.lineTo(c.x, c.y);
          ctx.stroke();
        }
      }

      const r = Math.max(5, Math.min(9, trackW * 0.42));
      const order = placed
        .slice()
        .sort((a, b) => Number(a.n === p.selected || a.n === hoverRef.current) - Number(b.n === p.selected || b.n === hoverRef.current));

      // Labels are placed priority-first (selected, hovered, then race order) and skipped on collision.
      const labelBoxes: Array<{ x: number; y: number; w: number; h: number }> = [];
      const collides = (b: { x: number; y: number; w: number; h: number }) =>
        labelBoxes.some((o) => b.x < o.x + o.w && b.x + b.w > o.x && b.y < o.y + o.h && b.y + b.h > o.y);
      const labelQueue: Array<{ c: { n: number; x: number; y: number }; strong: boolean }> = [];

      for (const c of order) {
        const d = p.drivers[c.n];
        const col = teamColor(d?.color);
        const isSel = c.n === p.selected;
        const isHover = c.n === hoverRef.current;

        if (isSel) {
          ctx.beginPath();
          ctx.arc(c.x, c.y, r + 7, 0, Math.PI * 2);
          ctx.fillStyle = hexA(col, 0.18);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(c.x, c.y, r + 3.5, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
        ctx.fillStyle = col;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#07080b';
        ctx.stroke();

        if (p.labels === 'all' || isSel || isHover) labelQueue.push({ c, strong: isSel || isHover });
      }

      labelQueue.sort((a, b) => Number(b.strong) - Number(a.strong));
      for (const { c, strong } of labelQueue) {
        const d = p.drivers[c.n];
        const code = d?.code ?? String(c.n);
        ctx.font = `${strong ? 700 : 600} ${strong ? 11.5 : 10.5}px ${monoFont()}`;
        const w = ctx.measureText(code).width + 12;
        const h = strong ? 19 : 17;
        // Try a few anchor positions around the car before giving up.
        const candidates = [
          { x: c.x + r + 5, y: c.y - r - 4 },
          { x: c.x + r + 5, y: c.y + r + 4 },
          { x: c.x - r - 5 - w, y: c.y - r - 4 },
          { x: c.x - r - 5 - w, y: c.y + r + 4 },
        ];
        for (const pos of candidates) {
          const box = { x: pos.x - 1, y: pos.y - h / 2 - 1, w: w + 2, h: h + 2 };
          if (!strong && collides(box)) continue;
          labelBoxes.push(box);
          label(ctx, code, pos.x, pos.y, teamColor(d?.color), strong);
          break;
        }
      }
    };

    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [timeRef, transform]);

  /* ---------------- Interaction ---------------- */

  const hitTest = (clientX: number, clientY: number): number | null => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best: number | null = null;
    let bestD = 16;
    for (const c of carPxRef.current) {
      const d = Math.hypot(c.x - x, c.y - y);
      if (d < bestD) {
        bestD = d;
        best = c.n;
      }
    }
    return best;
  };

  const onWheel = (e: React.WheelEvent) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return;
    const v = viewRef.current;
    const factor = Math.exp(-e.deltaY * 0.0015);
    const nz = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, v.zoom * factor));
    // Zoom toward the cursor
    const mx = e.clientX - rect.left - rect.width / 2;
    const my = e.clientY - rect.top - rect.height / 2;
    const k = nz / v.zoom;
    viewRef.current = { zoom: nz, panX: mx - (mx - v.panX) * k, panY: my - (my - v.panY) * k };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    (e.target as Element).setPointerCapture(e.pointerId);
    dragRef.current = { x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (d) {
      const dx = e.clientX - d.x;
      const dy = e.clientY - d.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
      if (d.moved) {
        viewRef.current = { ...viewRef.current, panX: viewRef.current.panX + dx, panY: viewRef.current.panY + dy };
        d.x = e.clientX;
        d.y = e.clientY;
        setCursor('grabbing');
      }
      return;
    }
    const hit = hitTest(e.clientX, e.clientY);
    hoverRef.current = hit;
    setCursor(hit !== null ? 'pointer' : 'grab');
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    setCursor('grab');
    if (d && !d.moved) {
      const hit = hitTest(e.clientX, e.clientY);
      if (hit !== null) onSelect(hit);
    }
  };

  return (
    <div ref={wrapRef} className="stage" style={{ cursor }}>
      <canvas
        ref={canvasRef}
        onWheel={onWheel}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={() => {
          hoverRef.current = null;
        }}
        onDoubleClick={() => {
          viewRef.current = { zoom: follow ? 3 : 1, panX: 0, panY: 0 };
        }}
        aria-label="Circuit map with live car positions"
        role="img"
      />
    </div>
  );
});

/* ---------------- drawing helpers ---------------- */

function monoFont() {
  return "'JetBrains Mono', 'SF Mono', ui-monospace, Menlo, monospace";
}

function hexA(hex: string, a: number) {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.substring(0, 6);
  const n = parseInt(full, 16);
  if (Number.isNaN(n)) return `rgba(200,200,200,${a})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

function normalAt(
  track: ReplayModel['track'],
  pt: Point2D,
  toPx: (x: number, y: number) => Point2D
): { nx: number; ny: number } {
  if (!track) return { nx: 0, ny: 1 };
  const s = track.project(pt.x, pt.y, null).s;
  const a = toPx(track.pointAt(s - 0.002).x, track.pointAt(s - 0.002).y);
  const b = toPx(track.pointAt(s + 0.002).x, track.pointAt(s + 0.002).y);
  const tx = b.x - a.x;
  const ty = b.y - a.y;
  const l = Math.hypot(tx, ty) || 1;
  return { nx: -ty / l, ny: tx / l };
}

function drawTick(
  ctx: CanvasRenderingContext2D,
  track: ReplayModel['track'],
  pt: Point2D,
  toPx: (x: number, y: number) => Point2D,
  len: number,
  color: string,
  width: number
) {
  const q = toPx(pt.x, pt.y);
  const { nx, ny } = normalAt(track, pt, toPx);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'butt';
  ctx.beginPath();
  ctx.moveTo(q.x - (nx * len) / 2, q.y - (ny * len) / 2);
  ctx.lineTo(q.x + (nx * len) / 2, q.y + (ny * len) / 2);
  ctx.stroke();
}

function drawCheckered(
  ctx: CanvasRenderingContext2D,
  track: ReplayModel['track'],
  pt: Point2D,
  toPx: (x: number, y: number) => Point2D,
  len: number
) {
  const q = toPx(pt.x, pt.y);
  const { nx, ny } = normalAt(track, pt, toPx);
  const tx = ny;
  const ty = -nx;
  const cells = 6;
  const cs = len / cells;
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < cells; i++) {
      ctx.fillStyle = (i + row) % 2 === 0 ? '#ffffff' : '#0b0d12';
      const ox = q.x + nx * (-len / 2 + i * cs) + tx * (row - 1) * cs;
      const oy = q.y + ny * (-len / 2 + i * cs) + ty * (row - 1) * cs;
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ox + nx * cs, oy + ny * cs);
      ctx.lineTo(ox + nx * cs + tx * cs, oy + ny * cs + ty * cs);
      ctx.lineTo(ox + tx * cs, oy + ty * cs);
      ctx.closePath();
      ctx.fill();
    }
  }
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, strong: boolean) {
  ctx.font = `${strong ? 700 : 600} ${strong ? 11.5 : 10.5}px ${monoFont()}`;
  const w = ctx.measureText(text).width + 12;
  const h = strong ? 19 : 17;
  roundRect(ctx, x, y - h / 2, w, h, 4);
  ctx.fillStyle = strong ? 'rgba(11,13,18,0.95)' : 'rgba(11,13,18,0.78)';
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillRect(x, y - h / 2 + 3, 2, h - 6);
  ctx.fillStyle = strong ? '#ffffff' : 'rgba(236,238,243,0.85)';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + 7, y + 0.5);
}

function pill(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, fg: string, bg: string) {
  ctx.font = `700 10px ${monoFont()}`;
  const w = ctx.measureText(text).width + 10;
  roundRect(ctx, x - w / 2, y - 8, w, 16, 4);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.fillStyle = fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y + 0.5);
}
