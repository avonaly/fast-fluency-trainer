import { describe, expect, it } from 'vitest';
import { BackupError } from '../src/core/backup';
import { DeckError, familyOrder, deckCards, validateDeck } from '../src/core/deck';
import { addSubDeck, multiplicationDeck } from '../src/core/defaultDecks';
import { computeUnlocks, familyProgress } from '../src/core/unlock';
import type { CardState, DeckFile } from '../src/core/types';
import { DAY, FakeClock, local, makeController, runSession } from './helpers';

const fakeState = (cardId: string, stability: number): CardState => ({
  cardId,
  due: new Date().toISOString(),
  stability,
  difficulty: 5,
  scheduledDays: 1,
  reps: 3,
  lapses: 0,
  state: 2,
  lastReview: new Date().toISOString(),
  consecutiveCorrect: 3,
  introducedAt: new Date().toISOString(),
});

describe('built-in decks', () => {
  it('multiplication: tables 2–12, × 1–12, 2s 10s 5s first', () => {
    const d = multiplicationDeck();
    expect(d.cards).toHaveLength(132);
    expect(familyOrder(deckCards(d)).slice(0, 3)).toEqual(['mul-2', 'mul-10', 'mul-5']);
    expect(d.cards.find((c) => c.id === 'mul-7-8')).toMatchObject({ prompt: '7 × 8', answer: 56, partner: 'mul-8-7' });
  });

  it('addition and subtraction to 20: 100 + 100 facts, every partner exists', () => {
    const d = addSubDeck();
    expect(d.cards).toHaveLength(200);
    const ids = new Set(d.cards.map((c) => c.id));
    expect(ids.size).toBe(200);
    for (const c of d.cards) if (c.partner) expect(ids.has(c.partner)).toBe(true);
    for (const c of d.cards) {
      const [a, b] = c.prompt.split(/ [+−] /).map(Number);
      expect(c.prompt.includes('+') ? a + b : a - b).toBe(c.answer);
      expect(c.answer).toBeGreaterThanOrEqual(0);
    }
    expect(familyOrder(deckCards(d)).slice(0, 4)).toEqual(['add-plus12', 'sub-plus12', 'add-doubles', 'sub-doubles']);
  });

  it('both built-in decks validate', () => {
    expect(() => validateDeck(multiplicationDeck())).not.toThrow();
    expect(() => validateDeck(addSubDeck())).not.toThrow();
  });
});

describe('deck validation', () => {
  const ok = { deckId: 'x', name: 'X', version: 1, cards: [{ id: 'a', prompt: '1+1', answer: 2, family: 'f', order: 1 }] };
  it('accepts a minimal deck', () => expect(validateDeck(ok).cards).toHaveLength(1));
  it.each([
    [{ ...ok, deckId: '' }, /deckId/],
    [{ ...ok, cards: [] }, /cards/],
    [{ ...ok, cards: [{ ...ok.cards[0], answer: -1 }] }, /answer/],
    [{ ...ok, cards: [{ ...ok.cards[0], answer: 2.5 }] }, /answer/],
    [{ ...ok, cards: [ok.cards[0], ok.cards[0]] }, /Duplicate/],
  ])('rejects bad deck %#', (deck, msg) => {
    expect(() => validateDeck(deck)).toThrow(DeckError);
    expect(() => validateDeck(deck)).toThrow(msg);
  });
});

describe('unlocking', () => {
  const cards = deckCards(multiplicationDeck());

  it('the next family unlocks only when ≥80% of the previous one reach stability ≥ 7 days', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    const s = c.settings;
    expect(s.unlockedFamilies).toEqual(['mul-2', 'add-plus12']);
    const twos = cards.filter((x) => x.family === 'mul-2');
    const states = new Map<string, CardState>();
    // 9 of 12 learned = 75%: stays locked.
    twos.slice(0, 9).forEach((x) => states.set(x.id, fakeState(x.id, 10)));
    twos.slice(9).forEach((x) => states.set(x.id, fakeState(x.id, 3)));
    expect(familyProgress(cards, 'mul-2', states, s)).toBe(0.75);
    expect(computeUnlocks(cards, states, s)).not.toContain('mul-10');
    // 10 of 12 = 83%: unlocks mul-10, but not mul-5 (mul-10 not learned).
    states.set(twos[9].id, fakeState(twos[9].id, 7));
    const u = computeUnlocks(cards, states, s);
    expect(u).toContain('mul-10');
    expect(u).not.toContain('mul-5');
  });

  it('suspended cards do not count against the threshold', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    const twos = cards.filter((x) => x.family === 'mul-2');
    const states = new Map<string, CardState>();
    twos.slice(0, 8).forEach((x) => states.set(x.id, fakeState(x.id, 10)));
    const s = { ...c.settings, suspendedCards: twos.slice(10).map((x) => x.id) };
    expect(familyProgress(cards, 'mul-2', states, s)).toBe(0.8);
    expect(computeUnlocks(cards, states, s)).toContain('mul-10');
  });

  it('with real practice, the 10s unlock after the 2s are learned (and not before)', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    await c.updateSettings({ deckOrder: ['mul', 'addsub'], decks: { ...c.settings.decks, addsub: { ...c.settings.decks.addsub, enabled: false } } });
    let unlockedOn = -1;
    for (let d = 0; d < 30 && unlockedOn < 0; d++) {
      clock.t = local(2026, 12, 1, 17) + d * DAY;
      await runSession(c, clock);
      if (c.settings.unlockedFamilies.includes('mul-10')) unlockedOn = d;
    }
    expect(unlockedOn).toBeGreaterThanOrEqual(3); // needs at least 10 of 12 introduced (4 days: d = 0..3)
    expect(familyProgress(c.cards, 'mul-2', c.states, c.settings)).toBeGreaterThanOrEqual(0.8);
  });

  it('parent can unlock the next family now', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    expect(await c.unlockNext('mul')).toBe('mul-10');
    expect(c.settings.unlockedFamilies).toContain('mul-10');
  });
});

describe('deck re-import and backup', () => {
  it('re-importing an updated deck keeps progress on unchanged ids', async () => {
    const clock = new FakeClock(local(2026, 12, 1, 17));
    const { c } = await makeController(clock);
    const deck: DeckFile = {
      deckId: 'custom',
      name: 'Custom',
      version: 1,
      cards: [
        { id: 'k-1', prompt: '6 × 7', answer: 42, family: 'k', order: 1 },
        { id: 'k-2', prompt: '7 × 7', answer: 49, family: 'k', order: 2 },
      ],
    };
    await c.importDeck(deck);
    await c.updateSettings({ deckOrder: ['custom', 'mul', 'addsub'] });
    await runSession(c, clock);
    const before = c.states.get('k-1');
    expect(before).toBeDefined();
    await c.importDeck({
      ...deck,
      version: 2,
      cards: [
        { id: 'k-1', prompt: '6 × 7', answer: 42, family: 'k', order: 1 },
        { id: 'k-3', prompt: '8 × 7', answer: 56, family: 'k', order: 3 },
      ],
    });
    expect(c.states.get('k-1')).toEqual(before);
    expect(c.cards.find((x) => x.id === 'k-3')).toBeDefined();
    expect(c.cards.find((x) => x.id === 'k-2')).toBeUndefined();
    expect(c.decks.find((d) => d.deckId === 'custom')!.version).toBe(2);
  });

  it('backup export then import into an empty database yields identical state', async () => {
    const clock = new FakeClock(local(2026, 11, 1, 17));
    const { c } = await makeController(clock);
    for (let d = 0; d < 20; d++) {
      clock.t = local(2026, 11, 1, 17) + d * DAY;
      await runSession(c, clock, (x) => (x.order % 5 === 0 ? x.answer + 1 : x.answer));
    }
    await c.toggleSuspendCard('mul-2-7');
    await c.updateSettings({ newPerDay: 4, requestRetention: 0.92 });
    const json = JSON.parse(JSON.stringify(c.backup()));

    const clock2 = new FakeClock(clock.t);
    const { c: c2 } = await makeController(clock2);
    await c2.restore(json);
    expect(c2.settings).toEqual(c.settings);
    expect(c2.decks).toEqual(c.decks);
    expect([...c2.events].sort((a, b) => a.id.localeCompare(b.id))).toEqual(
      [...c.events].sort((a, b) => a.id.localeCompare(b.id)),
    );
    expect(c2.states).toEqual(c.states);
    expect(c2.plan().queue.map((x) => x.id)).toEqual(c.plan().queue.map((x) => x.id));
  });

  it('rejects a file that is not a backup', async () => {
    const clock = new FakeClock(local(2026, 11, 1, 17));
    const { c } = await makeController(clock);
    await expect(c.restore({ hello: 1 })).rejects.toThrow(BackupError);
  });

  it('reset progress appends events and returns cards to new', async () => {
    const clock = new FakeClock(local(2026, 11, 1, 17));
    const { c } = await makeController(clock);
    await runSession(c, clock);
    const n = c.events.length;
    await c.resetAll();
    expect(c.states.size).toBe(0);
    expect(c.events.length).toBe(n + 3); // three reset events; nothing deleted
    expect(c.settings.unlockedFamilies).toEqual(['mul-2', 'add-plus12']);
  });
});

describe('docs/example-deck.json', () => {
  it('is a valid deck', async () => {
    const { readFileSync } = await import('node:fs');
    const d = validateDeck(JSON.parse(readFileSync(new URL('../docs/example-deck.json', import.meta.url), 'utf8')));
    expect(d.cards.length).toBeGreaterThan(0);
  });
});
