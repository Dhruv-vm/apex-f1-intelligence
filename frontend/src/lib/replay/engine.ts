/**
 * APEX — Client-side replay model.
 *
 * Takes the causal frames delivered by the backend and pre-computes everything the
 * UI needs to render a smooth, correctly-ordered replay:
 *
 *   - per-driver position keyframes (only where the position actually changed, so
 *     interpolation runs between real samples instead of stair-stepping)
 *   - per-driver telemetry series (strictly causal: value of the last frame <= t)
 *   - per-driver track distance, projected onto the circuit centreline and unwrapped
 *     across start/finish, which gives the running order and time gaps
 */

import { apexApi } from '../api-client';
import { CircuitGeometry, Point2D, ReplayFrame, ReplayManifest } from '../../types/replay';

/* -------------------------------------------------------------------------- */
/* Frame loading                                                              */
/* -------------------------------------------------------------------------- */

/** Backend caps a single /frames request to 60s, so load the session in chunks. */
const CHUNK_MS = 55_000;

export async function loadAllFrames(
  manifest: ReplayManifest,
  intervalMs: number,
  onProgress?: (fraction: number) => void,
  signal?: { cancelled: boolean }
): Promise<ReplayFrame[]> {
  const windows: Array<[number, number]> = [];
  for (let s = manifest.start_epoch_ms; s <= manifest.end_epoch_ms; s += CHUNK_MS) {
    windows.push([s, Math.min(manifest.end_epoch_ms, s + CHUNK_MS)]);
  }

  let done = 0;
  onProgress?.(0);
  const results = await Promise.all(
    windows.map(async ([s, e]) => {
      const res = await apexApi.getReplayFrames(manifest.session_id, s, e, intervalMs);
      done += 1;
      if (!signal?.cancelled) onProgress?.(done / windows.length);
      return res.frames;
    })
  );

  const byTs = new Map<number, ReplayFrame>();
  for (const chunk of results) for (const f of chunk) byTs.set(f.timestamp_ms, f);
  return Array.from(byTs.values()).sort((a, b) => a.timestamp_ms - b.timestamp_ms);
}

/* -------------------------------------------------------------------------- */
/* Track model                                                                */
/* -------------------------------------------------------------------------- */

export class TrackModel {
  readonly pts: Point2D[];
  readonly cum: Float64Array; // cumulative length at start of each segment
  readonly total: number;
  readonly n: number; // number of segments (closed loop)

  constructor(points: Point2D[]) {
    const pts = points.slice();
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (pts.length > 2 && Math.hypot(first.x - last.x, first.y - last.y) < 1e-9) pts.pop();
    this.pts = pts;
    this.n = pts.length;
    this.cum = new Float64Array(this.n + 1);
    for (let i = 0; i < this.n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % this.n];
      this.cum[i + 1] = this.cum[i] + Math.hypot(b.x - a.x, b.y - a.y);
    }
    this.total = this.cum[this.n] || 1;
  }

  private projectSeg(i: number, x: number, y: number) {
    const a = this.pts[i];
    const b = this.pts[(i + 1) % this.n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l2 = dx * dx + dy * dy || 1e-12;
    let u = ((x - a.x) * dx + (y - a.y) * dy) / l2;
    u = u < 0 ? 0 : u > 1 ? 1 : u;
    const px = a.x + u * dx;
    const py = a.y + u * dy;
    return { d2: (x - px) * (x - px) + (y - py) * (y - py), u };
  }

  /**
   * Project a point to a fraction of lap [0,1). `hint` is the previous segment index:
   * searching near it first stops cars snapping to a nearby but different part of the
   * circuit (e.g. parallel straights).
   */
  project(x: number, y: number, hint: number | null): { s: number; seg: number; dist: number } {
    let best = -1;
    let bestD2 = Infinity;
    let bestU = 0;

    const scan = (from: number, count: number) => {
      for (let k = 0; k < count; k++) {
        const i = (((from + k) % this.n) + this.n) % this.n;
        const r = this.projectSeg(i, x, y);
        if (r.d2 < bestD2) {
          bestD2 = r.d2;
          best = i;
          bestU = r.u;
        }
      }
    };

    if (hint !== null) {
      const w = Math.max(8, Math.floor(this.n / 10));
      scan(hint - w, 2 * w + 1);
    }
    // Fallback to a global search if the local window is clearly wrong.
    if (hint === null || bestD2 > 0.02 * 0.02) scan(0, this.n);

    const a = this.cum[best];
    const len = this.cum[best + 1] - a;
    return { s: (a + bestU * len) / this.total, seg: best, dist: Math.sqrt(bestD2) };
  }

  /** Point on the centreline at lap fraction s. */
  pointAt(s: number): Point2D {
    const target = (((s % 1) + 1) % 1) * this.total;
    let lo = 0;
    let hi = this.n;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.cum[mid] <= target) lo = mid;
      else hi = mid - 1;
    }
    const i = Math.min(lo, this.n - 1);
    const a = this.pts[i];
    const b = this.pts[(i + 1) % this.n];
    const len = this.cum[i + 1] - this.cum[i] || 1;
    const u = (target - this.cum[i]) / len;
    return { x: a.x + u * (b.x - a.x), y: a.y + u * (b.y - a.y) };
  }
}

/* -------------------------------------------------------------------------- */
/* Replay model                                                               */
/* -------------------------------------------------------------------------- */

export interface Telemetry {
  speed: number | null;
  throttle: number | null;
  brake: number | null;
  gear: number | null;
  rpm: number | null;
  drs: number | null;
}

interface DriverSeries {
  num: number;
  // Position keyframes (time + normalized coords + unwrapped lap distance)
  kt: number[];
  kx: number[];
  ky: number[];
  kd: number[]; // laps, unwrapped; may be negative on the grid
  kdMono: number[]; // running max of kd (for "when did they reach D")
  // Telemetry per frame (index into frameTimes); NaN when absent
  present: Uint8Array;
  speed: Float32Array;
  throttle: Float32Array;
  brake: Float32Array;
  gear: Float32Array;
  rpm: Float32Array;
  drs: Float32Array;
}

export interface StandingRow {
  driver_number: number;
  position: number;
  lap: number; // 1-based lap the car is on
  distance: number; // laps
  gapToLeader: number | null; // seconds
  interval: number | null; // seconds to car ahead
  startPosition: number | null;
  speed: number | null;
  active: boolean;
}

const MAX_INTERP_GAP_MS = 2500;

function upperBound(arr: ArrayLike<number>, t: number): number {
  // index of last element <= t, or -1
  let lo = 0;
  let hi = arr.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

const nanToNull = (v: number) => (Number.isNaN(v) ? null : v);

export class ReplayModel {
  readonly frameTimes: Float64Array;
  readonly track: TrackModel | null;
  readonly sfS: number;
  readonly startMs: number;
  readonly lengthM: number;
  readonly endMs: number;
  readonly drivers = new Map<number, DriverSeries>();
  private startOrder = new Map<number, number>();

  constructor(frames: ReplayFrame[], geometry: CircuitGeometry | null, manifest: ReplayManifest) {
    this.startMs = manifest.start_epoch_ms;
    this.lengthM = geometry?.length_meters || 5000;
    this.endMs = manifest.end_epoch_ms;
    this.frameTimes = Float64Array.from(frames.map((f) => f.timestamp_ms));
    this.track =
      geometry && geometry.normalized_centerline?.length > 2
        ? new TrackModel(geometry.normalized_centerline)
        : null;

    const F = frames.length;
    const nums = new Set<number>(manifest.drivers.map((d) => d.driver_number));
    for (const f of frames) for (const k of Object.keys(f.cars)) nums.add(Number(k));

    for (const num of Array.from(nums)) {
      const mk = () => new Float32Array(F).fill(NaN);
      this.drivers.set(num, {
        num,
        kt: [],
        kx: [],
        ky: [],
        kd: [],
        kdMono: [],
        present: new Uint8Array(F),
        speed: mk(),
        throttle: mk(),
        brake: mk(),
        gear: mk(),
        rpm: mk(),
        drs: mk(),
      });
    }

    // 1) Telemetry + position keyframes
    frames.forEach((f, i) => {
      for (const key of Object.keys(f.cars)) {
        const c = f.cars[key];
        const ds = this.drivers.get(c.driver_number ?? Number(key));
        if (!ds) continue;
        ds.present[i] = 1;
        if (c.speed != null) ds.speed[i] = c.speed;
        if (c.throttle != null) ds.throttle[i] = c.throttle;
        if (c.brake != null) ds.brake[i] = c.brake;
        if (c.gear != null) ds.gear[i] = c.gear;
        if (c.rpm != null) ds.rpm[i] = c.rpm;
        if (c.drs != null) ds.drs[i] = c.drs;
        const n = ds.kt.length;
        if (n === 0 || ds.kx[n - 1] !== c.norm_x || ds.ky[n - 1] !== c.norm_y) {
          ds.kt.push(f.timestamp_ms);
          ds.kx.push(c.norm_x);
          ds.ky.push(c.norm_y);
        }
      }
    });

    // 2) Track distance (lap fraction, unwrapped)
    let sfS = 0;
    if (this.track) {
      const track = this.track;
      if (geometry?.start_finish) sfS = track.project(geometry.start_finish.x, geometry.start_finish.y, null).s;

      const raw = new Map<number, number[]>();
      let netMotion = 0;
      this.drivers.forEach((ds) => {
        let hint: number | null = null;
        const r: number[] = [];
        for (let k = 0; k < ds.kt.length; k++) {
          const p = track.project(ds.kx[k], ds.ky[k], hint);
          hint = p.seg;
          r.push(p.s);
          if (k > 0) {
            let dd = p.s - r[k - 1];
            if (dd > 0.5) dd -= 1;
            if (dd < -0.5) dd += 1;
            netMotion += dd;
          }
        }
        raw.set(ds.num, r);
      });

      // Centreline may be stored against the direction of travel; detect and flip.
      const dir = netMotion < 0 ? -1 : 1;
      this.drivers.forEach((ds) => {
        const r = raw.get(ds.num)!;
        let d = 0;
        let prev = 0;
        let mono = -Infinity;
        for (let k = 0; k < r.length; k++) {
          let rel = dir * (r[k] - sfS);
          rel = ((rel % 1) + 1) % 1;
          if (k === 0) {
            d = rel > 0.5 ? rel - 1 : rel; // behind the line on the grid → lap 0
          } else {
            let dd = rel - prev;
            if (dd > 0.5) dd -= 1;
            if (dd < -0.5) dd += 1;
            d += dd;
          }
          prev = rel;
          mono = Math.max(mono, d);
          ds.kd.push(d);
          ds.kdMono.push(mono);
        }
      });
    }
    this.sfS = sfS;

    // 3) Starting order = order at the first frame where most of the field is present
    if (F > 0) {
      const need = Math.max(1, Math.ceil(this.drivers.size / 2));
      let i0 = 0;
      for (let i = 0; i < F; i++) {
        let c = 0;
        this.drivers.forEach((ds) => (c += ds.present[i]));
        if (c >= need) {
          i0 = i;
          break;
        }
      }
      this.standingsAt(this.frameTimes[i0], false).forEach((r) => {
        if (r.active) this.startOrder.set(r.driver_number, r.position);
      });
    }
  }

  get duration() {
    return this.endMs - this.startMs;
  }

  frameIndexAt(t: number) {
    return upperBound(this.frameTimes, t);
  }

  isActive(num: number, t: number): boolean {
    const ds = this.drivers.get(num);
    const i = this.frameIndexAt(t);
    return !!ds && i >= 0 && ds.present[i] === 1;
  }

  positionAt(num: number, t: number, smooth: boolean): Point2D | null {
    const ds = this.drivers.get(num);
    if (!ds || ds.kt.length === 0) return null;
    if (!this.isActive(num, t)) return null;
    const k = upperBound(ds.kt, t);
    if (k < 0) return null;
    if (!smooth || k === ds.kt.length - 1) return { x: ds.kx[k], y: ds.ky[k] };
    const t0 = ds.kt[k];
    const t1 = ds.kt[k + 1];
    if (t1 - t0 > MAX_INTERP_GAP_MS) return { x: ds.kx[k], y: ds.ky[k] };
    const a = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    return { x: ds.kx[k] + (ds.kx[k + 1] - ds.kx[k]) * a, y: ds.ky[k] + (ds.ky[k + 1] - ds.ky[k]) * a };
  }

  /** Recent positions for drawing a trail, oldest first. */
  trail(num: number, t: number, windowMs: number): Point2D[] {
    const ds = this.drivers.get(num);
    if (!ds) return [];
    const k = upperBound(ds.kt, t);
    const out: Point2D[] = [];
    for (let j = k; j >= 0 && ds.kt[j] >= t - windowMs; j--) out.push({ x: ds.kx[j], y: ds.ky[j] });
    return out.reverse();
  }

  distanceAt(num: number, t: number, smooth: boolean): number | null {
    const ds = this.drivers.get(num);
    if (!ds || ds.kd.length === 0) return null;
    const k = upperBound(ds.kt, t);
    if (k < 0) return null;
    if (!smooth || k === ds.kd.length - 1) return ds.kd[k];
    const t0 = ds.kt[k];
    const t1 = ds.kt[k + 1];
    if (t1 - t0 > MAX_INTERP_GAP_MS) return ds.kd[k];
    const a = Math.min(1, Math.max(0, (t - t0) / (t1 - t0)));
    return ds.kd[k] + (ds.kd[k + 1] - ds.kd[k]) * a;
  }

  /** Strictly causal telemetry: value from the last frame at or before t. */
  telemetryAt(num: number, t: number): Telemetry | null {
    const ds = this.drivers.get(num);
    const i = this.frameIndexAt(t);
    if (!ds || i < 0 || !ds.present[i]) return null;
    return {
      speed: nanToNull(ds.speed[i]),
      throttle: nanToNull(ds.throttle[i]),
      brake: nanToNull(ds.brake[i]),
      gear: nanToNull(ds.gear[i]),
      rpm: nanToNull(ds.rpm[i]),
      drs: nanToNull(ds.drs[i]),
    };
  }

  /** Full-session telemetry series for charts. */
  series(num: number): { t: Float64Array; speed: Float32Array; throttle: Float32Array; brake: Float32Array } | null {
    const ds = this.drivers.get(num);
    if (!ds) return null;
    return { t: this.frameTimes, speed: ds.speed, throttle: ds.throttle, brake: ds.brake };
  }

  /** Time at which a driver first reached lap distance d (interpolated), or null. */
  private timeReached(ds: DriverSeries, d: number): number | null {
    const m = ds.kdMono;
    if (m.length === 0 || d < m[0] || d > m[m.length - 1]) return null;
    let lo = 0;
    let hi = m.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (m[mid] >= d) hi = mid;
      else lo = mid + 1;
    }
    if (lo === 0) return ds.kt[0];
    const d0 = m[lo - 1];
    const d1 = m[lo];
    const a = d1 === d0 ? 0 : (d - d0) / (d1 - d0);
    return ds.kt[lo - 1] + a * (ds.kt[lo] - ds.kt[lo - 1]);
  }

  private gapSeconds(ahead: DriverSeries, behind: DriverSeries, dBehind: number, dAhead: number, t: number): number | null {
    const tr = this.timeReached(ahead, dBehind);
    if (tr !== null && tr <= t) return Math.max(0, (t - tr) / 1000);
    // Fallback (e.g. on the grid before the car ahead has moved): distance / speed.
    if (!this.track) return null;
    const i = this.frameIndexAt(t);
    const v = i >= 0 ? behind.speed[i] : NaN;
    if (!Number.isFinite(v) || v < 20) return null;
    return ((dAhead - dBehind) * this.lengthM) / (v / 3.6);
  }

  standingsAt(t: number, smooth: boolean): StandingRow[] {
    const i = this.frameIndexAt(t);
    const rows: Array<StandingRow & { _ds: DriverSeries }> = [];
    this.drivers.forEach((ds) => {
      const active = i >= 0 && ds.present[i] === 1;
      const d = this.distanceAt(ds.num, t, smooth);
      rows.push({
        _ds: ds,
        driver_number: ds.num,
        position: 0,
        lap: d === null ? 0 : Math.max(1, Math.floor(d) + 1),
        distance: d ?? -Infinity,
        gapToLeader: null,
        interval: null,
        startPosition: this.startOrder.get(ds.num) ?? null,
        speed: i >= 0 ? nanToNull(ds.speed[i]) : null,
        active,
      });
    });

    rows.sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      if (b.distance !== a.distance) return b.distance - a.distance;
      return a.driver_number - b.driver_number;
    });

    const leader = rows[0];
    rows.forEach((r, idx) => {
      r.position = idx + 1;
      if (idx === 0 || !r.active || !Number.isFinite(r.distance)) return;
      r.gapToLeader = this.gapSeconds(leader._ds, r._ds, r.distance, leader.distance, t);
      const ahead = rows[idx - 1];
      if (ahead.active) r.interval = this.gapSeconds(ahead._ds, r._ds, r.distance, ahead.distance, t);
    });

    return rows.map(({ _ds, ...r }) => r);
  }
}

/* -------------------------------------------------------------------------- */
/* Formatting helpers                                                         */
/* -------------------------------------------------------------------------- */

export function fmtClock(ms: number) {
  const s = Math.max(0, ms) / 1000;
  const m = Math.floor(s / 60);
  const r = s - m * 60;
  return `${String(m).padStart(2, '0')}:${r.toFixed(1).padStart(4, '0')}`;
}

export function fmtGap(s: number | null) {
  if (s === null || !Number.isFinite(s)) return '—';
  return `+${s.toFixed(s < 10 ? 3 : 1)}`;
}

export function fmtTimeOfDay(epochMs: number) {
  const d = new Date(epochMs);
  return d.toISOString().substring(11, 19) + ' UTC';
}

/** Ensure team colours from the API are usable CSS colours. */
export function teamColor(c: string | undefined | null) {
  if (!c) return '#8a93a6';
  return c.startsWith('#') ? c : `#${c}`;
}
