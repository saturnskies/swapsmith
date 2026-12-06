import { SCRIM_ALPHA, TEXT_SCRIM_ALPHA, accentSuggestions, parseAccent, type ArtRef } from '../lib/art';
import { samplePixels } from './accent';
import { keepAwake, type AwakeDeps, type AwakeState } from '../lib/awake';
import {
  CMDR_LETHAL,
  LIFE_PRESETS,
  MAX_NAME,
  MAX_PLAYERS,
  PALETTE,
  POISON_LETHAL,
  applyChange,
  counter,
  gameFromDefaults,
  isDead,
  loadLife,
  newGame,
  parseStartingLife,
  randomSeat,
  resetGame,
  saveLife,
  orientationFor,
  seating,
  setAccent,
  setArt,
  setColor,
  setFirst,
  setLayout,
  setOpponents,
  soloOpponents,
  swapSeats,
  swapSetupSeats,
  setName,
  setPartners,
  undo,
  warnings,
  type Defaults,
  type FiveLayout,
  type Game,
  type Target,
} from '../lib/life';
import { randomArt } from '../scryfall/art';
import type { ScryfallClient } from '../scryfall/client';
import { MAX_PROFILES, addProfile, applyProfile, deleteProfile, mergeProfiles as mergeInto, newProfileId, profileFromSeat, renameProfile, type Profile } from '../lib/profiles';
import { openArtPicker } from './artPicker';
import { createArtStore, isArtUrl, type ArtStore } from './artStore';
import { segmented } from './controls';
import { deathOverlay } from './deathArt';
import { h, icon } from './dom';
import { buzz } from './native';
import { openProfilePicker } from './profilePicker';
import { openSeatPicker } from './seatPicker';
import { createSoloPanel } from './soloPanel';

/** A press this long (ms) counts as a hold: ±10 instead of ±1. */
const HOLD_MS = 500;
/** After a hold registers, the one click that follows its release (a few ms later) is ignored; a deliberate tap after this long is not. */
const SWALLOW_MS = 150;
const UNSAVED = "Your browser is blocking storage, so this game won't be saved if you close the app.";
const AWAKE_MSG = 'Your screen may turn off during the game.';
/** The roll highlights a tile every this many ms, around the table twice and on to the winner. */
const ROLL_STEP_MS = 100;
/** The "Life totals reset" toast, with its Undo, stays this long (ms). */
const TOAST_MS = 8000;
const SAVE_FAILED = "Couldn't save that image. Try again.";
const RANDOM_FAILED = "Couldn't find art, try again";
const SESSION_ONLY = "This art won't be kept after you close the app: your browser is blocking storage.";
/** An id nothing is saved under: asking the art store to delete it says whether storage answers at all. */
const PROBE = '__probe__';
const NEED_NAME = 'Give this player a name first';
const PROFILES_FULL = `You already have ${MAX_PROFILES} saved players. Delete one in Menu, Players, Profiles first.`;
const STILL_SAVING = 'Still saving the last art. Try again in a moment.';
const NO_SAVED = 'No saved players yet. Use Save as profile on a seat in Edit names & colors.';
const artUnavailable = (name: string) => `Couldn't load the art for ${name}, so only its name and accent were applied.`;

export interface Life {
  hasGame(): boolean;
  /**
   * Makes sure there is a game to show: the saved one, else a new one from the saved defaults. Safe to call again and again.
   * Under a save from a newer version a default game plays in memory only: `persist()` skips the write, so the newer save's
   * bytes stay untouched until a New game replaces it.
   */
  ensureGame(): void;
  /** Draws the game. Drawn once: the container stays mounted while another tab shows. */
  render(view: HTMLElement): void;
  /** The screen turn the current game's player count wants (portrait for 1 and 2 players, landscape for more). */
  orientation(): 'portrait' | 'landscape';
  /** Called after every draw of the game, so a New game with a different player count can turn the screen. */
  onOrientation(listener: (o: 'portrait' | 'landscape') => void): void;
  /** True while the game screen is showing: keeps the screen awake then, and lets go otherwise. */
  setAwake(on: boolean): void;
  /** The saved profiles, for the backup section. */
  profiles(): Profile[];
  /** Adds profiles from a backup (never deletes, keeps the current copy of a shared id, stops at the cap) and saves; says how many were added and skipped. */
  mergeProfiles(incoming: Profile[]): { added: number; skipped: number };
}

/** A button that changes a counter: tap = ±1, hold = ±10 once, Shift+Enter = ±10. `delta` is 1 or -1. */
function holdButton(o: { text: string; aria: string; delta: 1 | -1; cls: string; onChange: (amount: number) => void }): HTMLButtonElement {
  const b = h('button', { type: 'button', class: o.cls, 'aria-label': o.aria, title: 'Tap for 1, hold for 10' }, o.text);
  let timer = 0;
  let held = false;
  let swallowUntil = 0;
  /** Ends a press. Only a release over the button is followed by a click, so only then is that click swallowed. */
  const stop = (released = false) => {
    window.clearTimeout(timer);
    timer = 0;
    if (held && released) swallowUntil = performance.now() + SWALLOW_MS;
    held = false;
  };
  b.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    stop();
    timer = window.setTimeout(() => {
      timer = 0;
      held = true;
      o.onChange(o.delta * 10);
    }, HOLD_MS);
  });
  b.addEventListener('pointerup', () => stop(true));
  for (const t of ['pointercancel', 'pointerleave']) b.addEventListener(t, () => stop());
  b.addEventListener('click', (e) => {
    if (performance.now() < swallowUntil) {
      swallowUntil = 0;
      return;
    }
    o.onChange(e.shiftKey ? o.delta * 10 : o.delta);
  });
  b.addEventListener('contextmenu', (e) => e.preventDefault());
  return b;
}

const padded = <T,>(items: T[], blank: T): T[] => Array.from({ length: MAX_PLAYERS }, (_, i) => items[i] ?? blank);

/** What the player rows need to run a seat's art: its current art and the three things a person can do with it. */
interface ArtActions {
  current(seat: number): ArtRef | undefined;
  choose(seat: number): void;
  random(seat: number): void;
  remove(seat: number): void;
}

/** What the player rows need to run a seat's accent: the current one, the suggestions for its art, and a way to set or clear it. */
interface AccentActions {
  current(seat: number): string | undefined;
  /** The colors to offer for an art id; never rejects, and answers [] when there are none. */
  suggest(artId: string): Promise<string[]>;
  /** Sets the accent (a readable `#rrggbb`), or clears it with null. */
  set(seat: number, hex: string | null): void;
}

/** What the player rows need to save a seat as a profile or fill it from one. */
interface ProfileActions {
  save(seat: number): void;
  use(seat: number): void;
}

/** The seat rows' handles: redraw one seat's art line, say something under it, or show a seat's name and accent after a profile was used. */
interface PlayerRows {
  el: HTMLElement;
  refresh(seat: number): void;
  note(seat: number, text: string): void;
  profileNote(seat: number, text: string): void;
  /** The seat's name, accent and art were replaced from outside (a profile): show them in the row. */
  applied(seat: number): void;
}

const DICE = ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M8.5 8.5h.01M15.5 8.5h.01M12 12h.01M8.5 15.5h.01M15.5 15.5h.01'];

const ADJUSTED = 'Adjusted so text stays readable';
const NOT_A_COLOR = 'Enter a color like #b3261e';
let rowIds = 0;

/**
 * One row per seat: a name field, the eight palette swatches, the colors suggested from the seat's art, a custom color
 * field and the art line. The in-game edit dialog uses it. Suggestions are only offered here; a tap applies one.
 */
function playerRows(o: {
  count: number;
  name(seat: number): string;
  color(seat: number): number;
  onName(seat: number, value: string): void;
  onColor(seat: number, color: number): void;
  art: ArtActions;
  accent: AccentActions;
  profile: ProfileActions;
}): PlayerRows {
  interface Line {
    input: HTMLInputElement;
    profileNote: HTMLElement;
    credit: HTMLElement;
    remove: HTMLElement;
    note: HTMLElement;
    palette: HTMLElement[];
    choices: HTMLElement;
    custom: HTMLInputElement;
    accentNote: HTMLElement;
    /** The art id the offered colors belong to (undefined: none offered). */
    offered?: string;
  }
  const lines = new Map<number, Line>();

  /** Marks which palette swatch or suggestion is the seat's color, and shows an accent in the custom field. */
  const syncAccent = (seat: number) => {
    const line = lines.get(seat);
    if (!line) return;
    const accent = o.accent.current(seat);
    line.palette.forEach((b, i) => b.setAttribute('aria-pressed', String(!accent && i === o.color(seat))));
    for (const b of line.choices.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.hex === accent));
    line.custom.value = accent ?? '';
  };
  /** Sets the accent and shows what was done: the field shows the (possibly darkened) value, and the note says if it was darkened. */
  const applyAccent = (seat: number, text: string) => {
    const line = lines.get(seat)!;
    const parsed = parseAccent(text);
    if (!parsed) return false;
    line.custom.removeAttribute('aria-invalid');
    line.accentNote.textContent = parsed.adjusted ? ADJUSTED : '';
    o.accent.set(seat, parsed.hex);
    syncAccent(seat);
    return true;
  };
  const offer = (seat: number, list: string[]) => {
    const line = lines.get(seat)!;
    line.choices.replaceChildren(
      ...list.map((hex) => {
        const b = h('button', { type: 'button', class: 'swatch accent-choice', 'aria-label': `Accent: ${hex}`, 'aria-pressed': 'false', style: `--swatch:${hex}` });
        b.dataset.hex = hex;
        b.addEventListener('click', () => {
          line.custom.removeAttribute('aria-invalid');
          line.accentNote.textContent = '';
          o.accent.set(seat, hex);
          syncAccent(seat);
        });
        return b;
      }),
    );
    line.choices.hidden = list.length === 0;
    syncAccent(seat);
  };
  const refresh = (seat: number) => {
    const line = lines.get(seat);
    const art = o.art.current(seat);
    if (!line) return;
    line.credit.textContent = art ? `${art.name} · ${art.artist}` : 'No art';
    line.remove.hidden = !art;
    syncAccent(seat);
    if (line.offered === art?.id) return;
    // Another art (or none): the old suggestions go now, the new ones come when sampled, unless the seat has changed again.
    const id = art?.id;
    line.offered = id;
    offer(seat, []);
    if (id) {
      void o.accent.suggest(id).then((list) => {
        if (line.offered === id) offer(seat, list);
      });
    }
  };
  const el = h(
    'div',
    { class: 'player-rows' },
    ...Array.from({ length: o.count }, (_, seat) => {
      const input = h('input', { type: 'text', maxlength: MAX_NAME, autocomplete: 'off', placeholder: `Player ${seat + 1}`, value: o.name(seat), 'aria-label': `Name for player ${seat + 1}` });
      input.addEventListener('input', () => o.onName(seat, input.value));
      const palette = PALETTE.map((c, i) => {
        const b = h('button', { type: 'button', class: 'swatch', 'aria-label': c.name, 'aria-pressed': 'false', style: `--swatch:${c.hex}` });
        b.addEventListener('click', () => {
          lines.get(seat)!.custom.removeAttribute('aria-invalid');
          lines.get(seat)!.accentNote.textContent = '';
          o.onColor(seat, i);
          syncAccent(seat);
        });
        return b;
      });
      const choose = h('button', { type: 'button', class: 'button small', 'aria-label': `Choose art for player ${seat + 1}` }, 'Art');
      choose.addEventListener('click', () => o.art.choose(seat));
      const random = h('button', { type: 'button', class: 'button small', 'aria-label': `Random art for player ${seat + 1}` }, icon(...DICE), 'Random');
      random.addEventListener('click', () => o.art.random(seat));
      const remove = h('button', { type: 'button', class: 'button small', 'aria-label': `Remove art for player ${seat + 1}`, hidden: true }, 'Remove art');
      remove.addEventListener('click', () => o.art.remove(seat));
      const credit = h('span', { class: 'art-credit small muted' });
      const note = h('p', { class: 'art-note small muted', role: 'status' });
      const choices = h('div', { class: 'swatches accent-swatches', role: 'group', 'aria-label': `Suggested accents for player ${seat + 1}`, hidden: true });
      const accentNote = h('p', { class: 'accent-note small muted', role: 'status', id: `accent-note-${++rowIds}` });
      const custom = h('input', { type: 'text', class: 'accent-custom', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: 12, placeholder: 'Custom #rrggbb', 'aria-label': `Custom accent for player ${seat + 1}`, 'aria-describedby': accentNote.id }) as HTMLInputElement;
      // A whole #rrggbb applies as it is typed; anything else waits for the field to be left or Enter, so a half-typed color is never an error.
      custom.addEventListener('input', () => {
        if (/^#?[0-9a-fA-F]{6}$/.test(custom.value.trim())) applyAccent(seat, custom.value);
      });
      custom.addEventListener('change', () => {
        const text = custom.value.trim();
        if (text === '') {
          custom.removeAttribute('aria-invalid');
          accentNote.textContent = '';
          syncAccent(seat);
          return;
        }
        // Already applied by the input handler (and possibly darkened): leave its message alone.
        const typed = parseAccent(text);
        if (typed && typed.hex === o.accent.current(seat)) return void syncAccent(seat);
        if (!applyAccent(seat, text)) {
          custom.setAttribute('aria-invalid', 'true');
          accentNote.textContent = NOT_A_COLOR;
        }
      });
      const saveProfile = h('button', { type: 'button', class: 'button small', 'aria-label': `Save as profile for player ${seat + 1}` }, 'Save as profile');
      saveProfile.addEventListener('click', () => o.profile.save(seat));
      const useProfile = h('button', { type: 'button', class: 'button small', 'aria-label': `Use profile for player ${seat + 1}` }, 'Use profile');
      useProfile.addEventListener('click', () => o.profile.use(seat));
      const profileNote = h('p', { class: 'profile-note small muted', role: 'status' });
      lines.set(seat, { input, profileNote, credit, remove, note, palette, choices, custom, accentNote });
      return h(
        'div',
        { class: 'player-row' },
        h('span', { class: 'seat', 'aria-hidden': 'true' }, String(seat + 1)),
        input,
        h('div', { class: 'swatches', role: 'group', 'aria-label': `Color for player ${seat + 1}` }, ...palette),
        choices,
        h('div', { class: 'accent-line' }, custom),
        accentNote,
        h('div', { class: 'art-line' }, choose, random, remove, credit),
        note,
        h('div', { class: 'art-line' }, saveProfile, useProfile),
        profileNote,
      );
    }),
  );
  for (let seat = 0; seat < o.count; seat += 1) refresh(seat);
  return {
    el,
    refresh,
    note(seat, text) {
      const line = lines.get(seat);
      if (line) line.note.textContent = text;
    },
    profileNote(seat, text) {
      const line = lines.get(seat);
      if (line) line.profileNote.textContent = text;
    },
    applied(seat) {
      const line = lines.get(seat);
      if (!line) return;
      line.input.value = o.name(seat);
      line.custom.removeAttribute('aria-invalid');
      line.accentNote.textContent = '';
      syncAccent(seat);
    },
  };
}

/** A modal question with two buttons; it removes itself when closed. */
function confirmDialog(host: HTMLElement, o: { id: string; title: string; text: string; keep: string; yes: string; onYes: () => void }) {
  const keep = h('button', { type: 'button', class: 'button' }, o.keep);
  const yes = h('button', { type: 'button', class: 'button primary' }, o.yes);
  const dlg = h('dialog', { class: 'picker', 'aria-labelledby': o.id }, h('h3', { id: o.id }, o.title), h('p', {}, o.text), h('div', { class: 'actions' }, keep, yes));
  dlg.addEventListener('close', () => dlg.remove());
  keep.addEventListener('click', () => dlg.close());
  yes.addEventListener('click', () => {
    dlg.close();
    o.onYes();
  });
  host.append(dlg);
  dlg.showModal();
}

let formIds = 0;

/**
 * The players and starting-life pickers the New game and Defaults sheets share. `value()` is the picked pair, or null while a
 * custom starting life is not a whole number from 1 to 999; `onChange` hears about every change (and once now), so a sheet can
 * enable or disable its button.
 */
function setupForm(initial: Defaults, onChange: (value: Defaults | null) => void): { el: HTMLElement; value(): Defaults | null } {
  const hintId = `life-custom-hint-${++formIds}`;
  let players = initial.players;
  let preset = initial.startingLife;
  let custom = !(LIFE_PRESETS as readonly number[]).includes(preset);
  let text = custom ? String(preset) : '';
  const field = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'off', value: text, 'aria-describedby': hintId, 'aria-invalid': 'false' }) as HTMLInputElement;
  const hint = h('p', { id: hintId, class: 'small muted life-hint', role: 'status' });
  const label = h('label', { class: 'stack' }, 'Custom starting life', field);
  const value = (): Defaults | null => {
    const startingLife = custom ? parseStartingLife(text) : preset;
    return startingLife == null ? null : { players, startingLife };
  };
  const sync = () => {
    const bad = custom && parseStartingLife(text) == null;
    label.hidden = !custom;
    hint.textContent = bad ? 'Enter a whole number from 1 to 999.' : '';
    field.setAttribute('aria-invalid', String(bad));
    onChange(value());
  };
  field.addEventListener('input', () => {
    text = field.value;
    sync();
  });
  const lifeOptions = [...LIFE_PRESETS.map((n) => ({ id: String(n), label: String(n) })), { id: 'custom', label: 'Custom' }];
  const el = h(
    'div',
    { class: 'stack' },
    h('div', { class: 'stack' }, h('strong', {}, 'Players'), segmented('Players', Array.from({ length: MAX_PLAYERS }, (_, i) => ({ id: String(i + 1), label: String(i + 1) })), String(players), (id) => {
      players = Number(id);
      sync();
    })),
    h(
      'div',
      { class: 'stack' },
      h('strong', {}, 'Starting life'),
      segmented('Starting life', lifeOptions, custom ? 'custom' : String(preset), (id) => {
        custom = id === 'custom';
        if (custom) {
          text = text || String(preset);
          field.value = text;
        } else preset = Number(id);
        sync();
      }),
      label,
      hint,
    ),
  );
  sync();
  return { el, value };
}

/** The Life Counter: the full-screen game at `#/life/game` (its only screen), saved under its own key after every change. */
export function createLife(storage: Storage | null, client: ScryfallClient, artStore: ArtStore = createArtStore()): Life {
  const loaded = loadLife(storage);
  const store = loaded.store;
  /** A newer version's save sits in storage: leave it alone until a new game starts. */
  let future = loaded.future;
  let saved = loaded.persistent;
  let drawn = false;
  let notices: HTMLElement[] = [];
  /** Counts screen draws: a roll started on an older draw must not write into a newer one. */
  let drawId = 0;
  let awakeState: AwakeState | null = null;
  let stopAwake: (() => void) | null = null;
  let awakeNotes: HTMLElement[] = [];
  /** The art id each seat's tile is showing or loading (the object URL of a saved image is shared by every seat with that id). */
  const wanted = new Map<number, string>();
  /** Counts art loads started, across draws: a load for an older one is dropped. */
  let artSeq = 0;
  const artRuns = new Map<number, number>();
  /** Art whose image could not be saved (storage blocked): shown from Scryfall's image host until the app closes. */
  const sessionOnly = new Set<string>();
  /** Lets go of an image's object URL unless some seat still shows or is loading it. */
  const unuse = (id: string) => {
    if (![...wanted.values()].includes(id)) artStore.release(id);
  };

  const notice = () => {
    const n = h('p', { class: 'banner notice', role: 'status' }, saved ? '' : UNSAVED);
    notices.push(n);
    return n;
  };
  const persist = () => {
    if (future) return;
    saved = saveLife(storage, store);
    for (const n of notices) n.textContent = saved ? '' : UNSAVED;
  };

  /** Remembers a seat's name or color for the next game. */
  const remember = (seat: number, patch: { name?: string; color?: number; art?: ArtRef | null; accent?: string | null }) => {
    const names = padded(store.setup.names, '');
    const colors = padded(store.setup.colors, -1);
    if (patch.name !== undefined) names[seat] = patch.name.slice(0, MAX_NAME);
    if (patch.color !== undefined) colors[seat] = patch.color;
    store.setup = { ...store.setup, names, colors };
    if (patch.art !== undefined) {
      const arts = padded<ArtRef | null>(store.setup.arts ?? [], null);
      arts[seat] = patch.art;
      store.setup = { ...store.setup, arts };
    }
    if (patch.accent !== undefined) {
      const accents = padded<string | null>(store.setup.accents ?? [], null);
      accents[seat] = patch.accent;
      store.setup = { ...store.setup, accents };
    }
  };
  /** Suggested accents by art id, sampled once and kept in memory. A failed or missing sample is not kept, so it is tried again. */
  const suggestions = new Map<string, Promise<string[]>>();
  const suggestFor = (id: string): Promise<string[]> => {
    const known = suggestions.get(id);
    if (known) return known;
    const p = (async () => {
      const blob = await artStore.blob(id);
      const pixels = blob ? await samplePixels(blob) : null;
      if (!pixels) throw new Error('no pixels');
      return accentSuggestions(pixels);
    })();
    suggestions.set(id, p);
    p.catch(() => {
      if (suggestions.get(id) === p) suggestions.delete(id);
    });
    return p.catch(() => []);
  };
  /** The image ids that must stay in the cache: the one being saved, every seat's, the remembered setup's and every profile's. */
  const keepSet = (saving: string): Set<string> => {
    const keep = new Set<string>([saving]);
    for (const p of store.game?.players ?? []) if (p.art) keep.add(p.art.id);
    for (const a of store.setup.arts ?? []) if (a) keep.add(a.id);
    for (const p of store.profiles ?? []) if (p.art) keep.add(p.art.id);
    return keep;
  };
  const awakeNote = () => {
    const n = h('p', { class: 'banner notice', role: 'status' }, awakeState === 'unsupported' || awakeState === 'denied' ? AWAKE_MSG : '');
    awakeNotes.push(n);
    return n;
  };

  let hubWatch: ResizeObserver | undefined;
  let orientationListener: ((o: 'portrait' | 'landscape') => void) | undefined;
  function drawGame(view: HTMLElement) {
    const me = ++drawId;
    // The tiles of the draw before are gone: let go of their pictures; the new tiles ask again.
    for (const id of new Set(wanted.values())) artStore.release(id);
    wanted.clear();
    notices = [];
    const seats = store.game!.players.map((_, i) => i);
    awakeNotes = [];
    const parts = new Map<number, { art: HTMLElement; life: HTMLElement; badges: HTMLElement; warn: HTMLElement; el: HTMLElement; name: HTMLElement; counters: HTMLElement; minus: HTMLElement; plus: HTMLElement }>();

    /**
     * The reset toast: a copy of the game from before the reset, kept in memory only, and the slot that offers it back. Any
     * other change to the game, a new game or a redraw drops it. The slot stays in the page, empty, so it is a live region
     * the moment text lands in it.
     */
    let resetSnapshot: Game | null = null;
    let toastTimer = 0;
    const toast = h('div', { class: 'toast life-toast', role: 'status' });
    const clearToast = () => {
      // The focused Undo is about to leave the page; hand focus to the Menu button (as deckView does for its undo).
      const lostFocus = toast.contains(document.activeElement);
      window.clearTimeout(toastTimer);
      toastTimer = 0;
      resetSnapshot = null;
      toast.replaceChildren();
      if (lostFocus) open.focus();
    };

    /** The burst's window: data-dying stays on a tile until its skull's animation ends, or this long, whichever is first. */
    const DYING_MS = 1300;
    const dyingTimers = new Map<number, number>();
    const endDying = (seat: number) => {
      window.clearTimeout(dyingTimers.get(seat));
      dyingTimers.delete(seat);
      parts.get(seat)?.el.removeAttribute('data-dying');
    };
    /** Starts the burst and the buzz on a tile that has just died (neither with reduced motion, which shows the settled skull at once). */
    const startDying = (seat: number) => {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      const el = parts.get(seat)!.el;
      endDying(seat);
      el.dataset.dying = 'true';
      buzz();
      el.querySelector('.death-skull')?.addEventListener('animationend', () => endDying(seat), { once: true });
      dyingTimers.set(seat, window.setTimeout(() => endDying(seat), DYING_MS));
    };

    /** Redraws everything a seat's tile shows from the saved game. */
    const updateTile = (seat: number) => {
      const g = store.game!;
      const p = g.players[seat];
      const t = parts.get(seat)!;
      t.life.textContent = String(p.life);
      t.name.textContent = p.name;
      t.counters.setAttribute('aria-label', `${p.name}: poison and commander damage`);
      t.minus.setAttribute('aria-label', `${p.name}: lose 1 life`);
      t.plus.setAttribute('aria-label', `${p.name}: gain 1 life`);
      t.el.style.setProperty('--tile', p.accent ?? PALETTE[p.color].hex);
      t.el.dataset.first = String(g.first === seat);
      const worst = Math.max(0, ...Object.values(p.cmdr));
      t.badges.replaceChildren(...[g.first === seat ? 'Goes first' : null, p.poison > 0 ? `Poison ${p.poison}` : null, worst > 0 ? `Commander ${worst}` : null].filter((x): x is string => !!x).map((x) => h('span', { class: 'badge' }, x)));
      const why = warnings(g, seat);
      t.warn.textContent = why.join(' · ');
      t.el.dataset.warn = String(why.length > 0);
      // Death is derived from the counters on every redraw. Only a change from alive to dead plays the burst: a tile's first
      // draw (a load, a reload, a tab switch) has no earlier state, so a dead seat comes back already settled.
      const wasDead = t.el.dataset.dead;
      const dead = isDead(g, seat);
      t.el.dataset.dead = String(dead);
      if (!dead) endDying(seat);
      else if (wasDead === 'false') startDying(seat);
      syncArt(seat);
    };

    /**
     * Shows the seat's art on its tile: the saved image, else nothing (the color stays). A load for art the seat no longer
     * has, or for a draw that is gone, is dropped. Called on every tile redraw; it only acts when the seat's art changed.
     */
    const syncArt = (seat: number) => {
      const want = store.game!.players[seat].art;
      if (wanted.get(seat) === want?.id) return;
      const t = parts.get(seat)!;
      const prev = wanted.get(seat);
      t.el.removeAttribute('data-art');
      t.el.style.removeProperty('--art');
      t.el.style.removeProperty('--scrim');
      if (want) wanted.set(seat, want.id);
      else wanted.delete(seat);
      if (prev) unuse(prev);
      if (!want) return;
      const run = ++artSeq;
      artRuns.set(seat, run);
      void (async () => {
        const url = sessionOnly.has(want.id) && isArtUrl(want.url) ? new URL(want.url).href : await artStore.url(want.id);
        const stale = me !== drawId || artRuns.get(seat) !== run || store.game?.players[seat]?.art?.id !== want.id;
        if (stale || !url) {
          if (stale) unuse(want.id);
          return;
        }
        t.el.style.setProperty('--art', `url("${url}")`);
        t.el.style.setProperty('--scrim', String(SCRIM_ALPHA));
        t.el.style.setProperty('--text-scrim', String(TEXT_SCRIM_ALPHA));
        t.el.dataset.art = 'true';
      })();
    };
    /** The 1-player panel, when there is one; it redraws with every change made from outside it. */
    let solo: { el: HTMLElement; redraw(): void } | null = null;
    const updateAll = () => {
      seats.forEach(updateTile);
      solo?.redraw();
    };

    /** One change by one player, saved, with that player's tile redrawn. Returns the counter's new value. */
    const adjust = (seat: number, target: Target, delta: number) => {
      clearToast();
      store.game = applyChange(store.game!, seat, target, delta);
      updateTile(seat);
      persist();
      return counter(store.game, seat, target);
    };

    /** One counter row for a seat: its name, − and + buttons and a flag at the lethal value. Shared by the counters sheet and the 1-player panel. */
    const counterRow = (seat: number, label: string, target: Target, lethalAt: number) => {
      const value = h('output', { class: 'counter-value' }, String(counter(store.game!, seat, target)));
      const flag = h('span', { class: 'lethal' });
      const el = h('div', { class: 'counter-row', role: 'group', 'aria-label': label }, h('span', { class: 'counter-label' }, label, flag));
      const refresh = (v: number) => {
        value.textContent = String(v);
        flag.textContent = v >= lethalAt ? 'Lethal' : '';
        el.dataset.warn = String(v >= lethalAt);
      };
      const btn = (delta: 1 | -1) => holdButton({ text: delta < 0 ? '−' : '+', aria: `${label}: ${delta < 0 ? 'remove' : 'add'} 1`, delta, cls: 'counter-btn', onChange: (n) => refresh(adjust(seat, target, n)) });
      el.append(btn(-1), value, btn(1));
      refresh(counter(store.game!, seat, target));
      return el;
    };

    const tile = (seat: number, flipped: boolean) => {
      const p = store.game!.players[seat];
      const life = h('output', { class: 'tile-life' }, String(p.life));
      const badges = h('span', { class: 'tile-badges' });
      const warn = h('p', { class: 'tile-warn', 'aria-live': 'polite' });
      const counters = h('button', { type: 'button', class: 'tile-counters', 'aria-label': `${p.name}: poison and commander damage` }, 'Counters');
      counters.addEventListener('click', () => openSheet(seat));
      const btn = (delta: 1 | -1) =>
        holdButton({ text: delta < 0 ? '−' : '+', aria: `${p.name}: ${delta < 0 ? 'lose' : 'gain'} 1 life`, delta, cls: `life-btn ${delta < 0 ? 'minus' : 'plus'}`, onChange: (n) => adjust(seat, { kind: 'life' }, n) });
      const minus = btn(-1);
      const plus = btn(1);
      const nameEl = h('span', { class: 'tile-name' }, p.name);
      const artEl = h('div', { class: 'tile-art', 'aria-hidden': 'true' }, h('div', { class: 'hub-glow' }));
      const el = h(
        'div',
        { class: 'tile', 'data-player': seat, 'data-rotate': flipped ? '180' : '0', 'data-warn': 'false', 'data-first': 'false', style: `--tile:${p.accent ?? PALETTE[p.color].hex}` },
        artEl,
        deathOverlay(seat),
        h(
          'div',
          { class: 'tile-inner' },
          h('div', { class: 'tile-head' }, nameEl, seats.length > 1 ? counters : null),
          h('div', { class: 'tile-mid' }, life, badges, warn),
          h('div', { class: 'tile-buttons' }, minus, plus),
        ),
      );
      parts.set(seat, { art: artEl, life, badges, warn, el, name: nameEl, counters, minus, plus });
      return el;
    };

    /** The per-player sheet: poison, whether the commander has a partner, and damage taken from each opponent's commander. */
    function openSheet(seat: number) {
      const g = store.game!;
      const me = g.players[seat];
      const row = (label: string, target: Target, lethalAt: number) => counterRow(seat, label, target, lethalAt);
      const partner = h('input', { type: 'checkbox' }) as HTMLInputElement;
      partner.checked = me.partners;
      partner.addEventListener('change', () => {
        clearToast();
        store.game = setPartners(store.game!, seat, partner.checked);
        updateAll();
        persist();
      });
      const rows = seats
        .filter((o) => o !== seat)
        .flatMap((o) => {
          const other = g.players[o];
          const main = row(`Damage from ${other.name}`, { kind: 'cmdr', from: o, slot: 0 }, CMDR_LETHAL);
          return other.partners ? [main, row(`Damage from ${other.name}'s partner`, { kind: 'cmdr', from: o, slot: 1 }, CMDR_LETHAL)] : [main];
        });
      const close = h('button', { type: 'button', class: 'button' }, 'Close');
      const dlg = h(
        'dialog',
        { class: 'picker sheet', 'aria-labelledby': 'sheet-h' },
        h('h2', { id: 'sheet-h' }, `${me.name}: counters`),
        row('Poison', { kind: 'poison' }, POISON_LETHAL),
        h('label', { class: 'check' }, partner, ' Has a partner commander'),
        rows.length ? h('h3', {}, 'Commander damage taken') : null,
        ...rows,
        h('div', { class: 'actions' }, close),
      );
      close.addEventListener('click', () => dlg.close());
      dlg.addEventListener('close', () => dlg.remove());
      view.append(dlg);
      dlg.showModal();
    }

    const { top } = seating(seats.length, store.game!.layout);
    const undoBtn = h('button', { type: 'button', class: 'button' }, 'Undo') as HTMLButtonElement;
    const refreshUndo = () => (undoBtn.disabled = store.game!.history.length === 0);
    undoBtn.addEventListener('click', () => {
      clearToast();
      store.game = undo(store.game!);
      updateAll();
      refreshUndo();
      persist();
    });
    /** Starts the same game over (same players, names and colors) and offers the old one back for a few seconds. */
    const resetTotals = () => {
      clearToast();
      resetSnapshot = structuredClone(store.game!);
      store.game = resetGame(store.game!);
      updateAll();
      refreshUndo();
      persist();
      menu.close();
      const undoReset = h('button', { type: 'button', class: 'button' }, 'Undo');
      undoReset.addEventListener('click', () => {
        const snapshot = resetSnapshot;
        if (!snapshot) return;
        clearToast();
        store.game = snapshot;
        updateAll();
        refreshUndo();
        persist();
      });
      toast.replaceChildren(h('span', {}, 'Life totals reset'), undoReset);
      toastTimer = window.setTimeout(() => {
        if (me === drawId) clearToast();
      }, TOAST_MS);
    };
    /** The edit dialog's rows while it is open, so art changes can redraw a seat's line. */
    let rows: PlayerRows | null = null;
    /** One art change at a time (a picked image or a random one, on any seat): a second press while one runs does nothing. */
    let artBusy = false;
    const exclusive = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
      if (artBusy) return undefined;
      artBusy = true;
      try {
        return await fn();
      } finally {
        artBusy = false;
      }
    };

    /**
     * Saves the image, then gives the seat the art, so a failed save never leaves a seat pointing at nothing. Answers a
     * message when nothing was applied, else null. When the game was replaced while the image was saving, the pick is
     * dropped. With storage blocked the art still applies, from Scryfall's image host, with a note that it won't be kept.
     */
    const commitArt = async (seat: number, ref: ArtRef): Promise<string | null> => {
      rows?.note(seat, '');
      const saved = await artStore.save(ref, keepSet(ref.id));
      if (me !== drawId || !store.game?.players[seat]) return null;
      let session = false;
      if (saved === null) {
        // Not saved: either the image was unusable, or storage is blocked (it does not even answer a delete).
        const storageWorks = await artStore.remove(PROBE);
        if (me !== drawId || !store.game?.players[seat]) return null;
        if (storageWorks || !isArtUrl(ref.url)) return SAVE_FAILED;
        sessionOnly.add(ref.id);
        session = true;
      } else sessionOnly.delete(ref.id);
      clearToast();
      store.game = setArt(store.game, seat, ref);
      remember(seat, { art: ref });
      persist();
      // Asked for again even when the seat had this very art (its saved image may have been missing).
      const prev = wanted.get(seat);
      wanted.delete(seat);
      updateTile(seat);
      if (prev && prev !== ref.id) unuse(prev);
      rows?.refresh(seat);
      if (session) rows?.note(seat, SESSION_ONLY);
      return null;
    };
    const chooseArt = (seat: number, ref: ArtRef) => exclusive(() => commitArt(seat, ref)).then((message) => (message === undefined ? 'Still saving the last art. Try again in a moment.' : message));
    const randomFor = async (seat: number) => {
      const message = await exclusive(async () => {
        rows?.note(seat, 'Finding art…');
        let ref: ArtRef;
        try {
          ref = await randomArt(client);
        } catch {
          return RANDOM_FAILED;
        }
        if (me !== drawId) return null;
        return commitArt(seat, ref);
      });
      if (message && me === drawId) rows?.note(seat, message);
    };
    // Behind the same guard as a pick or a random: removing while one is still landing would let it put the art back.
    const removeArt = (seat: number) =>
      void exclusive(async () => {
        clearToast();
        store.game = setArt(store.game!, seat, null);
        remember(seat, { art: null });
        persist();
        updateTile(seat);
        rows?.refresh(seat);
        rows?.note(seat, '');
      });

    /** Saves a seat's name, art and accent as a new profile, or says why not. */
    const saveProfile = (seat: number) => {
      const list = store.profiles ?? [];
      let p = profileFromSeat(store.game!.players[seat], newProfileId());
      if (!p) return rows?.profileNote(seat, NEED_NAME);
      while (list.some((q) => q.id === p!.id)) p = { ...p, id: newProfileId() };
      const next = addProfile(list, p);
      if (!next) return rows?.profileNote(seat, PROFILES_FULL);
      store.profiles = next;
      persist();
      rows?.profileNote(seat, `Saved ${p.name} as a profile.`);
    };
    /**
     * Copies a profile onto a seat, behind the same one-art-change guard as a pick. Its image is fetched again when the cache
     * lost it; when that fails the seat still gets the name and accent (and the tile its accent colour) with a notice.
     */
    const useProfile = async (seat: number, profile: Profile) => {
      const message = await exclusive(async () => {
        rows?.profileNote(seat, '');
        rows?.note(seat, '');
        let art = profile.art;
        let problem = '';
        let session = false;
        if (art) {
          const saved = await artStore.save(art, keepSet(art.id));
          if (me !== drawId || !store.game?.players[seat]) return null;
          if (saved === null) {
            const storageWorks = await artStore.remove(PROBE);
            if (me !== drawId || !store.game?.players[seat]) return null;
            if (!storageWorks && isArtUrl(art.url)) {
              sessionOnly.add(art.id);
              session = true;
            } else {
              art = undefined;
              problem = artUnavailable(profile.name);
            }
          } else sessionOnly.delete(art.id);
        }
        clearToast();
        const prev = wanted.get(seat);
        store.game = applyProfile(store.game!, seat, art ? profile : { id: profile.id, name: profile.name, ...(profile.accent ? { accent: profile.accent } : {}) });
        remember(seat, { name: profile.name, art: art ?? null, accent: profile.accent ?? null });
        persist();
        // Asked for again even when the seat had this very art (its saved image may have been missing).
        if (art) wanted.delete(seat);
        updateTile(seat);
        if (art && prev && prev !== art.id) unuse(prev);
        rows?.refresh(seat);
        rows?.applied(seat);
        rows?.profileNote(seat, problem);
        if (session) rows?.note(seat, SESSION_ONLY);
        return null;
      });
      if (message === undefined && me === drawId) rows?.profileNote(seat, STILL_SAVING);
    };

    const edit = h('button', { type: 'button', class: 'button' }, 'Edit names & colors');
    edit.addEventListener('click', () => {
      const closeEdit = h('button', { type: 'button', class: 'button' }, 'Close');
      rows = playerRows({
        count: seats.length,
        name: (i) => store.game!.players[i].name,
        color: (i) => store.game!.players[i].color,
        onName: (i, v) => {
          clearToast();
          store.game = setName(store.game!, i, v);
          remember(i, { name: v });
          updateAll();
          persist();
        },
        onColor: (i, c) => {
          // A palette color replaces any accent: the accent is what the seat showed instead of the palette.
          clearToast();
          store.game = setAccent(setColor(store.game!, i, c), i, null);
          remember(i, { color: c, accent: null });
          updateAll();
          persist();
        },
        accent: {
          current: (i) => store.game!.players[i].accent,
          suggest: suggestFor,
          set: (i, hex) => {
            clearToast();
            store.game = setAccent(store.game!, i, hex);
            remember(i, { accent: hex });
            updateAll();
            persist();
          },
        },
        art: {
          current: (i) => store.game!.players[i].art,
          choose: (i) => openArtPicker({ host: view, client, label: store.game!.players[i].name, onPick: (ref) => chooseArt(i, ref) }),
          random: (i) => void randomFor(i),
          remove: removeArt,
        },
        profile: {
          save: saveProfile,
          use: (i) => openProfilePicker({ host: view, profiles: store.profiles ?? [], label: store.game!.players[i].name, onPick: (p) => void useProfile(i, p) }),
        },
      });
      const mine = rows;
      const dlg = h('dialog', { class: 'picker sheet', 'aria-labelledby': 'edit-h' }, h('h2', { id: 'edit-h' }, 'Edit players'), mine.el, h('div', { class: 'actions' }, closeEdit));
      closeEdit.addEventListener('click', () => dlg.close());
      dlg.addEventListener('close', () => {
        if (rows === mine) rows = null;
        dlg.remove();
      });
      view.append(dlg);
      dlg.showModal();
    });
    /** Game menu → Profiles: the saved players with Rename and Delete. A delete is at once, with an undo for 8 seconds. */
    const profilesDialog = () => {
      let renaming: string | null = null;
      let undoing: { profile: Profile; index: number } | null = null;
      let timer = 0;
      const list = h('ul', { class: 'profile-list' });
      const empty = h('p', { class: 'muted' }, NO_SAVED);
      const toastEl = h('div', { class: 'toast profile-toast', role: 'status' });
      const closeBtn = h('button', { type: 'button', class: 'button' }, 'Close');
      const dlg = h('dialog', { class: 'picker sheet profiles', 'aria-labelledby': 'profiles-h' }, h('h2', { id: 'profiles-h' }, 'Profiles'), list, empty, toastEl, h('div', { class: 'actions' }, closeBtn));
      const dropToast = () => {
        const lostFocus = toastEl.contains(document.activeElement);
        window.clearTimeout(timer);
        timer = 0;
        undoing = null;
        toastEl.replaceChildren();
        if (lostFocus) closeBtn.focus();
      };
      const draw = (focus?: HTMLElement | null) => {
        const profiles = store.profiles ?? [];
        empty.hidden = profiles.length > 0;
        let target: HTMLElement | null = null;
        list.replaceChildren(
          ...profiles.map((p) => {
            const chip = h('span', { class: 'swatch-chip', 'aria-hidden': 'true', style: p.accent ? `--chip:${p.accent}` : '' });
            if (p.id === renaming) {
              const field = h('input', { type: 'text', maxlength: MAX_NAME, autocomplete: 'off', value: p.name, 'aria-label': `New name for ${p.name}`, 'aria-invalid': 'false' }) as HTMLInputElement;
              const error = h('p', { class: 'field-error profile-error', role: 'alert' });
              const save = h('button', { type: 'submit', class: 'button primary', 'aria-label': `Save name for ${p.name}` }, 'Save');
              const cancel = h('button', { type: 'button', class: 'button', 'aria-label': `Cancel renaming ${p.name}` }, 'Cancel');
              field.setAttribute('aria-describedby', (error.id = `profile-error-${p.id}`));
              field.addEventListener('input', () => {
                field.setAttribute('aria-invalid', 'false');
                error.textContent = '';
              });
              const form = h('form', { class: 'profile-rename' }, chip, field, save, cancel, error);
              form.addEventListener('submit', (e) => {
                e.preventDefault();
                if (field.value.trim() === '') {
                  field.setAttribute('aria-invalid', 'true');
                  error.textContent = 'Enter a name';
                  return;
                }
                store.profiles = renameProfile(store.profiles ?? [], p.id, field.value);
                persist();
                renaming = null;
                draw();
                list.querySelector<HTMLElement>(`[data-rename="${CSS.escape(p.id)}"]`)?.focus();
              });
              cancel.addEventListener('click', () => {
                renaming = null;
                draw();
                list.querySelector<HTMLElement>(`[data-rename="${CSS.escape(p.id)}"]`)?.focus();
              });
              target = field;
              return h('li', { class: 'profile-row renaming' }, form);
            }
            const rename = h('button', { type: 'button', class: 'button small', 'aria-label': `Rename ${p.name}` }, 'Rename');
            rename.dataset.rename = p.id;
            rename.addEventListener('click', () => {
              renaming = p.id;
              draw();
            });
            const del = h('button', { type: 'button', class: 'button small danger', 'aria-label': `Delete ${p.name}` }, 'Delete');
            del.addEventListener('click', () => {
              const current = store.profiles ?? [];
              const index = current.findIndex((q) => q.id === p.id);
              if (index < 0) return;
              store.profiles = deleteProfile(current, p.id);
              persist();
              dropToast();
              undoing = { profile: p, index };
              const undo = h('button', { type: 'button', class: 'button' }, 'Undo');
              undo.addEventListener('click', () => {
                const back = undoing;
                if (!back) return;
                dropToast();
                const now = store.profiles ?? [];
                if (now.length < MAX_PROFILES && !now.some((q) => q.id === back.profile.id)) {
                  store.profiles = [...now.slice(0, back.index), back.profile, ...now.slice(back.index)];
                  persist();
                }
                draw();
                list.querySelector<HTMLElement>(`[data-rename="${CSS.escape(back.profile.id)}"]`)?.focus();
              });
              toastEl.replaceChildren(h('span', {}, `Deleted ${p.name}`), undo);
              timer = window.setTimeout(dropToast, TOAST_MS);
              draw(undo);
            });
            return h('li', { class: 'profile-row' }, chip, h('span', { class: 'profile-name' }, p.name), rename, del);
          }),
        );
        (target ?? focus)?.focus();
      };
      closeBtn.addEventListener('click', () => dlg.close());
      dlg.addEventListener('close', () => {
        window.clearTimeout(timer);
        dlg.remove();
      });
      draw();
      view.append(dlg);
      dlg.showModal();
    };

    /** One roll at a time: the menu closes, the table lights up seat by seat, and the winner is marked and saved. */
    let rolling = false;
    const rollBtn = h('button', { type: 'button', class: 'button' }, 'Who goes first');
    rollBtn.addEventListener('click', () => {
      if (rolling) return;
      rolling = true;
      clearToast();
      open.disabled = true;
      menu.close();
      const seat = randomSeat(seats.length);
      const finish = () => {
        rolling = false;
        open.disabled = false;
        for (const t of parts.values()) t.el.classList.remove('rolling');
        if (me !== drawId || !store.game || seat >= store.game.players.length) return;
        store.game = setFirst(store.game, seat);
        updateAll();
        persist();
      };
      if (seats.length === 1 || matchMedia('(prefers-reduced-motion: reduce)').matches) return finish();
      const steps = 2 * seats.length + seat;
      const tick = (i: number) => {
        for (const t of parts.values()) t.el.classList.remove('rolling');
        if (me !== drawId || i > steps) return finish();
        parts.get(i % seats.length)?.el.classList.add('rolling');
        window.setTimeout(() => tick(i + 1), ROLL_STEP_MS);
      };
      tick(0);
    });
    /** One New game sheet at a time: a second tap while one is showing does nothing. */
    let sheetOpen = false;
    const openSetupSheet = (build: () => HTMLDialogElement) => {
      if (sheetOpen) return;
      sheetOpen = true;
      menu.close();
      const dlg = build();
      dlg.addEventListener('close', () => {
        sheetOpen = false;
        dlg.remove();
      });
      view.append(dlg);
      dlg.showModal();
    };

    /** Players and starting life for a fresh game, from the saved defaults. Starting asks first: a game always exists. */
    const newGameDialog = () => {
      const start = h('button', { type: 'submit', class: 'button primary' }, 'Start') as HTMLButtonElement;
      const close = h('button', { type: 'button', class: 'button' }, 'Close');
      const form = setupForm(store.defaults, (v) => (start.disabled = v == null));
      const saveDefault = h('input', { type: 'checkbox' }) as HTMLInputElement;
      const reset = h('button', { type: 'button', class: 'button danger' }, 'Reset life totals');
      const el = h(
        'form',
        { class: 'stack' },
        h('h2', { id: 'newgame-h' }, 'New game'),
        notice(),
        form.el,
        h('label', { class: 'check-row' }, saveDefault, 'Save as default'),
        h('div', { class: 'actions' }, start, reset, close),
      );
      const dlg = h('dialog', { class: 'picker sheet', 'aria-labelledby': 'newgame-h' }, el);
      close.addEventListener('click', () => dlg.close());
      reset.addEventListener('click', () => {
        dlg.close();
        resetTotals();
      });
      el.addEventListener('submit', (e) => {
        e.preventDefault();
        const picked = form.value();
        if (!picked) return;
        confirmDialog(view, {
          id: 'life-confirm-h',
          title: 'Replace the game in progress?',
          text: 'Its life totals will be lost.',
          keep: 'Keep current game',
          yes: 'Replace it',
          onYes: () => {
            store.setup = { ...store.setup, players: picked.players, startingLife: picked.startingLife };
            if (saveDefault.checked) store.defaults = picked;
            store.game = newGame(store.setup);
            future = false;
            persist();
            drawGame(view);
            // The sheet and the menu it came from are gone with the old draw; keep focus on the new game's menu button.
            view.querySelector<HTMLElement>('.table-menu')?.focus();
          },
        });
      });
      return dlg;
    };

    const newBtn = h('button', { type: 'button', class: 'button' }, 'New game');
    newBtn.addEventListener('click', () => openSetupSheet(newGameDialog));
    /** Game menu → Arrange seats: the table in small, drag one player onto another seat to trade places. */
    const arrangeBtn = h('button', { type: 'button', class: 'button' }, 'Arrange seats');
    arrangeBtn.addEventListener('click', () => {
      playersSheet.close();
      openSeatPicker({
        host: view,
        layout: () => seating(seats.length, store.game!.layout),
        five:
          seats.length === 5
            ? {
                current: () => store.game!.layout ?? 'top2',
                set: (layout: FiveLayout) => {
                  if (me !== drawId || !store.game) return;
                  const next = setLayout(store.game, layout);
                  if (next === store.game) return;
                  clearToast();
                  store.game = next;
                  store.setup = { ...store.setup, layout };
                  persist();
                  placeTiles(); // the tiles move, they are not redrawn: nobody dies again and the open dialog stays
                  placeHub();
                },
              }
            : undefined,
        players: () => store.game!.players.map((p) => ({ name: p.name, color: p.color, accent: p.accent, life: p.life })),
        onSwap: (a, b) => {
          if (me !== drawId || !store.game) return;
          clearToast();
          const next = swapSeats(store.game, a, b);
          if (next === store.game) return;
          store.game = next;
          store.setup = swapSetupSeats(store.setup, a, b);
          // The players moved, they did not just die: set each moved seat's dead state first so no burst plays.
          for (const s of [a, b]) parts.get(s)!.el.dataset.dead = String(isDead(next, s));
          updateAll();
          persist();
        },
        onClose: () => open.focus(),
      });
    });
    const profilesBtn = h('button', { type: 'button', class: 'button' }, 'Profiles');
    profilesBtn.addEventListener('click', profilesDialog);
    /** A tap on the dimmed page behind a dialog closes it; a tap on the dialog itself (its padding too) or a key press does not. */
    const dismissOutside = (dlg: HTMLDialogElement) =>
      dlg.addEventListener('click', (e) => {
        if (e.target !== dlg) return;
        const r = dlg.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
      });
    const playersClose = h('button', { type: 'button', class: 'button' }, 'Close');
    /** Game menu → Players: who is at the table and where they sit. The dialogs these open sit over this sheet, as they did over the menu. */
    const playersSheet = h(
      'dialog',
      { class: 'picker', 'aria-labelledby': 'players-menu-h' },
      h('h2', { id: 'players-menu-h' }, 'Players'),
      h('div', { class: 'menu-actions' }, edit, profilesBtn, seats.length > 1 ? arrangeBtn : null, playersClose),
    );
    playersClose.addEventListener('click', () => playersSheet.close());
    dismissOutside(playersSheet);
    const playersBtn = h('button', { type: 'button', class: 'button' }, 'Players');
    playersBtn.addEventListener('click', () => {
      menu.close();
      playersSheet.showModal();
    });
    const closeMenu = h('button', { type: 'button', class: 'button small', 'aria-label': 'Close menu' }, '✕');
    const menu = h(
      'dialog',
      { class: 'picker', 'aria-labelledby': 'game-menu-h' },
      h('div', { class: 'picker-head' }, h('h2', { id: 'game-menu-h' }, 'Game menu'), closeMenu),
      notice(),
      awakeNote(),
      h('div', { class: 'menu-actions' }, undoBtn, rollBtn, newBtn, playersBtn, h('a', { class: 'button', href: '#/' }, 'Leave game')),
    );
    closeMenu.addEventListener('click', () => menu.close());
    dismissOutside(menu);
    const open = h('button', { type: 'button', class: `table-menu${top.length ? '' : ' corner'}`, 'aria-label': 'Game menu' }, h('span', { class: 'menu-icon', 'aria-hidden': 'true' }));
    open.addEventListener('click', () => {
      refreshUndo();
      menu.showModal();
    });

    if (seats.length === 1) {
      solo = createSoloPanel({
        opponents: () => soloOpponents(store.game!),
        setOpponents: (n) => {
          if (me !== drawId || !store.game) return;
          const next = setOpponents(store.game, n);
          if (next === store.game) return;
          clearToast();
          store.game = next;
          updateAll();
          refreshUndo();
          persist();
        },
        row: (label, target, lethalAt) => counterRow(0, label, target, lethalAt),
      });
    }
    const tiles = new Map(seats.map((s) => [s, tile(s, false)]));
    const topRow = h('div', { class: 'table-row top' });
    const bottomRow = h('div', { class: 'table-row bottom' });
    const sideCol = h('div', { class: 'table-side' });
    /** Puts every tile where the table's layout seats it: rows along the long edges, and one seat on a short side. */
    const placeTiles = () => {
      const seated = seating(seats.length, store.game!.layout);
      const put = (row: HTMLElement, list: number[], turn: '0' | '180' | '-90') =>
        row.replaceChildren(...list.map((s) => {
          const el = tiles.get(s)!;
          el.dataset.rotate = turn;
          return el;
        }));
      put(topRow, seated.top, '180');
      put(bottomRow, seated.bottom, '0');
      put(sideCol, seated.side, '-90');
    };
    placeTiles();

    view.replaceChildren(
      h('section', { class: 'table', 'data-players': String(seats.length), 'aria-label': 'Life totals' }, h('div', { class: 'table-rows' }, top.length ? topRow : null, bottomRow, solo?.el ?? null), sideCol, open, toast, menu, playersSheet),
    );
    /**
     * Cuts a rounded hole in each tile around the center Menu button, one gap (the 6px between tiles) wider than the button on every side,
     * and tells the tile's art where the hole is so its glow and outline follow the hole's edge, as they do along the gap to the next player.
     */
    const placeHub = () => {
      if (!open.isConnected || open.classList.contains('corner')) return;
      const GAP = 6; // the table's gap between tiles, in px (.table in style.css)
      const R = 14 + GAP; // the button's corner radius plus the gap keeps the two curves concentric
      const m = open.getBoundingClientRect();
      for (const { el, art } of parts.values()) {
        const t = el.getBoundingClientRect();
        const x = m.left - GAP - t.left;
        const y = m.top - GAP - t.top;
        const w = m.width + 2 * GAP;
        const hh = m.height + 2 * GAP;
        const near = x < t.width && x + w > 0 && y < t.height && y + hh > 0;
        art.style.setProperty('--hub-on', near ? '1' : '0');
        art.style.setProperty('--hx', `${x}px`);
        art.style.setProperty('--hy', `${y}px`);
        art.style.setProperty('--hw', `${w}px`);
        art.style.setProperty('--hh', `${hh}px`);
        const mask = near
          ? `url("data:image/svg+xml,${encodeURIComponent(
              `<svg xmlns='http://www.w3.org/2000/svg' width='${t.width}' height='${t.height}'><path fill-rule='evenodd' d='M0 0H${t.width}V${t.height}H0Z M${x + R} ${y}H${x + w - R}A${R} ${R} 0 0 1 ${x + w} ${y + R}V${y + hh - R}A${R} ${R} 0 0 1 ${x + w - R} ${y + hh}H${x + R}A${R} ${R} 0 0 1 ${x} ${y + hh - R}V${y + R}A${R} ${R} 0 0 1 ${x + R} ${y}Z'/></svg>`,
            )}")`
          : '';
        el.style.setProperty('mask-image', mask);
        el.style.setProperty('-webkit-mask-image', mask);
      }
    };
    if (typeof ResizeObserver !== 'undefined') {
      hubWatch?.disconnect();
      hubWatch = new ResizeObserver(placeHub);
      hubWatch.observe(view.querySelector('.table')!);
    }
    updateAll(); // first, so no style is computed (and no transition starts) from the tiles' alive look
    placeHub();
    orientationListener?.(orientationFor(seats.length));
  }

  return {
    hasGame: () => !!store.game,
    orientation: () => orientationFor(store.game?.players.length ?? store.defaults.players),
    onOrientation(listener) {
      orientationListener = listener;
    },
    setAwake(on) {
      if (on && !stopAwake) {
        awakeState = null;
        const deps: AwakeDeps = { wakeLock: (navigator as unknown as { wakeLock?: AwakeDeps['wakeLock'] }).wakeLock, doc: document };
        stopAwake = keepAwake(deps, (state) => {
          awakeState = state;
          for (const n of awakeNotes) n.textContent = state === 'unsupported' || state === 'denied' ? AWAKE_MSG : '';
        });
      } else if (!on && stopAwake) {
        stopAwake();
        stopAwake = null;
      }
    },
    profiles: () => [...(store.profiles ?? [])],
    mergeProfiles(incoming) {
      const merged = mergeInto(store.profiles ?? [], incoming);
      if (merged.added > 0) {
        store.profiles = merged.profiles;
        persist();
      }
      return { added: merged.added, skipped: merged.skipped };
    },
    ensureGame() {
      if (!store.game) {
        store.game = gameFromDefaults(store);
        persist();
      }
    },
    render(view) {
      if (drawn) return;
      drawn = true;
      drawGame(view);
    },
  };
}
