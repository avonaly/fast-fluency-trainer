import { describe, expect, it } from 'vitest';
import { constellationPoints, starPoints } from '../src/ui/Sky';
import { skyName } from '../src/ui/SkyHome';
import { addSubDeck, multiplicationDeck } from '../src/core/defaultDecks';

describe('night sky drawing helpers', () => {
  it('gives a family the same constellation every time', () => {
    expect(constellationPoints('mul-7', 12, 200, 200)).toEqual(constellationPoints('mul-7', 12, 200, 200));
    expect(constellationPoints('mul-7', 12, 200, 200)).not.toEqual(constellationPoints('mul-8', 12, 200, 200));
  });

  it('places one star per fact inside the box', () => {
    for (const n of [1, 4, 12, 36]) {
      const pts = constellationPoints(`f${n}`, n, 220, 260, 14);
      expect(pts).toHaveLength(n);
      for (const p of pts) {
        expect(p.x).toBeGreaterThanOrEqual(14);
        expect(p.x).toBeLessThanOrEqual(220 - 14);
        expect(p.y).toBeGreaterThanOrEqual(14);
        expect(p.y).toBeLessThanOrEqual(260 - 14);
      }
    }
  });

  it('draws a five-pointed star', () => {
    expect(starPoints(0, 0, 10).split(' ')).toHaveLength(10);
  });

  it('names constellations in a child’s words', () => {
    const mul = multiplicationDeck();
    const addsub = addSubDeck();
    expect(skyName(mul, 'mul-7')).toBe('The 7s');
    expect(skyName(addsub, 'add-doubles')).toBe('Doubles');
    expect(skyName(addsub, 'sub-plus12')).toBe('−1 and −2');
    expect(skyName(undefined, 'custom-x')).toBe('custom-x');
  });
});
