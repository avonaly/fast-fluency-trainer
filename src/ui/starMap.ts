// The star map: where every fact's star sits in the child's sky. Pure geometry,
// no DOM, so it is unit-tested. Each fact family is a picture constellation
// (a kite, a whale...) placed along a spiral out from the middle, in unlock
// order, so the sky builds out as families unlock. Positions depend only on the
// family's place in that order, never on progress.

/** A figure: runs of points (y down, roughly within -1..1). Each run is a line of stars. */
export type Fig = [number, number][][];

export const PICTURES: Record<string, Fig> = {
  // Small ones (4 facts): the first four points make the whole shape.
  'Kite':[[[0,-1],[.62,-.1],[0,.75],[-.62,-.1],[0,-1]],[[0,.75],[.15,.92],[-.1,1.05]]],
  'Sail':[[[0,-1],[.75,.6],[-.25,.6],[0,-1]]],
  'Paper plane':[[[-1,.05],[1,-.45],[-.15,.55],[-1,.05]]],
  'Tent':[[[-1,.65],[0,-.75],[1,.65],[-1,.65]]],
  'Whale':[[[-1,.1],[-.7,-.35],[-.1,-.45],[.5,-.25],[.8,.05],[.6,.3],[0,.38],[-.6,.3],[-1,.1]],[[.8,.05],[1.05,-.3]],[[.8,.05],[1.08,.3]],[[-.1,-.45],[-.2,-.8]]],
  'Rocket':[[[0,-1.1],[.32,-.6],[.32,.55],[-.32,.55],[-.32,-.6],[0,-1.1]],[[.32,.2],[.65,.75],[.32,.55]],[[-.32,.2],[-.65,.75],[-.32,.55]],[[-.32,.55],[0,.9],[.32,.55]]],
  'House':[[[-.7,1],[-.7,0],[0,-.75],[.7,0],[.7,1],[-.7,1]],[[-.15,1],[-.15,.45],[.18,.45],[.18,1]],[[.35,-.35],[.35,-.75],[.5,-.75],[.5,-.2]]],
  'Fish':[[[-.85,0],[-.3,-.5],[.35,-.35],[.75,0],[.35,.35],[-.3,.5],[-.85,0]],[[-.85,0],[-1.15,-.38],[-1.15,.38],[-.85,0]]],
  'Boat':[[[-1,.5],[1,.5],[.65,.95],[-.65,.95],[-1,.5]],[[0,.5],[0,-1]],[[0,-.9],[.7,.35],[0,.35]]],
  'Cat':[[[-.6,-.25],[-.55,-.95],[-.15,-.5],[.15,-.5],[.55,-.95],[.6,-.25],[.5,.35],[0,.6],[-.5,.35],[-.6,-.25]],[[-.95,.05],[-.35,.15]],[[.95,.05],[.35,.15]]],
  'Tree':[[[0,-1],[.45,-.35],[.18,-.35],[.62,.3],[.2,.3],[.2,.85],[-.2,.85],[-.2,.3],[-.62,.3],[-.18,-.35],[-.45,-.35],[0,-1]]],
  'Heart':[[[0,.85],[-.8,.05],[-.75,-.55],[-.35,-.75],[0,-.4],[.35,-.75],[.75,-.55],[.8,.05],[0,.85]]],
  'Bird':[[[-1,-.3],[-.5,-.55],[-.15,-.1],[0,0],[.15,-.1],[.5,-.55],[1,-.3]],[[0,0],[0,.5]]],
  'Crown':[[[-.8,.6],[-.8,-.5],[-.4,0],[0,-.75],[.4,0],[.8,-.5],[.8,.6],[-.8,.6]]],
  'Umbrella':[[[-1,0],[-.5,-.65],[0,-.8],[.5,-.65],[1,0],[.5,-.1],[0,0],[-.5,-.1],[-1,0]],[[0,0],[0,.8],[-.25,.95]]],
  'Snail':[[[-1,.6],[.9,.6]],[[.6,.6],[.75,0],[.3,-.45],[-.25,-.4],[-.45,.05],[-.15,.35],[.2,.15],[.1,-.1]],[[.9,.6],[1,.2]],[[.9,.6],[1.15,.3]]],
  'Moon':[[[.25,-1],[-.35,-.75],[-.6,0],[-.35,.75],[.25,1],[-.05,.45],[-.15,0],[-.05,-.45],[.25,-1]]],
  'Butterfly':[[[0,-.5],[0,.6]],[[0,-.2],[-.7,-.85],[-.95,-.25],[-.35,.1],[0,0]],[[0,-.2],[.7,-.85],[.95,-.25],[.35,.1],[0,0]],[[0,.1],[-.6,.75],[-.15,.55]],[[0,.1],[.6,.75],[.15,.55]],[[0,-.5],[-.2,-.85]],[[0,-.5],[.2,-.85]]],
  'Rabbit':[[[-.3,-.5],[-.35,-1.1],[-.1,-.55]],[[.1,-.55],[.35,-1.1],[.3,-.5]],[[-.3,-.5],[-.45,-.15],[-.2,.1],[.2,.1],[.45,-.15],[.3,-.5],[-.3,-.5]],[[-.2,.1],[-.6,.55],[-.3,.95],[.3,.95],[.6,.55],[.2,.1]]],
  'Turtle':[[[-.75,.25],[-.5,-.35],[0,-.55],[.5,-.35],[.75,.25],[-.75,.25]],[[.75,.25],[1.05,.05],[.85,-.1]],[[-.5,.25],[-.6,.6]],[[.45,.25],[.55,.6]],[[-.75,.25],[-1,.35]]],
  'Ice cream':[[[0,1],[-.5,-.1],[.5,-.1],[0,1]],[[-.5,-.1],[-.55,-.5],[-.25,-.8],[0,-.65],[.25,-.8],[.55,-.5],[.5,-.1]],[[0,-.95],[.1,-1.1]]],
  'Balloon':[[[0,.35],[-.5,0],[-.55,-.55],[-.25,-.95],[.25,-.95],[.55,-.55],[.5,0],[0,.35]],[[0,.35],[-.1,.65],[.1,.85],[-.05,1.1]]],
  'Owl':[[[-.5,-.9],[-.35,-.6],[.35,-.6],[.5,-.9]],[[-.35,-.6],[-.6,.1],[-.35,.8],[.35,.8],[.6,.1],[.35,-.6]],[[-.12,-.35],[0,-.15],[.12,-.35]],[[-.35,.8],[-.45,1]],[[.35,.8],[.45,1]]],
  'Dinosaur':[[[-1,.35],[-.4,-.1],[0,-.2],[.35,-.6],[.7,-.65],[.75,-.4],[.45,-.3],[.4,.15],[.1,.35],[-1,.35]],[[-.2,.3],[-.25,.85]],[[.15,.3],[.2,.85]],[[-.25,-.15],[-.15,-.4],[0,-.2]]],
  'Car':[[[-1,.35],[-.9,-.05],[-.45,-.1],[-.25,-.55],[.35,-.55],[.6,-.1],[.95,0],[1,.35],[-1,.35]],[[-.55,.35],[-.55,.6]],[[.55,.35],[.55,.6]]],
  'Flower':[[[0,.2],[0,1]],[[0,.6],[.4,.4]],[[0,-.3],[-.25,-.75],[0,-1],[.25,-.75],[0,-.3]],[[0,-.3],[-.55,-.55],[-.7,-.2],[-.4,0],[0,-.3]],[[0,-.3],[.55,-.55],[.7,-.2],[.4,0],[0,-.3]],[[0,-.3],[0,.2]]],
  'Teapot':[[[-.55,-.3],[.55,-.3],[.65,.5],[-.65,.5],[-.55,-.3]],[[-.15,-.3],[0,-.6],[.15,-.3]],[[.55,-.15],[1,-.5],[1.05,-.6]],[[-.58,-.1],[-.95,0],[-.62,.3]]],
  'Duck':[[[.1,-.3],[0,-.65],[.3,-.85],[.55,-.65],[.5,-.3],[.1,-.3]],[[.55,-.65],[.85,-.55],[.52,-.45]],[[.1,-.3],[-.3,-.1],[-.9,-.25],[-.8,.3],[-.3,.6],[.45,.55],[.65,.15],[.5,-.3]]]
};
export const SMALL_PICTURES = ['Kite','Sail','Paper plane','Tent'];
export const BIG_PICTURES = ['Whale','Rocket','Cat','Butterfly','Fish','Heart','House','Owl','Boat','Snail','Tree','Turtle','Crown','Dinosaur','Rabbit','Umbrella','Bird','Car','Balloon','Moon','Ice cream','Flower','Teapot','Duck'];

/** Brightness of a star: 0 hidden, 1 not found yet, 2 practising, 3 knows it, 4 knows it well. */
export type Level = 0 | 1 | 2 | 3 | 4;

export interface MapStar {
  cardId: string;
  x: number;
  y: number;
  /** Per-star twinkle phase, fixed. */
  phase: number;
}

export interface MapGroup {
  family: string;
  figure: string;
  cx: number;
  cy: number;
  r: number;
  stars: MapStar[];
  /** Lines between stars (indexes), ordered outward from the first star so they can be drawn in. */
  edges: [number, number][];
}

export function seeded(seed: string): () => number {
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

/** Distance between neighbouring families along the spiral, in map units. */
export const SPACING = 300;

/**
 * Lays out the sky. `families` is every family in the order it is met (locked
 * ones too, so nothing moves when one unlocks), each with its card ids in
 * introduction order.
 */
export function layoutSky(families: { family: string; cardIds: string[] }[]): MapGroup[] {
  const small = [...SMALL_PICTURES];
  const big = [...BIG_PICTURES];
  let si = 0;
  let bi = 0;
  return families.map(({ family, cardIds }, i) => {
    const a = i * 2.399 + 0.6;
    const dist = i === 0 ? 0 : SPACING * Math.sqrt(i);
    const cx = Math.cos(a) * dist;
    const cy = Math.sin(a) * dist;
    const n = cardIds.length;
    const figure = n <= 5 ? small[si++ % small.length] : big[bi++ % big.length];
    const r = Math.min(140, 84 + n * 1.8);
    const rand = seeded(family);
    const { pts, edges } = placeOnFigure(PICTURES[figure], n, rand);
    return {
      family,
      figure,
      cx,
      cy,
      r,
      stars: pts.map((p, j) => ({ cardId: cardIds[j], x: cx + p.x * r, y: cy + p.y * r, phase: rand() * Math.PI * 2 })),
      edges: outwardOrder(edges),
    };
  });
}

/** n points on a figure: its corners first (shared ones once), then extra points spaced along its lines. */
export function placeOnFigure(fig: Fig, n: number, rand: () => number = Math.random): { pts: { x: number; y: number }[]; edges: [number, number][] } {
  const key = (p: [number, number]) => `${p[0]},${p[1]}`;
  const ids = new Map<string, number>();
  const verts: [number, number][] = [];
  const runs = fig.map((run) =>
    run.map((p) => {
      if (!ids.has(key(p))) {
        ids.set(key(p), verts.length);
        verts.push(p);
      }
      return ids.get(key(p))!;
    }),
  );
  const segs: { a: number; b: number; len: number; extra: number }[] = [];
  for (const run of runs)
    for (let k = 0; k < run.length - 1; k++) {
      const A = verts[run[k]];
      const B = verts[run[k + 1]];
      segs.push({ a: run[k], b: run[k + 1], len: Math.hypot(B[0] - A[0], B[1] - A[1]), extra: 0 });
    }
  const pts = verts.slice(0, Math.min(n, verts.length)).map(([x, y]) => ({ x, y }));
  const edges: [number, number][] = [];
  if (n < verts.length) {
    for (const s of segs) if (s.a < n && s.b < n) edges.push([s.a, s.b]);
    return { pts, edges };
  }
  const left = n - verts.length;
  const total = segs.reduce((t, s) => t + s.len, 0);
  for (const s of segs) s.extra = Math.floor((left * s.len) / total);
  let used = segs.reduce((t, s) => t + s.extra, 0);
  for (const s of [...segs].sort((p, q) => q.len - p.len)) {
    if (used >= left) break;
    s.extra++;
    used++;
  }
  for (const s of segs) {
    let prev = s.a;
    const A = verts[s.a];
    const B = verts[s.b];
    for (let e = 1; e <= s.extra; e++) {
      const f = e / (s.extra + 1);
      pts.push({ x: A[0] + (B[0] - A[0]) * f + (rand() - 0.5) * 0.05, y: A[1] + (B[1] - A[1]) * f + (rand() - 0.5) * 0.05 });
      edges.push([prev, pts.length - 1]);
      prev = pts.length - 1;
    }
    edges.push([prev, s.b]);
  }
  return { pts, edges };
}

function outwardOrder(edges: [number, number][]): [number, number][] {
  const seen = new Set([edges[0]?.[0] ?? 0]);
  const out: [number, number][] = [];
  const pend = [...edges];
  while (pend.length) {
    const k = pend.findIndex(([u, v]) => seen.has(u) || seen.has(v));
    const [u, v] = pend.splice(k < 0 ? 0 : k, 1)[0];
    out.push(seen.has(u) ? [u, v] : [v, u]);
    seen.add(u);
    seen.add(v);
  }
  return out;
}

/** How far from the middle the unlocked part of the sky reaches. */
export function skyExtent(groups: MapGroup[], visible: (g: MapGroup) => boolean): number {
  return Math.max(260, ...groups.filter(visible).map((g) => Math.hypot(g.cx, g.cy) + g.r + 40));
}
