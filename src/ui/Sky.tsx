// Night sky pieces for the child's screens: stars, Glim the firefly and the
// clouds of the pause screen. Purely presentational. (The home star map is
// drawn on a canvas: see StarMap.tsx.)
import { seeded } from './starMap';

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
  const rand = seeded(seed);
  const dots = [];
  for (let i = 0; i < n; i++)
    dots.push(<circle key={i} cx={(rand() * 100).toFixed(1) + '%'} cy={(rand() * 100).toFixed(1) + '%'} r={rand() < 0.75 ? 1 : 1.6} />);
  return (
    <svg class="dust" width="100%" height="100%" aria-hidden="true">
      {dots}
    </svg>
  );
}
