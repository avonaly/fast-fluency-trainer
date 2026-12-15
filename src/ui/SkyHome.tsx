// The child's home sky: every fact family becomes a picture constellation on a
// star map that grows as families unlock (see starMap.ts for the geometry and
// StarMap.tsx for the drawing).
import { useEffect, useMemo, useState } from 'preact/hooks';
import type { Controller } from '../app/controller';
import { familyOrder } from '../core/deck';
import { learnState, type LearnState } from '../core/stats';
import type { DeckFile } from '../core/types';
import { StarMap } from './StarMap';
import { layoutSky, type Level, type MapGroup } from './starMap';

/** A short, child-friendly name for a family ("The 7s", "Doubles"). */
export function skyName(deck: DeckFile | undefined, family: string): string {
  const full = deck?.familyNames?.[family] ?? family;
  const t = /^(\d+) times table$/.exec(full);
  if (t) return `The ${t[1]}s`;
  return full.replace(/^(Add|Subtract): /, '').replace(/ \(and partners\)$/, '');
}

const LEVEL: Record<LearnState, Level> = { locked: 0, new: 1, learning: 2, suspended: 2, learned: 3, mastered: 4 };
export const starLevel = (s: LearnState): Level => LEVEL[s];

/**
 * Every family of the enabled decks, in the order they're met: the decks'
 * families interleaved by rank (first of each deck, then second of each...),
 * so a family's place in the sky never moves when another unlocks.
 */
export function skyFamilies(c: Pick<Controller, 'cards' | 'decks' | 'settings'>): { family: string; deck: DeckFile; cardIds: string[] }[] {
  const order = c.settings.deckOrder.length ? c.settings.deckOrder : c.decks.map((d) => d.deckId);
  const decks = [...c.decks]
    .filter((d) => c.settings.decks[d.deckId]?.enabled !== false)
    .sort((a, b) => (order.indexOf(a.deckId) + 1 || 99) - (order.indexOf(b.deckId) + 1 || 99));
  const per = decks.map((deck) => {
    const cards = c.cards.filter((x) => x.deckId === deck.deckId);
    return familyOrder(cards).map((family) => ({
      family,
      deck,
      cardIds: cards
        .filter((x) => x.family === family)
        .sort((a, b) => a.order - b.order)
        .map((x) => x.id),
    }));
  });
  const out: { family: string; deck: DeckFile; cardIds: string[] }[] = [];
  for (let i = 0; per.some((l) => i < l.length); i++) for (const l of per) if (l[i]) out.push(l[i]);
  return out;
}

/** Families whose every star is known (learned or mastered). Suspended facts don't count against a family. */
export function completeFamilies(groups: MapGroup[], state: (id: string) => LearnState): Set<string> {
  const out = new Set<string>();
  for (const g of groups) {
    const s = g.stars.map((x) => state(x.cardId)).filter((x) => x !== 'suspended');
    if (s.length && s.every((x) => x === 'learned' || x === 'mastered')) out.add(g.family);
  }
  return out;
}

const SEEN_KEY = 'ff-sky-complete';
/**
 * Which completed families still need their celebration. Kept on this device
 * only: the first time the sky is shown, everything already complete counts as
 * seen, so an existing child isn't greeted with a backlog of fireworks.
 */
export function pendingCelebrations(complete: Set<string>, store: Pick<Storage, 'getItem' | 'setItem'> | null): string[] {
  if (!store) return [];
  const raw = store.getItem(SEEN_KEY);
  if (raw === null) {
    store.setItem(SEEN_KEY, JSON.stringify([...complete]));
    return [];
  }
  let seen: string[] = [];
  try {
    seen = JSON.parse(raw);
  } catch {
    /* start again */
  }
  return [...complete].filter((f) => !seen.includes(f));
}
export function markCelebrated(family: string, store: Pick<Storage, 'getItem' | 'setItem'> | null) {
  if (!store) return;
  let seen: string[] = [];
  try {
    seen = JSON.parse(store.getItem(SEEN_KEY) ?? '[]');
  } catch {
    /* start again */
  }
  if (!seen.includes(family)) store.setItem(SEEN_KEY, JSON.stringify([...seen, family]));
}
const storage = (): Storage | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};

export function SkyMapHome({ c, tonight }: { c: Controller; tonight: string | null }) {
  const fams = skyFamilies(c);
  const key = fams.map((f) => f.family + ':' + f.cardIds.length).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const groups = useMemo(() => layoutSky(fams), [key]);
  const deckOf = new Map(fams.map((f) => [f.family, f.deck]));
  const cardById = new Map(c.cards.map((x) => [x.id, x]));
  const state = (id: string) => {
    const card = cardById.get(id);
    return card ? learnState(card, c.states, c.settings) : 'locked';
  };
  const visible = new Set(fams.filter((f) => c.settings.unlockedFamilies.includes(f.family)).map((f) => f.family));
  const next = fams.find((f) => !visible.has(f.family))?.family ?? null;
  const complete = completeFamilies(
    groups.filter((g) => visible.has(g.family)),
    state,
  );
  const [celebrate, setCelebrate] = useState<string | null>(null);
  const [banner, setBanner] = useState<MapGroup | null>(null);
  const completeKey = [...complete].join(',');
  useEffect(() => {
    const todo = pendingCelebrations(complete, storage());
    if (todo.length) setCelebrate(todo[0]);
  }, [completeKey]);
  useEffect(() => {
    if (!banner) return;
    const t = setTimeout(() => setBanner(null), 5200);
    return () => clearTimeout(t);
  }, [banner]);

  const name = (g: MapGroup, done: boolean) => (done ? `The ${g.figure}` : skyName(deckOf.get(g.family), g.family));
  return (
    <>
      <StarMap
        groups={groups}
        level={(id) => starLevel(state(id))}
        visible={visible}
        next={next}
        complete={complete}
        tonight={tonight}
        name={name}
        prompt={(id) => cardById.get(id)?.prompt ?? ''}
        celebrate={celebrate}
        onCelebrate={(g) => {
          markCelebrated(g.family, storage());
          setTimeout(() => setBanner(g), matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 0 : 2400);
        }}
      />
      {banner && (
        <div class="map-banner" role="status" data-testid="celebration">
          <div class="kicker">A new constellation!</div>
          <div class="big">The {banner.figure}</div>
          <div class="small">{skyName(deckOf.get(banner.family), banner.family)}: every star is shining</div>
        </div>
      )}
    </>
  );
}
