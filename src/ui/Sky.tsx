// Night sky pieces for the child's screens: stars, constellations, Glim the
// firefly and the clouds of the pause screen. Purely presentational.
import type { ComponentChildren } from 'preact';
import type { LearnState } from '../core/stats';

/** A five-pointed star as an SVG `points` string. */
export function starPoints(cx: number, cy: number, r: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 === 0 ? r : r * 0.45;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`);
  }
  return pts.join(' ');
}

export function StarShape({ x, y, r, fill = 'var(--gold)', stroke = 'var(--sky-deep)', sw = 2 }: { x: number; y: number; r: number; fill?: string; stroke?: string; sw?: number }) {
  return <polygon points={starPoints(x, y, r)} fill={fill} stroke={stroke} stroke-width={sw} stroke-linejoin="round" />;
}

/** Small deterministic PRNG so a family's constellation always has the same shape. */
function rng(seed: string): () => number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  return () => {
    h += 0x6d2b79f5;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export type Pt = { x: number; y: number };

/**
 * Positions for `n` stars inside a w × h box: spread-out random points,
 * ordered around their centre so the joining line reads as a shape.
 */
export function constellationPoints(seed: string, n: number, w: number, h: number, pad = 14): Pt[] {
  const rand = rng(seed);
  const pts: Pt[] = [];
  const minD = Math.max(16, Math.min(w, h) / Math.sqrt(n + 1) / 1.25);
  for (let tries = 0; pts.length < n && tries < 4000; tries++) {
    const p = { x: pad + rand() * (w - 2 * pad), y: pad + rand() * (h - 2 * pad) };
    const d = tries > 2000 ? minD / 2 : minD;
    if (pts.every((q) => Math.hypot(q.x - p.x, q.y - p.y) >= d)) pts.push(p);
  }
  while (pts.length < n) pts.push({ x: pad + rand() * (w - 2 * pad), y: pad + rand() * (h - 2 * pad) });
  const cx = pts.reduce((s, p) => s + p.x, 0) / n;
  const cy = pts.reduce((s, p) => s + p.y, 0) / n;
  return pts.sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
}

export const isLit = (s: LearnState) => s === 'learned' || s === 'mastered';

/** One star in a constellation, drawn by how well the fact is known. */
export function FactStar({ x, y, state, r = 9 }: { x: number; y: number; state: LearnState; r?: number }) {
  if (state === 'mastered')
    return (
      <g>
        <circle cx={x} cy={y} r={r * 1.7} fill="none" stroke="var(--gold)" stroke-width="1.5" opacity="0.45" />
        <StarShape x={x} y={y} r={r * 1.1} />
      </g>
    );
  if (state === 'learned') return <StarShape x={x} y={y} r={r} />;
  if (state === 'learning') return <StarShape x={x} y={y} r={r * 0.75} fill="var(--gold-pale)" />;
  if (state === 'new') return <circle cx={x} cy={y} r={Math.max(3, r * 0.38)} fill="var(--sky-dust)" opacity="0.8" />;
  return <circle cx={x} cy={y} r={2.6} fill="var(--sky-faint)" opacity={state === 'suspended' ? 0.5 : 1} />;
}

export function ConstellationLines({ pts, states }: { pts: Pt[]; states: LearnState[] }) {
  const lines = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const lit = isLit(states[i]) && isLit(states[i + 1]);
    lines.push(
      <path
        key={i}
        d={`M${pts[i].x.toFixed(1)} ${pts[i].y.toFixed(1)}L${pts[i + 1].x.toFixed(1)} ${pts[i + 1].y.toFixed(1)}`}
        stroke={lit ? 'var(--gold)' : 'var(--sky-faint)'}
        stroke-width={lit ? 2.2 : 1.6}
        stroke-dasharray={lit ? undefined : '2 7'}
        stroke-linecap="round"
        opacity={lit ? 0.9 : 0.8}
      />,
    );
  }
  return <g>{lines}</g>;
}

/** Glim, the firefly who keeps the child company. */
export function Glim({ size = 64 }: { size?: number }) {
  return (
    <svg class="glim" width={size} height={size} viewBox="-32 -32 64 64" aria-hidden="true">
      <circle r="26" fill="var(--sky-tile-hi)" />
      <circle r="26" fill="none" stroke="var(--gold)" stroke-width="2" stroke-dasharray="2 5" stroke-linecap="round" opacity="0.7" />
      <ellipse cx="-7" cy="-12" rx="9" ry="6" fill="var(--sky-wing)" stroke="var(--sky-deep)" stroke-width="2" transform="rotate(-30 -7 -12)" />
      <ellipse cx="7" cy="-12" rx="9" ry="6" fill="var(--sky-wing)" stroke="var(--sky-deep)" stroke-width="2" transform="rotate(30 7 -12)" />
      <ellipse rx="9" ry="12" fill="var(--gold)" stroke="var(--sky-deep)" stroke-width="2.5" />
      <circle cy="-13" r="7" fill="var(--sky-tile)" stroke="var(--sky-deep)" stroke-width="2.5" />
      <circle cx="-2.5" cy="-14" r="1.6" fill="var(--sky-ink)" />
      <circle cx="2.5" cy="-14" r="1.6" fill="var(--sky-ink)" />
    </svg>
  );
}

const cloud = (x: number, y: number, s: number) => (
  <path
    transform={`translate(${x} ${y}) scale(${s})`}
    d="M0 40c-18 0-24-24-6-30 0-20 26-28 38-12 10-16 40-12 42 10 18 0 22 30 2 32z"
    fill="var(--sky-tile)"
    stroke="var(--sky-deep)"
    stroke-width="2.5"
  />
);

/** Clouds drifting over the sky (pause screen). */
export function Clouds() {
  return (
    <svg class="clouds" viewBox="0 0 390 300" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {cloud(-20, 20, 2.2)}
      {cloud(190, 90, 1.8)}
      {cloud(40, 190, 1.9)}
      {cloud(250, 210, 1.4)}
    </svg>
  );
}

/** Faint background star dust, fixed per screen. */
export function StarDust({ seed = 'sky', n = 46 }: { seed?: string; n?: number }) {
  const rand = rng(seed);
  const dots = [];
  for (let i = 0; i < n; i++)
    dots.push(<circle key={i} cx={(rand() * 100).toFixed(1) + '%'} cy={(rand() * 100).toFixed(1) + '%'} r={rand() < 0.75 ? 1 : 1.6} />);
  return (
    <svg class="dust" width="100%" height="100%" aria-hidden="true">
      {dots}
    </svg>
  );
}

/** A dark rounded panel used for cards on the sky screens. */
export function SkyCard({ children, class: cls = '', testId }: { children: ComponentChildren; class?: string; testId?: string }) {
  return (
    <div class={`sky-card ${cls}`} data-testid={testId}>
      {children}
    </div>
  );
}
