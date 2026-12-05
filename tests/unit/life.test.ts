import { describe, expect, it } from 'vitest';
import {
  CMDR_LETHAL,
  DEFAULT_LIFE,
  DEFAULT_PLAYERS,
  HISTORY_LIMIT,
  LIFE_KEY,
  LIFE_PRESETS,
  PALETTE,
  POISON_LETHAL,
  applyChange,
  setLayout,
  setOpponents,
  SOLO_OPPONENTS,
  orientationFor,
  changeLife,
  contrastWithWhite,
  counter,
  defaultSetup,
  emptyLife,
  gameFromDefaults,
  isDead,
  loadLife,
  newGame,
  parseStartingLife,
  randomSeat,
  resetGame,
  saveLife,
  seatColor,
  seating,
  setColor,
  setFirst,
  setName,
  setAccent,
  setArt,
  setPartners,
  swapSeats,
  swapSetupSeats,
  undo,
  warnings,
  type Game,
} from '../../src/lib/life';
import type { ArtRef } from '../../src/lib/art';

/** A Storage stand-in that can be told to fail. */
function fakeStorage(initial: Record<string, string> = {}, opts: { failGet?: boolean; failSet?: boolean } = {}): Storage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => {
      if (opts.failGet) throw new Error('blocked');
      return k in data ? data[k] : null;
    },
    setItem: (k: string, v: string) => {
      if (opts.failSet) throw new Error('full');
      data[k] = v;
    },
  } as unknown as Storage & { data: Record<string, string> };
}

describe('LIFE_PRESETS', () => {
  it('offers 20, 30, 40 and 60', () => {
    expect([...LIFE_PRESETS]).toEqual([20, 30, 40, 60]);
  });
});

describe('seating', () => {
  it.each([
    [1, [], [0]],
    [2, [1], [0]],
    [3, [1], [0, 2]],
    [4, [1, 2], [0, 3]],
    [5, [1, 2], [0, 4, 3]],
    [6, [1, 2, 3], [0, 5, 4]],
  ])('%i players: top %j, bottom %j (left to right, turn order clockwise from the bottom left)', (n, top, bottom) => {
    expect(seating(n)).toEqual({ top, bottom, side: [] });
  });

  it.each([
    ['top2', [1, 2], [0, 4, 3], []],
    ['top3', [1, 2, 3], [0, 4], []],
    ['side', [1, 2], [0, 4], [3]],
  ] as const)('5 players, layout %s: top %j, bottom %j, side %j', (layout, top, bottom, side) => {
    expect(seating(5, layout)).toEqual({ top, bottom, side });
  });

  it('ignores the 5-player layout for other counts', () => {
    for (const n of [1, 2, 3, 4, 6]) expect(seating(n, 'side')).toEqual(seating(n));
  });

  it('seats every player exactly once, in every layout', () => {
    for (let n = 1; n <= 6; n++) {
      for (const layout of [undefined, 'top2', 'top3', 'side'] as const) {
        const { top, bottom, side } = seating(n, layout);
        expect([...top, ...bottom, ...side].sort()).toEqual(Array.from({ length: n }, (_, i) => i));
      }
    }
  });
});

describe('orientationFor', () => {
  it.each([
    [1, 'portrait'],
    [2, 'portrait'],
    [3, 'landscape'],
    [4, 'landscape'],
    [5, 'landscape'],
    [6, 'landscape'],
  ] as const)('%i players: %s', (n, o) => {
    expect(orientationFor(n)).toBe(o);
  });
});

describe('5-player layout', () => {
  const five = () => newGame({ ...defaultSetup(), players: 5 });

  it('setLayout sets it, and returns the same game when unchanged', () => {
    const g = setLayout(five(), 'top3');
    expect(g.layout).toBe('top3');
    expect(setLayout(g, 'top3')).toBe(g);
  });

  it('setLayout leaves a game that is not 5 players alone', () => {
    const g = newGame({ ...defaultSetup(), players: 4 });
    expect(setLayout(g, 'side')).toBe(g);
  });

  it('a new game takes the layout from the setup, and reset and swap keep it', () => {
    const g = newGame({ ...defaultSetup(), players: 5, layout: 'side' });
    expect(g.layout).toBe('side');
    expect(resetGame(g).layout).toBe('side');
    expect(swapSeats(g, 0, 1).layout).toBe('side');
    expect(swapSetupSeats({ ...defaultSetup(), players: 5, layout: 'side' }, 0, 1).layout).toBe('side');
  });

  it('survives a save and load, and a save from before the layout existed loads without one', () => {
    const st = fakeStorage();
    const store = emptyLife();
    store.game = setLayout(five(), 'top3');
    store.setup = { ...store.setup, layout: 'side' };
    saveLife(st, store);
    const back = loadLife(st).store;
    expect(back.game?.layout).toBe('top3');
    expect(back.setup.layout).toBe('side');
    const old = fakeStorage({ [LIFE_KEY]: JSON.stringify({ version: 1, game: { startingLife: 40, players: [{ name: 'A', life: 40 }, { name: 'B', life: 40 }] }, setup: { players: 2 } }) });
    const loaded = loadLife(old).store;
    expect(loaded.game?.layout).toBeUndefined();
    expect(loaded.setup.layout).toBeUndefined();
  });

  it('drops a layout it does not know', () => {
    const st = fakeStorage({ [LIFE_KEY]: JSON.stringify({ version: 1, game: { startingLife: 40, layout: 'diagonal', players: [{ name: 'A', life: 40 }] }, setup: { layout: 7 } }) });
    const loaded = loadLife(st).store;
    expect(loaded.game?.layout).toBeUndefined();
    expect(loaded.setup.layout).toBeUndefined();
  });
});

describe('newGame', () => {
  it('starts every player at the starting life with default names', () => {
    const g = newGame({ players: 3, startingLife: 30, names: [], colors: [] });
    expect(g.players.map((p) => p.life)).toEqual([30, 30, 30]);
    expect(g.players.map((p) => p.name)).toEqual(['Player 1', 'Player 2', 'Player 3']);
    expect(g.startingLife).toBe(30);
  });

  it('uses set names, falls back for blank ones, and cuts long ones to 24 characters', () => {
    const g = newGame({ players: 3, startingLife: 40, names: ['Alex', '   ', 'x'.repeat(40)], colors: [] });
    expect(g.players[0].name).toBe('Alex');
    expect(g.players[1].name).toBe('Player 2');
    expect(g.players[2].name).toBe('x'.repeat(24));
  });
});

describe('changeLife', () => {
  it('changes only the chosen player and leaves the old game untouched', () => {
    const g = newGame({ ...defaultSetup(), players: 4 });
    const next = changeLife(g, 2, -10);
    expect(next.players.map((p) => p.life)).toEqual([40, 40, 30, 40]);
    expect(g.players[2].life).toBe(40);
  });

  it('goes below zero (nobody is eliminated automatically) and stops at the limits', () => {
    let g = newGame({ players: 1, startingLife: 1, names: [], colors: [] });
    g = changeLife(g, 0, -5);
    expect(g.players[0].life).toBe(-4);
    g = changeLife(g, 0, -100000);
    expect(g.players[0].life).toBe(-9999);
    g = changeLife(g, 0, 100000);
    expect(g.players[0].life).toBe(9999);
  });

  it('ignores a player that does not exist', () => {
    const g = newGame(defaultSetup());
    expect(changeLife(g, 9, 1)).toEqual(g);
  });
});

describe('parseStartingLife', () => {
  it.each([
    ['40', 40],
    [' 25 ', 25],
    ['1', 1],
    ['999', 999],
  ])('accepts %j', (text, n) => expect(parseStartingLife(text)).toBe(n));

  it.each(['', '0', '-5', '1000', '12.5', 'abc', '4e2', '1 2'])('rejects %j', (text) => expect(parseStartingLife(text)).toBeNull());
});

describe('loadLife and saveLife', () => {
  describe('profiles', () => {
    const profile = (id: string, extra: Record<string, unknown> = {}) => ({ id, name: `N${id}`, ...extra });
    const loadRaw = (raw: unknown) => loadLife(fakeStorage({ [LIFE_KEY]: JSON.stringify(raw) })).store;

    it('a store saved without profiles loads with none', () => {
      const s = loadRaw({ version: 1, game: null, setup: {}, defaults: {} });
      expect(s.profiles ?? []).toEqual([]);
      expect(loadLife(fakeStorage()).store.profiles ?? []).toEqual([]);
    });

    it('junk loads clean: bad entries dropped, duplicates removed, capped at 12', () => {
      expect(loadRaw({ version: 1, profiles: 'x' }).profiles ?? []).toEqual([]);
      expect(loadRaw({ version: 1, profiles: { id: 'a', name: 'b' } }).profiles ?? []).toEqual([]);
      const junk = [7, null, { id: 'a' }, profile('b', { accent: 'red', art: { id: 'x' } }), profile('b'), ...Array.from({ length: 500 }, (_, i) => profile(`p${i}`))];
      const out = loadRaw({ version: 1, profiles: junk }).profiles!;
      expect(out).toHaveLength(12);
      expect(out[0]).toEqual({ id: 'b', name: 'Nb' });
    });

    it('round-trips through saveLife', () => {
      const s = fakeStorage();
      const store = emptyLife();
      store.profiles = [{ id: 'p1', name: 'Ann', accent: '#123456', art: { id: 'i', cardId: 'c', name: 'Edgar', artist: 'Eric', url: 'https://cards.scryfall.io/a.jpg' } }, { id: 'p2', name: 'Bo' }];
      expect(saveLife(s, store)).toBe(true);
      expect(loadLife(s).store.profiles).toEqual(store.profiles);
    });

    it('a future-version store still leaves the saved data alone and loads no profiles', () => {
      const r = loadLife(fakeStorage({ [LIFE_KEY]: JSON.stringify({ version: 2, profiles: [profile('a')] }) }));
      expect(r.future).toBe(true);
      expect(r.store.profiles ?? []).toEqual([]);
    });
  });

  it('starts empty when nothing is saved', () => {
    const r = loadLife(fakeStorage());
    expect(r).toMatchObject({ persistent: true, future: false });
    expect(r.store).toEqual(emptyLife());
    expect(r.store.game).toBeNull();
  });

  it('round-trips a game and the setup', () => {
    const s = fakeStorage();
    const store = emptyLife();
    store.setup = { players: 3, startingLife: 30, names: ['A', 'B', 'C'], colors: [2, 0, 7] };
    store.game = changeLife(newGame(store.setup), 1, -4);
    expect(saveLife(s, store)).toBe(true);
    const back = loadLife(s).store;
    expect(back.game?.players.map((p) => p.life)).toEqual([30, 26, 30]);
    expect(back.setup).toEqual(store.setup);
  });

  it('works without storage: not persistent, nothing thrown', () => {
    expect(loadLife(null).persistent).toBe(false);
    expect(loadLife(fakeStorage({}, { failGet: true })).persistent).toBe(false);
    expect(saveLife(null, emptyLife())).toBe(false);
  });

  it('reports a failed save (storage full)', () => {
    expect(saveLife(fakeStorage({}, { failSet: true }), emptyLife())).toBe(false);
  });

  it('copies text that is not JSON to a backup key and starts empty', () => {
    const s = fakeStorage({ [LIFE_KEY]: '{oops' });
    const r = loadLife(s);
    expect(r.store.game).toBeNull();
    expect(s.data[`${LIFE_KEY}:backup`]).toBe('{oops');
  });

  it('also backs up JSON that is not an object', () => {
    const s = fakeStorage({ [LIFE_KEY]: '5' });
    expect(loadLife(s).store.game).toBeNull();
    expect(s.data[`${LIFE_KEY}:backup`]).toBe('5');
  });

  it.each([
    ['seven players', { players: Array.from({ length: 7 }, () => ({ name: 'x', life: 40 })) }],
    ['no players', { players: [] }],
    ['players not an array', { players: 'many' }],
    ['a life total that is a string', { players: [{ name: 'x', life: '40' }] }],
    ['a life total that is not finite', { players: [{ name: 'x', life: null }] }],
    ['a player that is not an object', { players: [4] }],
  ])('drops a saved game with %s', (_label, game) => {
    const s = fakeStorage({ [LIFE_KEY]: JSON.stringify({ version: 1, game: { startingLife: 40, ...game }, setup: {} }) });
    expect(loadLife(s).store.game).toBeNull();
  });

  it('clamps long names, and rounds and limits life totals', () => {
    const raw = { version: 1, game: { startingLife: 40, players: [{ name: 'y'.repeat(80), life: 12.6 }, { name: 'ok', life: 1e9 }] }, setup: {} };
    const g = loadLife(fakeStorage({ [LIFE_KEY]: JSON.stringify(raw) })).store.game!;
    expect(g.players[0]).toMatchObject({ name: 'y'.repeat(24), life: 13 });
    expect(g.players[1].life).toBe(9999);
  });

  it('repairs a bad setup to defaults', () => {
    const raw = { version: 1, game: null, setup: { players: 9, startingLife: 'lots', names: [1, 'ok'] } };
    const { setup } = loadLife(fakeStorage({ [LIFE_KEY]: JSON.stringify(raw) })).store;
    expect(setup.players).toBe(2);
    expect(setup.startingLife).toBe(40);
    expect(setup.names).toEqual(['', 'ok']);
    expect(setup.colors).toEqual([]);
  });

  it('ignores a game saved by a newer version, and says so, without touching it', () => {
    const raw = JSON.stringify({ version: 2, game: { whatever: true } });
    const s = fakeStorage({ [LIFE_KEY]: raw });
    const r = loadLife(s);
    expect(r.future).toBe(true);
    expect(r.store.game).toBeNull();
    expect(s.data[LIFE_KEY]).toBe(raw);
  });
});

describe('defaults', () => {
  const pair = { players: 2, startingLife: 40 };
  const loadWith = (defaults: unknown) => loadLife(fakeStorage({ [LIFE_KEY]: JSON.stringify({ version: 1, game: null, setup: {}, defaults }) })).store;

  it('start at 2 players and 40 life', () => {
    expect(DEFAULT_PLAYERS).toBe(2);
    expect(defaultSetup()).toMatchObject({ players: 2, startingLife: 40 });
    expect(emptyLife().setup).toMatchObject({ players: 2, startingLife: 40 });
    expect(emptyLife().defaults).toEqual(pair);
    expect(emptyLife().version).toBe(1);
  });

  it('load as the default pair from a store saved before defaults existed', () => {
    const raw = { version: 1, game: null, setup: { players: 3, startingLife: 30, names: [], colors: [] } };
    expect(loadLife(fakeStorage({ [LIFE_KEY]: JSON.stringify(raw) })).store.defaults).toEqual(pair);
  });

  it('load as saved', () => {
    expect(loadWith({ players: 4, startingLife: 30 }).defaults).toEqual({ players: 4, startingLife: 30 });
  });

  it('round-trip through saveLife', () => {
    const s = fakeStorage();
    const store = emptyLife();
    store.defaults = { players: 5, startingLife: 25 };
    saveLife(s, store);
    expect(loadLife(s).store.defaults).toEqual({ players: 5, startingLife: 25 });
  });

  it.each([
    ['players 0', { players: 0, startingLife: 30 }, { players: 2, startingLife: 30 }],
    ['players 7', { players: 7, startingLife: 30 }, { players: 2, startingLife: 30 }],
    ['players a string', { players: '4', startingLife: 30 }, { players: 2, startingLife: 30 }],
    ['players null', { players: null, startingLife: 30 }, { players: 2, startingLife: 30 }],
    ['players 2.6 (rounds to 3)', { players: 2.6, startingLife: 30 }, { players: 3, startingLife: 30 }],
    ['life 0 (clamps to 1)', { players: 4, startingLife: 0 }, { players: 4, startingLife: 1 }],
    ['life 1000 (clamps to 999)', { players: 4, startingLife: 1000 }, { players: 4, startingLife: 999 }],
    ['life NaN', { players: 4, startingLife: NaN }, { players: 4, startingLife: 40 }],
    ['life a string', { players: 4, startingLife: 'lots' }, { players: 4, startingLife: 40 }],
    ['an empty object', {}, pair],
    ['null', null, pair],
    ['an array', [4, 30], pair],
    ['a number', 4, pair],
  ])('with %s load as a repaired pair, never throwing', (_label, raw, expected) => {
    expect(loadWith(raw).defaults).toEqual(expected);
  });

  it('are left as the default pair, with the saved copy untouched, for a store from a newer version', () => {
    const raw = JSON.stringify({ version: 2, game: { whatever: true }, defaults: { players: 4, startingLife: 30 } });
    const s = fakeStorage({ [LIFE_KEY]: raw });
    const r = loadLife(s);
    expect(r.future).toBe(true);
    expect(r.store.game).toBeNull();
    expect(r.store.defaults).toEqual(pair);
    expect(s.data[LIFE_KEY]).toBe(raw);
  });
});

describe('gameFromDefaults', () => {
  it('takes players and life from defaults, names and colors from setup by seat', () => {
    const store = emptyLife();
    store.defaults = { players: 3, startingLife: 30 };
    store.setup = { players: 6, startingLife: 20, names: ['Ann', '', 'Cy'], colors: [5, -1, 2] };
    const g = gameFromDefaults(store);
    expect(g.startingLife).toBe(30);
    expect(g.players.map((p) => p.life)).toEqual([30, 30, 30]);
    expect(g.players.map((p) => p.name)).toEqual(['Ann', 'Player 2', 'Cy']);
    expect(g.players.map((p) => p.color)).toEqual([5, 1, 2]);
  });

  it('falls back to "Player N" and the seat color past the saved list', () => {
    const store = emptyLife();
    store.defaults = { players: 4, startingLife: 40 };
    store.setup = { players: 2, startingLife: 40, names: ['Ann'], colors: [6] };
    const g = gameFromDefaults(store);
    expect(g.players.map((p) => p.name)).toEqual(['Ann', 'Player 2', 'Player 3', 'Player 4']);
    expect(g.players.map((p) => p.color)).toEqual([6, 1, 2, 3]);
  });

  it('gives the plain default game (2 players, 40 life) from an empty store', () => {
    const g = gameFromDefaults(emptyLife());
    expect(g.players).toHaveLength(2);
    expect(g.players.map((p) => p.life)).toEqual([40, 40]);
    expect(g.history).toEqual([]);
    expect(g.first).toBeNull();
  });
});

describe('tile colors', () => {
  it('offers eight swatches that all keep white text readable (WCAG AA, 4.5:1)', () => {
    expect(PALETTE).toHaveLength(8);
    for (const c of PALETTE) expect(contrastWithWhite(c.hex), c.name).toBeGreaterThanOrEqual(4.5);
  });

  it('computes known contrast ratios', () => {
    expect(contrastWithWhite('#000000')).toBeCloseTo(21, 0);
    expect(contrastWithWhite('#ffffff')).toBeCloseTo(1, 5);
  });
});

const three = (): Game => newGame({ players: 3, startingLife: 40, names: ['Ann', 'Ben', 'Cy'], colors: [] });
const cmdr = (from: number, slot: 0 | 1 = 0) => ({ kind: 'cmdr', from, slot }) as const;

describe('poison', () => {
  it('counts up from zero, never below, and stops at 99', () => {
    let g = three();
    g = applyChange(g, 0, { kind: 'poison' }, 3);
    expect(g.players[0].poison).toBe(3);
    g = applyChange(g, 0, { kind: 'poison' }, -10);
    expect(g.players[0].poison).toBe(0);
    g = applyChange(g, 0, { kind: 'poison' }, 500);
    expect(g.players[0].poison).toBe(99);
  });

  it('leaves life alone', () => {
    const g = applyChange(three(), 1, { kind: 'poison' }, 5);
    expect(g.players.map((p) => p.life)).toEqual([40, 40, 40]);
  });
});

describe('commander damage', () => {
  it('is tracked per opponent and never touches life', () => {
    let g = three();
    g = applyChange(g, 0, cmdr(1), 4);
    g = applyChange(g, 0, cmdr(2), 7);
    expect(g.players[0].cmdr).toEqual({ '1:0': 4, '2:0': 7 });
    expect(g.players[0].life).toBe(40);
  });

  it('refuses damage from yourself, from nobody, and from a partner that is not set', () => {
    const g = three();
    expect(applyChange(g, 0, cmdr(0), 1)).toBe(g);
    expect(applyChange(g, 0, cmdr(7), 1)).toBe(g);
    expect(applyChange(g, 0, cmdr(1, 1), 1)).toBe(g);
  });

  it('tracks a partner pair separately', () => {
    let g = setPartners(three(), 1, true);
    g = applyChange(g, 0, cmdr(1, 0), 12);
    g = applyChange(g, 0, cmdr(1, 1), 3);
    expect(g.players[0].cmdr).toEqual({ '1:0': 12, '1:1': 3 });
  });

  it('turning partners off drops that partner\'s damage and its undo entries, and keeps the rest', () => {
    let g = setPartners(three(), 1, true);
    g = applyChange(g, 0, cmdr(1, 0), 2);
    g = applyChange(g, 0, cmdr(1, 1), 3);
    g = applyChange(g, 2, cmdr(1, 1), 4);
    g = setPartners(g, 1, false);
    expect(g.players[0].cmdr).toEqual({ '1:0': 2 });
    expect(g.players[2].cmdr).toEqual({});
    expect(g.players[1].partners).toBe(false);
    expect(g.history).toHaveLength(1);
    expect(undo(g).players[0].cmdr).toEqual({});
  });
});

describe('warnings (nothing is ever eliminated)', () => {
  it.each([
    [1, false],
    [0, true],
    [-3, true],
  ])('life %i warns: %s', (life, warns) => {
    const g = applyChange(newGame({ players: 1, startingLife: 1, names: [], colors: [] }), 0, { kind: 'life' }, life - 1);
    expect(warnings(g, 0).includes('Life 0 or below')).toBe(warns);
  });

  it(`poison warns from ${POISON_LETHAL}, not at ${POISON_LETHAL - 1}`, () => {
    let g = applyChange(three(), 0, { kind: 'poison' }, POISON_LETHAL - 1);
    expect(warnings(g, 0)).toEqual([]);
    g = applyChange(g, 0, { kind: 'poison' }, 1);
    expect(warnings(g, 0)).toEqual(['Poison 10']);
  });

  it(`commander damage warns from ${CMDR_LETHAL} per commander, not at ${CMDR_LETHAL - 1}`, () => {
    let g = applyChange(three(), 0, cmdr(1), CMDR_LETHAL - 1);
    expect(warnings(g, 0)).toEqual([]);
    g = applyChange(g, 0, cmdr(1), 1);
    expect(warnings(g, 0)).toEqual(['Commander damage 21 from Ben']);
  });

  it('judges each commander of a partner pair on its own, so 15 + 15 does not warn', () => {
    let g = setPartners(three(), 1, true);
    g = applyChange(g, 0, cmdr(1, 0), 15);
    g = applyChange(g, 0, cmdr(1, 1), 15);
    expect(warnings(g, 0)).toEqual([]);
    g = applyChange(g, 0, cmdr(1, 1), 6);
    expect(warnings(g, 0)).toEqual(["Commander damage 21 from Ben's partner"]);
  });

  it('keeps counting after a warning', () => {
    let g = applyChange(three(), 0, { kind: 'poison' }, 10);
    g = applyChange(g, 0, { kind: 'poison' }, 1);
    expect(g.players[0].poison).toBe(11);
  });
});

describe('isDead (the same three lethal sources warnings lists)', () => {
  const partnered = () => setPartners(three(), 1, true);
  const life = (n: number) => applyChange(three(), 0, { kind: 'life' }, n - 40);
  it.each([
    ['life 0', () => life(0), true, ['Life 0 or below']],
    ['life -5', () => life(-5), true, ['Life 0 or below']],
    ['life 1', () => life(1), false, []],
    ['poison 10', () => applyChange(three(), 0, { kind: 'poison' }, 10), true, ['Poison 10']],
    ['poison 9', () => applyChange(three(), 0, { kind: 'poison' }, 9), false, []],
    ['commander 21 from slot 0', () => applyChange(three(), 0, cmdr(1), 21), true, ['Commander damage 21 from Ben']],
    ['commander 21 from the partner slot', () => applyChange(partnered(), 0, cmdr(1, 1), 21), true, ["Commander damage 21 from Ben's partner"]],
    ['commander 20', () => applyChange(three(), 0, cmdr(1), 20), false, []],
    ['15 + 15 from a partner pair', () => applyChange(applyChange(partnered(), 0, cmdr(1, 0), 15), 0, cmdr(1, 1), 15), false, []],
  ] as const)('%s: dead %s, warnings unchanged', (_name, make, dead, said) => {
    const g = make();
    expect(isDead(g, 0)).toBe(dead);
    expect(warnings(g, 0)).toEqual(said);
  });

  it('is judged per seat: a dead seat does not make its neighbours dead', () => {
    const g = life(0);
    expect([isDead(g, 0), isDead(g, 1), isDead(g, 2)]).toEqual([true, false, false]);
  });

  it('is false for a seat that does not exist', () => {
    const g = three();
    expect(isDead(g, -1)).toBe(false);
    expect(isDead(g, 3)).toBe(false);
    expect(isDead(g, 1.5)).toBe(false);
    expect(isDead(g, Number.NaN)).toBe(false);
  });

  it('follows undo and reset: derived from the counters, never stored', () => {
    const g = life(0);
    expect(isDead(undo(g), 0)).toBe(false);
    expect(isDead(resetGame(g), 0)).toBe(false);
    expect('dead' in g.players[0]).toBe(false);
  });
});

describe('undo', () => {
  it('does nothing with an empty history', () => {
    const g = three();
    expect(undo(g)).toBe(g);
  });

  it('puts back the last change by anyone, most recent first', () => {
    let g = three();
    g = changeLife(g, 0, -3);
    g = applyChange(g, 1, { kind: 'poison' }, 2);
    g = applyChange(g, 2, cmdr(0), 5);
    g = undo(g);
    expect(g.players[2].cmdr).toEqual({});
    g = undo(g);
    expect(g.players[1].poison).toBe(0);
    g = undo(g);
    expect(g.players[0].life).toBe(40);
    expect(g.history).toEqual([]);
  });

  it('does not record a change that did not change anything', () => {
    let g = applyChange(three(), 0, { kind: 'poison' }, -1);
    expect(g.history).toEqual([]);
    g = changeLife(newGame({ players: 1, startingLife: 9999, names: [], colors: [] }), 0, 5);
    expect(g.history).toEqual([]);
  });

  it('restores the exact earlier value after a clamped change', () => {
    let g = changeLife(newGame({ players: 1, startingLife: 9998, names: [], colors: [] }), 0, 50);
    expect(g.players[0].life).toBe(9999);
    expect(undo(g).players[0].life).toBe(9998);
  });

  it(`keeps only the last ${HISTORY_LIMIT} changes`, () => {
    let g = newGame({ players: 1, startingLife: 100, names: [], colors: [] });
    for (let i = 0; i < HISTORY_LIMIT + 10; i++) g = changeLife(g, 0, -1);
    expect(g.history).toHaveLength(HISTORY_LIMIT);
    for (let i = 0; i < HISTORY_LIMIT; i++) g = undo(g);
    expect(g.players[0].life).toBe(100 - 10);
    expect(undo(g)).toBe(g);
  });

  it('leaves the old game untouched', () => {
    const g = changeLife(three(), 0, -1);
    undo(g);
    expect(g.players[0].life).toBe(39);
    expect(g.history).toHaveLength(1);
  });
});

describe('resetGame', () => {
  it('puts every counter back, keeps names and partners, and forgets the history so undo has nothing', () => {
    let g = setPartners(three(), 1, true);
    g = changeLife(g, 0, -12);
    g = applyChange(g, 0, { kind: 'poison' }, 4);
    g = applyChange(g, 0, cmdr(1, 1), 6);
    const r = resetGame(g);
    expect(r.players.map((p) => [p.name, p.life, p.poison, p.cmdr, p.partners])).toEqual([
      ['Ann', 40, 0, {}, false],
      ['Ben', 40, 0, {}, true],
      ['Cy', 40, 0, {}, false],
    ]);
    expect(r.history).toEqual([]);
    expect(undo(r)).toBe(r);
  });
});

describe('saved counters', () => {
  const roundTrip = (game: unknown) => loadLife(fakeStorage({ [LIFE_KEY]: JSON.stringify({ version: 1, game, setup: {} }) })).store.game;

  it('round-trips poison, commander damage, partners and the undo history', () => {
    let g = setPartners(three(), 1, true);
    g = applyChange(g, 0, { kind: 'poison' }, 2);
    g = applyChange(g, 0, cmdr(1, 1), 6);
    const s = fakeStorage();
    const store = emptyLife();
    store.game = g;
    saveLife(s, store);
    expect(loadLife(s).store.game).toEqual(g);
  });

  it('reads a game saved before these counters existed', () => {
    const g = roundTrip({ startingLife: 40, players: [{ name: 'A', life: 38 }, { name: 'B', life: 40 }] })!;
    expect(g.players[0]).toEqual({ name: 'A', life: 38, poison: 0, partners: false, cmdr: {}, color: 0 });
    expect(g.first).toBeNull();
    expect(g.history).toEqual([]);
  });

  it('repairs bad counters: out-of-range values are limited, impossible rows and non-boolean partners are dropped', () => {
    const g = roundTrip({
      startingLife: 40,
      players: [
        { name: 'A', life: 40, poison: 500, partners: 'yes', cmdr: { '1:0': 5, '0:0': 3, '1:1': 4, '2:1': 2, '9:0': 2, 'x': 1, '1:0 ': 1 } },
        { name: 'B', life: 40, poison: -4, partners: true, cmdr: { '0:1': 200, '0:0': 'lots' } },
        { name: 'C', life: 40 },
      ],
    })!;
    expect(g.players[0].poison).toBe(99);
    expect(g.players[0].partners).toBe(false);
    // Kept: from B, whose commander has a partner. Dropped: from yourself, from C (no partner), from nobody, malformed keys.
    expect(g.players[0].cmdr).toEqual({ '1:0': 5, '1:1': 4 });
    expect(g.players[1].poison).toBe(0);
    expect(g.players[1].cmdr).toEqual({});
  });

  it('drops history entries that are not valid and keeps the valid ones', () => {
    const g = roundTrip({
      startingLife: 40,
      players: [{ name: 'A', life: 39 }, { name: 'B', life: 40 }],
      history: [
        { seat: 0, target: { kind: 'life' }, before: 40 },
        { seat: 5, target: { kind: 'life' }, before: 40 },
        { seat: 0, target: { kind: 'nope' }, before: 1 },
        { seat: 0, target: { kind: 'cmdr', from: 0, slot: 0 }, before: 1 },
        { seat: 0, target: { kind: 'life' }, before: 'x' },
        'junk',
      ],
    })!;
    expect(g.history).toEqual([{ seat: 0, target: { kind: 'life' }, before: 40 }]);
  });

  it('drops a history that is not a list, and cuts a long one to the last 50', () => {
    expect(roundTrip({ startingLife: 40, players: [{ name: 'A', life: 40 }], history: 'many' })!.history).toEqual([]);
    const many = Array.from({ length: 80 }, (_, i) => ({ seat: 0, target: { kind: 'life' }, before: i }));
    const g = roundTrip({ startingLife: 40, players: [{ name: 'A', life: 40 }], history: many })!;
    expect(g.history).toHaveLength(HISTORY_LIMIT);
    expect(g.history[0].before).toBe(30);
  });
});

describe('names and colors', () => {
  it('gives each seat its own color by default, and uses the setup colors when they are valid', () => {
    const g = newGame({ players: 4, startingLife: 40, names: [], colors: [] });
    expect(g.players.map((p) => p.color)).toEqual([0, 1, 2, 3]);
    const picked = newGame({ players: 4, startingLife: 40, names: [], colors: [5, 5, 99, -1] });
    expect(picked.players.map((p) => p.color)).toEqual([5, 5, 2, 3]);
  });

  it('seatColor falls back to the seat for anything that is not a swatch index', () => {
    for (const bad of [-1, 8, 1.5, NaN, '3', null, undefined]) expect(seatColor(bad, 4)).toBe(4);
    expect(seatColor(7, 0)).toBe(7);
    expect(seatColor(0, 5)).toBe(0);
  });

  it('setName trims, cuts to 24 characters, and falls back to the default for a blank name', () => {
    let g = setName(three(), 0, '  Zed  ');
    expect(g.players[0].name).toBe('Zed');
    g = setName(g, 1, 'y'.repeat(40));
    expect(g.players[1].name).toBe('y'.repeat(24));
    g = setName(g, 2, '   ');
    expect(g.players[2].name).toBe('Player 3');
    expect(setName(g, 9, 'x')).toBe(g);
  });

  it('setColor changes only the color, ignores a bad index, and is not undoable', () => {
    const g = three();
    const next = setColor(g, 1, 6);
    expect(next.players[1].color).toBe(6);
    expect(next.players[0].color).toBe(0);
    expect(next.history).toEqual([]);
    expect(setColor(g, 1, 8)).toBe(g);
    expect(setColor(g, 1, -1)).toBe(g);
    expect(setColor(g, 9, 2)).toBe(g);
  });

  it('keeps names and colors through undo and reset', () => {
    let g = setColor(setName(three(), 0, 'Zed'), 0, 4);
    g = changeLife(g, 0, -3);
    g = undo(g);
    expect(g.players[0]).toMatchObject({ name: 'Zed', color: 4 });
    expect(resetGame(g).players[0]).toMatchObject({ name: 'Zed', color: 4 });
  });

  it('saves and repairs names, colors and the setup colors', () => {
    const raw = { version: 1, game: { startingLife: 40, players: [{ name: 'A', life: 40, color: 6 }, { name: 'B', life: 40, color: 'red' }, { name: 'C', life: 40, color: 40 }] }, setup: { colors: [1, 'x', 9, 3], names: [] } };
    const { store } = loadLife(fakeStorage({ [LIFE_KEY]: JSON.stringify(raw) }));
    expect(store.game!.players.map((p) => p.color)).toEqual([6, 1, 2]);
    expect(store.setup.colors).toEqual([1, -1, -1, 3]);
  });
});

describe('first player', () => {
  it('is nobody until rolled, and setFirst names a seat or clears it', () => {
    const g = three();
    expect(g.first).toBeNull();
    expect(setFirst(g, 2).first).toBe(2);
    expect(setFirst(setFirst(g, 2), null).first).toBeNull();
    expect(setFirst(g, 3)).toBe(g);
    expect(setFirst(g, -1)).toBe(g);
    expect(setFirst(g, 1.5)).toBe(g);
  });

  it('is not an undoable change, and a reset clears it (a restarted game rolls again)', () => {
    const g = setFirst(changeLife(three(), 0, -1), 1);
    expect(g.history).toHaveLength(1);
    expect(undo(g).first).toBe(1);
    expect(resetGame(g).first).toBeNull();
  });

  it('is saved, and dropped when it points at a seat that does not exist', () => {
    const base = { startingLife: 40, players: [{ name: 'A', life: 40 }, { name: 'B', life: 40 }] };
    const load = (first: unknown) => loadLife(fakeStorage({ [LIFE_KEY]: JSON.stringify({ version: 1, game: { ...base, first }, setup: {} }) })).store.game!.first;
    expect(load(1)).toBe(1);
    expect(load(2)).toBeNull();
    expect(load(-1)).toBeNull();
    expect(load('1')).toBeNull();
    expect(load(0.5)).toBeNull();
    expect(load(undefined)).toBeNull();
  });
});

describe('randomSeat', () => {
  it('picks the seat the random number lands on', () => {
    expect(randomSeat(6, () => 0)).toBe(0);
    expect(randomSeat(6, () => 5)).toBe(5);
    expect(randomSeat(6, () => 7)).toBe(1);
    expect(randomSeat(1, () => 123456)).toBe(0);
  });

  it('throws away numbers from the uneven tail so no seat is favoured', () => {
    // 2^32 is not a multiple of 6: 4294967292.. are rejected, the next draw is used.
    const draws = [4294967295, 4294967292, 8];
    expect(randomSeat(6, () => draws.shift()!)).toBe(2);
    expect(draws).toEqual([]);
  });

  it('reaches every seat and stays in range with the real random source', () => {
    const seen = new Set<number>();
    for (let i = 0; i < 400; i++) {
      const n = randomSeat(4);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThan(4);
      seen.add(n);
    }
    expect(seen.size).toBe(4);
  });
});

describe('seat art and accent', () => {
  const art = (over: Partial<ArtRef> = {}): ArtRef => ({ id: 'illus-1', cardId: 'card-1', name: 'Edgar Markov', artist: 'Eric Deschamps', url: 'https://cards.scryfall.io/art_crop/front/a/b/ab.jpg?1', ...over });
  const load = (raw: unknown) => loadLife(fakeStorage({ [LIFE_KEY]: JSON.stringify(raw) })).store;
  const gameWith = (players: unknown[]) => ({ version: 1, game: { startingLife: 40, players }, setup: {} });
  const seat = (extra: Record<string, unknown>) => ({ name: 'A', life: 40, ...extra });

  it('setArt and setAccent return new games, change only that seat, and are not undoable', () => {
    const g = changeLife(three(), 0, -2);
    const a = setArt(g, 1, art());
    expect(a).not.toBe(g);
    expect(a.players[1].art).toEqual(art());
    expect(a.players[0].art).toBeUndefined();
    expect(a.history).toEqual(g.history);
    const b = setAccent(a, 2, '#B3261E');
    expect(b.players[2].accent).toBe('#b3261e');
    expect(b.players[1].accent).toBeUndefined();
    expect(b.history).toEqual(g.history);
    expect(g.players[1].art).toBeUndefined();
  });

  it('null removes the art or accent; removing what is not there changes nothing', () => {
    const g = setAccent(setArt(three(), 0, art()), 0, '#123456');
    const cleared = setAccent(setArt(g, 0, null), 0, null);
    expect(cleared.players[0]).not.toHaveProperty('art');
    expect(cleared.players[0]).not.toHaveProperty('accent');
    expect(setArt(three(), 0, null).players).toEqual(three().players);
  });

  it('ignores a seat that does not exist, a malformed art and a bad accent', () => {
    const g = three();
    expect(setArt(g, 9, art())).toBe(g);
    expect(setAccent(g, 9, '#123456')).toBe(g);
    expect(setArt(g, 0, art({ url: 'http://cards.scryfall.io/x.jpg' }))).toBe(g);
    expect(setAccent(g, 0, 'red')).toBe(g);
    expect(setAccent(g, 0, '#12')).toBe(g);
  });

  it('keeps art and accent through undo, reset and the other setters', () => {
    let g = setAccent(setArt(three(), 0, art()), 0, '#123456');
    g = changeLife(g, 0, -3);
    for (const next of [undo(g), resetGame(g), setName(g, 0, 'Zed'), setColor(g, 0, 3)]) {
      expect(next.players[0].art).toEqual(art());
      expect(next.players[0].accent).toBe('#123456');
    }
  });

  it('round-trips art and accent in the game and the setup', () => {
    const s = fakeStorage();
    const store = emptyLife();
    store.setup = { players: 3, startingLife: 40, names: [], colors: [], arts: [art(), null, art({ id: 'illus-2' })], accents: ['#123456', null, '#abcdef'] };
    store.game = setAccent(setArt(newGame(store.setup), 1, art({ id: 'illus-3' })), 1, '#654321');
    expect(saveLife(s, store)).toBe(true);
    const back = loadLife(s).store;
    expect(back.setup).toEqual(store.setup);
    expect(back.game?.players[1]).toMatchObject({ art: art({ id: 'illus-3' }), accent: '#654321' });
    expect(back.game?.players[0]).toMatchObject({ art: art(), accent: '#123456' });
  });

  it('loads an older store without any of it exactly as before', () => {
    const store = load({ version: 1, game: { startingLife: 40, players: [{ name: 'A', life: 40 }] }, setup: { players: 2, startingLife: 30, names: ['A'], colors: [1] } });
    expect(store.game!.players[0]).not.toHaveProperty('art');
    expect(store.game!.players[0]).not.toHaveProperty('accent');
    expect(store.setup).toEqual({ players: 2, startingLife: 30, names: ['A'], colors: [1] });
    expect(store.setup).not.toHaveProperty('arts');
    expect(store.setup).not.toHaveProperty('accents');
  });

  it('drops an art of the wrong shape, and keeps the player', () => {
    const bad: unknown[] = [
      null,
      [],
      [art()],
      'https://cards.scryfall.io/x.jpg',
      42,
      {},
      art({ id: undefined as unknown as string }),
      art({ cardId: 7 as unknown as string }),
      art({ name: '' }),
      art({ artist: '' }),
      art({ url: undefined as unknown as string }),
      art({ url: 'javascript:alert(1)' }),
      art({ url: 'http://cards.scryfall.io/x.jpg' }),
      art({ url: 'data:image/png;base64,AAAA' }),
      art({ url: 'https://' }),
      art({ url: 'not a url' }),
      art({ url: `https://cards.scryfall.io/${'x'.repeat(400)}` }),
      art({ name: 'n'.repeat(81) }),
      art({ artist: 'a'.repeat(81) }),
      art({ id: 'i'.repeat(65) }),
      art({ cardId: 'c'.repeat(65) }),
    ];
    for (const a of bad) {
      const store = load(gameWith([seat({ art: a })]));
      expect(store.game!.players).toHaveLength(1);
      expect(store.game!.players[0]).not.toHaveProperty('art');
    }
  });

  it('keeps only the five known fields of a good art', () => {
    const store = load(gameWith([seat({ art: { ...art(), extra: 'x', onload: 'bad()' } })]));
    expect(store.game!.players[0].art).toEqual(art());
  });

  it('drops an accent that is not #rrggbb and lowercases one that is', () => {
    for (const bad of ['red', '#12', '#12345', '#1234567', '#gggggg', '123456', 7, null, ['#123456'], { a: 1 }]) {
      expect(load(gameWith([seat({ accent: bad })])).game!.players[0]).not.toHaveProperty('accent');
    }
    expect(load(gameWith([seat({ accent: '#ABCDEF' })])).game!.players[0].accent).toBe('#abcdef');
  });

  it('repairs the setup arrays: bad entries become null, the lists are cut to six, a non-array is dropped', () => {
    const raw = { version: 1, game: null, setup: { arts: [art(), 'x', null, { id: 1 }, art({ url: 'http://a/b' }), art({ id: 'z' }), art({ id: 'seventh' })], accents: ['#123456', 'red', 5, null, '#ABCDEF', '#000000', '#ffffff'] } };
    const { setup } = load(raw);
    expect(setup.arts).toEqual([art(), null, null, null, null, art({ id: 'z' })]);
    expect(setup.accents).toEqual(['#123456', null, null, null, '#abcdef', '#000000']);
    for (const bad of ['x', 3, null, { 0: art() }]) {
      const s = load({ version: 1, game: null, setup: { arts: bad, accents: bad } }).setup;
      expect(s).not.toHaveProperty('arts');
      expect(s).not.toHaveProperty('accents');
    }
  });

  it('newGame gives each seat its art and accent from the setup by index', () => {
    const g = newGame({ players: 3, startingLife: 40, names: [], colors: [], arts: [art(), null], accents: [null, '#123456', 'red' as unknown as string] });
    expect(g.players[0].art).toEqual(art());
    expect(g.players[1]).not.toHaveProperty('art');
    expect(g.players[1].accent).toBe('#123456');
    expect(g.players[2]).not.toHaveProperty('art');
    expect(g.players[2]).not.toHaveProperty('accent');
    // Nothing from the setup means nothing on the player, and the old setup shape still works.
    expect(newGame({ players: 2, startingLife: 40, names: [], colors: [] }).players[0]).not.toHaveProperty('art');
  });

  it('newGame does not share the art object with the setup', () => {
    const setup = { players: 1, startingLife: 40, names: [], colors: [], arts: [art()] };
    expect(newGame(setup).players[0].art).not.toBe(setup.arts[0]);
  });

  it('gameFromDefaults carries names, colors, art and accent by seat and drops them past the player count', () => {
    const store = emptyLife();
    store.defaults = { players: 2, startingLife: 40 };
    store.setup = { players: 4, startingLife: 40, names: ['Ann', 'Bo'], colors: [3, -1], arts: [null, art(), art({ id: 'z' }), null], accents: ['#123456', null, '#abcdef', null] };
    const g = gameFromDefaults(store);
    expect(g.players).toHaveLength(2);
    expect(g.players[0]).toMatchObject({ name: 'Ann', color: 3, accent: '#123456' });
    expect(g.players[0]).not.toHaveProperty('art');
    expect(g.players[1].art).toEqual(art());
    expect(g.players[1]).not.toHaveProperty('accent');
  });
});

describe('swapSeats', () => {
  const three = () => {
    let g = newGame({ ...defaultSetup(), players: 3, startingLife: 40, names: ['Ann', 'Bo', 'Cy'] });
    g = applyChange(g, 0, { kind: 'life' }, -5);
    g = applyChange(g, 1, { kind: 'cmdr', from: 0, slot: 0 }, 7);
    g = applyChange(g, 2, { kind: 'cmdr', from: 1, slot: 0 }, 3);
    return setFirst(g, 0);
  };

  it('moves each player, with their life and name, to the other seat', () => {
    const g = swapSeats(three(), 0, 2);
    expect(g.players.map((p) => p.name)).toEqual(['Cy', 'Bo', 'Ann']);
    expect(g.players[2].life).toBe(35);
    expect(g.players[0].life).toBe(40);
  });

  it('keeps commander damage with the commanders that dealt it', () => {
    const g = swapSeats(three(), 0, 2);
    // Bo took 7 from Ann's commander, who now sits in seat 2; Ann took none. Cy (now seat 0) took 3 from Bo (seat 1).
    expect(counter(g, 1, { kind: 'cmdr', from: 2, slot: 0 })).toBe(7);
    expect(counter(g, 0, { kind: 'cmdr', from: 1, slot: 0 })).toBe(3);
    expect(counter(g, 1, { kind: 'cmdr', from: 0, slot: 0 })).toBe(0);
  });

  it('keeps the undo list and the first player with the same people', () => {
    const g = swapSeats(three(), 0, 2);
    expect(g.first).toBe(2);
    const back = undo(g); // the last change was Cy taking 3 from Bo
    expect(back.players[0].name).toBe('Cy');
    expect(counter(back, 0, { kind: 'cmdr', from: 1, slot: 0 })).toBe(0);
    const earlier = undo(back); // Bo's 7 from Ann
    expect(counter(earlier, 1, { kind: 'cmdr', from: 2, slot: 0 })).toBe(0);
  });

  it('is its own inverse and returns the same game for the same seat or a seat that is not there', () => {
    const g = three();
    expect(swapSeats(swapSeats(g, 0, 2), 0, 2)).toEqual(g);
    expect(swapSeats(g, 1, 1)).toBe(g);
    expect(swapSeats(g, 0, 3)).toBe(g);
    expect(swapSeats(g, -1, 0)).toBe(g);
  });

  it('carries a partner commander along (slot 1 damage too)', () => {
    let g = newGame({ ...defaultSetup(), players: 2, startingLife: 40 });
    g = setPartners(g, 0, true);
    g = applyChange(g, 1, { kind: 'cmdr', from: 0, slot: 1 }, 4);
    const s = swapSeats(g, 0, 1);
    expect(s.players[1].partners).toBe(true);
    expect(counter(s, 0, { kind: 'cmdr', from: 1, slot: 1 })).toBe(4);
  });
});

describe('swapSetupSeats', () => {
  it('swaps the remembered name, color, art and accent of two seats, including short lists', () => {
    const s = swapSetupSeats({ ...defaultSetup(), players: 3, names: ['A', 'B'], colors: [1], accents: ['#112233'] }, 0, 2);
    expect(s.names).toEqual(['', 'B', 'A']);
    expect(s.colors).toEqual([-1, -1, 1]);
    expect(s.accents).toEqual([null, null, '#112233']);
  });
});

describe('a 1-player game: commander damage from opponents who are not seats', () => {
  const solo = () => newGame({ ...defaultSetup(), players: 1 });
  const dmg = (from: number, slot: 0 | 1 = 0) => ({ kind: 'cmdr', from, slot }) as const;

  it('starts with 3 opponents, between 1 and 7', () => {
    expect(SOLO_OPPONENTS).toEqual({ min: 1, max: 7, default: 3 });
    const g = solo();
    expect(applyChange(g, 0, dmg(3), 5).players[0].cmdr).toEqual({ '3:0': 5 });
    expect(applyChange(g, 0, dmg(4), 5)).toBe(g);
    expect(applyChange(g, 0, dmg(0), 5)).toBe(g);
    expect(applyChange(g, 0, dmg(1, 1), 5)).toBe(g);
  });

  it('undo takes it back, and 21 from one opponent is lethal without touching life', () => {
    let g = applyChange(solo(), 0, dmg(2), 21);
    expect(isDead(g, 0)).toBe(true);
    expect(g.players[0].life).toBe(DEFAULT_LIFE);
    expect(warnings(g, 0)).toEqual(['Commander damage 21 from an opponent']);
    g = undo(g);
    expect(counter(g, 0, dmg(2))).toBe(0);
    expect(isDead(g, 0)).toBe(false);
  });

  it('reset clears the damage and keeps the number of opponents', () => {
    let g = setOpponents(solo(), 5);
    g = applyChange(g, 0, dmg(5), 7);
    const r = resetGame(g);
    expect(r.players[0].cmdr).toEqual({});
    expect(r.opponents).toBe(5);
  });

  it('setOpponents clamps to 1–7 and returns the same game when nothing changes or there are 2+ players', () => {
    const g = solo();
    expect(setOpponents(g, 7).opponents).toBe(7);
    expect(setOpponents(g, 8).opponents).toBe(7);
    expect(setOpponents(g, 0).opponents).toBe(1);
    expect(setOpponents(g, 3)).toBe(g);
    const two = newGame({ ...defaultSetup(), players: 2 });
    expect(setOpponents(two, 5)).toBe(two);
  });

  it('adding opponents allows damage from them', () => {
    const g = applyChange(setOpponents(solo(), 7), 0, dmg(7), 4);
    expect(g.players[0].cmdr).toEqual({ '7:0': 4 });
  });

  it('removing opponents drops their damage and their undo entries, and undo cannot bring them back', () => {
    let g = setOpponents(solo(), 7);
    g = applyChange(g, 0, dmg(6), 21);
    g = applyChange(g, 0, dmg(2), 3);
    g = setOpponents(g, 3);
    expect(g.opponents).toBe(3);
    expect(g.players[0].cmdr).toEqual({ '2:0': 3 });
    expect(isDead(g, 0)).toBe(false);
    expect(g.history.map((c) => c.target)).toEqual([dmg(2)]);
    expect(undo(undo(g)).players[0].cmdr).toEqual({});
  });

  it('survives a save and load, and a bad count loads as the default or the limit', () => {
    const st = fakeStorage();
    const store = emptyLife();
    store.game = applyChange(setOpponents(solo(), 6), 0, dmg(6), 7);
    saveLife(st, store);
    const back = loadLife(st).store.game!;
    expect(back.opponents).toBe(6);
    expect(back.players[0].cmdr).toEqual({ '6:0': 7 });
    const raw = (opponents: unknown) => fakeStorage({ [LIFE_KEY]: JSON.stringify({ version: 1, game: { startingLife: 40, opponents, players: [{ name: 'A', life: 40, cmdr: { '1:0': 7, '5:1': 2, '6:0': 4 } }] } }) });
    expect(loadLife(raw(12)).store.game!.opponents).toBe(7);
    expect(loadLife(raw('x')).store.game!.opponents).toBeUndefined();
    const g = loadLife(raw(6)).store.game!;
    expect(g.players[0].cmdr).toEqual({ '1:0': 7, '6:0': 4 }); // a partner key (5:1) is not a thing here
    expect(loadLife(raw('x')).store.game!.players[0].cmdr).toEqual({ '1:0': 7 }); // 6:0 is beyond the default 3
  });

  it('keeps undo entries for opponents beyond the first three when the saved count allows them', () => {
    const game = { startingLife: 40, opponents: 6, players: [{ name: 'A', life: 40, cmdr: { '6:0': 4 } }], history: [{ seat: 0, target: { kind: 'cmdr', from: 6, slot: 0 }, before: 0 }] };
    const g = loadLife(fakeStorage({ [LIFE_KEY]: JSON.stringify({ version: 1, game }) })).store.game!;
    expect(g.history).toHaveLength(1);
    expect(undo(g).players[0].cmdr).toEqual({});
  });

  it('the same keys on a 2-player game are dropped as before', () => {
    const st = fakeStorage({ [LIFE_KEY]: JSON.stringify({ version: 1, game: { startingLife: 40, opponents: 6, players: [{ name: 'A', life: 40, cmdr: { '2:0': 7, '1:0': 1 } }, { name: 'B', life: 40 }] } }) });
    const g = loadLife(st).store.game!;
    expect(g.players[0].cmdr).toEqual({ '1:0': 1 });
    expect(g.opponents).toBeUndefined();
  });
});
