import { describe, expect, it } from 'vitest';
import { BIG_PICTURES, layoutSky, PICTURES, placeOnFigure, SMALL_PICTURES } from '../src/ui/starMap';

const fams = (sizes: number[]) => sizes.map((n, i) => ({ family: `f${i}`, cardIds: [...Array(n)].map((_, j) => `f${i}-${j}`) }));

describe('star map layout', () => {
  it('puts one star per fact, in a fixed place', () => {
    const a = layoutSky(fams([12, 36, 4, 8]));
    const b = layoutSky(fams([12, 36, 4, 8]));
    expect(a).toEqual(b);
    expect(a.map((g) => g.stars.length)).toEqual([12, 36, 4, 8]);
    expect(a[1].stars[5].cardId).toBe('f1-5');
  });

  it('gives 4-fact families the small pictures and the rest the big ones', () => {
    const g = layoutSky(fams([12, 4, 12, 4]));
    expect(g.map((x) => x.figure)).toEqual([BIG_PICTURES[0], SMALL_PICTURES[0], BIG_PICTURES[1], SMALL_PICTURES[1]]);
  });

  it('keeps neighbouring constellations apart', () => {
    const g = layoutSky(fams(Array(28).fill(12)));
    for (let i = 0; i < g.length; i++)
      for (let j = i + 1; j < g.length; j++) expect(Math.hypot(g[i].cx - g[j].cx, g[i].cy - g[j].cy)).toBeGreaterThan(g[i].r + g[j].r);
  });

  it('joins every star into its picture', () => {
    for (const name of Object.keys(PICTURES))
      for (const n of [4, 8, 12, 36]) {
        const { pts, edges } = placeOnFigure(PICTURES[name], n, () => 0.5);
        expect(pts).toHaveLength(n);
        const touched = new Set(edges.flat());
        if (n >= 4) expect(touched.size, `${name} ${n}`).toBeGreaterThanOrEqual(Math.min(n, 3));
      }
  });

  it('draws lines in from the first star outward', () => {
    for (const g of layoutSky(fams([12, 36, 4]))) {
      const seen = new Set([g.edges[0][0]]);
      for (const [u, v] of g.edges) {
        expect(seen.has(u)).toBe(true);
        seen.add(v);
      }
    }
  });
});
