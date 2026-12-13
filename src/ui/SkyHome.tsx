// The child's home: a wide night sky to pan across, one constellation per
// fact family. Stars light up as facts are learned.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import type { Controller } from '../app/controller';
import { familyOrder } from '../core/deck';
import { learnState, type LearnState } from '../core/stats';
import type { Card, DeckFile } from '../core/types';
import { ConstellationLines, constellationPoints, FactStar, isLit, StarShape, type Pt } from './Sky';

/** A short, child-friendly name for a family ("The 7s", "Doubles"). */
export function skyName(deck: DeckFile | undefined, family: string): string {
  const full = deck?.familyNames?.[family] ?? family;
  const t = /^(\d+) times table$/.exec(full);
  if (t) return `The ${t[1]}s`;
  return full.replace(/^(Add|Subtract): /, '').replace(/ \(and partners\)$/, '');
}

export interface Constellation {
  deck: DeckFile;
  family: string;
  cards: Card[];
  states: LearnState[];
  /** Locked: the next family to unlock, drawn faintly in the distance. */
  far: boolean;
}

/** The constellations of the sky, in the order they are met. */
export function constellations(c: Controller): Constellation[] {
  const order = c.settings.deckOrder.length ? c.settings.deckOrder : c.decks.map((d) => d.deckId);
  const decks = [...c.decks]
    .filter((d) => c.settings.decks[d.deckId]?.enabled !== false)
    .sort((a, b) => (order.indexOf(a.deckId) + 1 || 99) - (order.indexOf(b.deckId) + 1 || 99));
  const out: Constellation[] = [];
  for (const deck of decks) {
    const cards = c.cards.filter((x) => x.deckId === deck.deckId);
    let farShown = false;
    for (const family of familyOrder(cards)) {
      const unlocked = c.settings.unlockedFamilies.includes(family);
      if (!unlocked && farShown) continue;
      if (!unlocked) farShown = true;
      const fc = cards.filter((x) => x.family === family).sort((a, b) => a.order - b.order);
      out.push({ deck, family, cards: fc, states: fc.map((x) => learnState(x, c.states, c.settings)), far: !unlocked });
    }
  }
  return out;
}

const PAN_H = 440;
const boxW = (n: number) => Math.min(300, 150 + n * 5);

/** The pannable sky. Opens centred on tonight's constellation. */
export function SkyPanorama({ list, tonight, onPick }: { list: Constellation[]; tonight: string | null; onPick: (family: string) => void }) {
  const pan = useRef<HTMLDivElement>(null);
  const [h, setH] = useState(PAN_H);
  let x = 30;
  const placed = list.map((k, i) => {
    const w = boxW(k.cards.length);
    const top = i % 2 ? 110 : 40;
    const box = { x, y: top, w, h: Math.min(260, PAN_H - top - 60) };
    x += w + 40;
    return { k, box, pts: constellationPoints(k.family, k.cards.length, box.w, box.h) };
  });
  const vw = Math.max(x, 400);
  const scale = h / PAN_H;

  useLayoutEffect(() => {
    const el = pan.current;
    if (!el) return;
    const measure = () => setH(el.clientHeight || PAN_H);
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    return () => ro?.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = pan.current;
    const t = placed.find((p) => p.k.family === tonight) ?? placed[0];
    if (!el || !t) return;
    el.scrollLeft = (t.box.x + t.box.w / 2) * scale - el.clientWidth / 2;
  }, [tonight, scale]);

  return (
    <div class="sky-pan" ref={pan} data-testid="sky-pan">
      <svg width={vw * scale} height={h} viewBox={`0 0 ${vw} ${PAN_H}`} role="img" aria-label="Your sky">
        {placed.map(({ k, box, pts }) => {
          const abs: Pt[] = pts.map((p) => ({ x: box.x + p.x, y: box.y + p.y }));
          const lit = k.states.filter(isLit).length;
          const name = skyName(k.deck, k.family);
          return (
            <g
              key={k.family}
              class={`con ${k.family === tonight ? 'tonight' : ''} ${k.far ? 'far' : ''}`}
              data-family={k.family}
              role="button"
              aria-label={`${name}: ${lit} of ${k.cards.length} stars lit`}
              onClick={() => !k.far && onPick(k.family)}
            >
              <rect x={box.x - 10} y={box.y - 10} width={box.w + 20} height={box.h + 50} fill="transparent" />
              <ConstellationLines pts={abs} states={k.states} />
              {abs.map((p, i) => (
                <FactStar key={i} x={p.x} y={p.y} state={k.states[i]} r={8} />
              ))}
              <text class="con-label" x={box.x + box.w / 2} y={box.y + box.h + 34}>
                {k.far ? 'Still to find' : name}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** One constellation up close: every fact as a star with its sum beside it. */
export function ConstellationCloseUp({ k, onBack }: { k: Constellation; onBack: () => void }) {
  const W = 340;
  const H = 360;
  const pts = constellationPoints(k.family, k.cards.length, W, H, 30);
  const lit = k.states.filter(isLit).length;
  const showLabels = k.cards.length <= 16;
  return (
    <div class="closeup" data-testid="constellation">
      <h1 class="title">{skyName(k.deck, k.family)}</h1>
      <p class="sub">
        {lit === k.cards.length ? 'Every star is shining!' : `${lit} of ${k.cards.length} stars shining`}
      </p>
      <svg viewBox={`-10 -10 ${W + 20} ${H + 30}`} role="img" aria-label={`${lit} of ${k.cards.length} stars lit`}>
        <ConstellationLines pts={pts} states={k.states} />
        {pts.map((p, i) => (
          <g key={k.cards[i].id}>
            <FactStar x={p.x} y={p.y} state={k.states[i]} r={12} />
            {showLabels && (
              <text class={`fact-label ${isLit(k.states[i]) ? 'lit' : ''}`} x={p.x} y={p.y + 28}>
                {k.cards[i].prompt}
              </text>
            )}
          </g>
        ))}
      </svg>
      <div class="closeup-key" aria-hidden="true">
        <span>
          <svg width="18" height="18" viewBox="0 0 18 18">
            <StarShape x={9} y={9} r={8} />
          </svg>
          shining
        </span>
        <span>
          <svg width="18" height="18" viewBox="0 0 18 18">
            <StarShape x={9} y={9} r={6} fill="var(--gold-pale)" />
          </svg>
          getting brighter
        </span>
        <span>
          <svg width="18" height="18" viewBox="0 0 18 18">
            <circle cx="9" cy="9" r="4" fill="var(--sky-dust)" opacity="0.8" />
          </svg>
          not found yet
        </span>
      </div>
      <button type="button" class="big-btn" data-testid="closeup-back" onClick={onBack}>
        Back to my sky
      </button>
    </div>
  );
}
