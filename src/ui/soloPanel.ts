/**
 * The counters panel of a 1-player game (one person using the app for their own game at a real table): Poison and the
 * commander damage taken from each opponent, 3 opponents by default. Press and hold the "Commander damage" heading (or press
 * Enter or Space on it) and a − and + appear to change the number of opponents from 1 to 7; they go away on Done or after a few
 * seconds unused. The panel only draws; the rows are built by `row` and the game changes through `setOpponents`.
 */

import { CMDR_LETHAL, POISON_LETHAL, SOLO_OPPONENTS, type Target } from '../lib/life';
import { h } from './dom';

const HOLD_MS = 500;
const IDLE_MS = 5000;

export interface SoloPanelOptions {
  /** How many opponents the game tracks right now. */
  opponents(): number;
  setOpponents(n: number): void;
  /** One counter row (name, − and + buttons, lethal flag) for the one player's counter. */
  row(label: string, target: Target, lethalAt: number): HTMLElement;
}

export function createSoloPanel(o: SoloPanelOptions): { el: HTMLElement; redraw(): void } {
  const poison = h('div', { class: 'solo-poison' });
  const list = h('div', { class: 'solo-opponents' });
  const heading = h('button', { type: 'button', class: 'solo-heading', 'aria-label': 'Commander damage, hold to change the number of opponents' }, 'Commander damage');
  const count = h('output', { class: 'solo-count' });
  const fewer = h('button', { type: 'button', class: 'button small', 'aria-label': 'Fewer opponents' }, '−') as HTMLButtonElement;
  const more = h('button', { type: 'button', class: 'button small', 'aria-label': 'More opponents' }, '+') as HTMLButtonElement;
  const done = h('button', { type: 'button', class: 'button small' }, 'Done');
  const steppers = h('div', { class: 'solo-steppers', role: 'group', 'aria-label': 'Number of opponents', hidden: true }, fewer, count, more, done);
  const el = h('section', { class: 'solo-panel', 'aria-label': 'Counters' }, poison, h('div', { class: 'solo-head' }, heading, steppers), list);

  let idle = 0;
  const hide = () => {
    window.clearTimeout(idle);
    steppers.hidden = true;
  };
  const touch = () => {
    window.clearTimeout(idle);
    idle = window.setTimeout(hide, IDLE_MS);
  };
  const show = () => {
    steppers.hidden = false;
    touch();
  };

  let holdTimer = 0;
  const stopHold = () => window.clearTimeout(holdTimer);
  heading.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    stopHold();
    holdTimer = window.setTimeout(show, HOLD_MS);
  });
  for (const ev of ['pointerup', 'pointercancel', 'pointerleave'] as const) heading.addEventListener(ev, stopHold);
  heading.addEventListener('contextmenu', (e) => e.preventDefault()); // a long press on a phone must not open the page's menu
  heading.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    e.preventDefault();
    show();
  });

  fewer.addEventListener('click', () => {
    touch();
    o.setOpponents(o.opponents() - 1);
  });
  more.addEventListener('click', () => {
    touch();
    o.setOpponents(o.opponents() + 1);
  });
  done.addEventListener('click', hide);

  const redraw = () => {
    const n = o.opponents();
    poison.replaceChildren(o.row('Poison', { kind: 'poison' }, POISON_LETHAL));
    list.replaceChildren(...Array.from({ length: n }, (_, i) => o.row(`Opponent ${i + 1}`, { kind: 'cmdr', from: i + 1, slot: 0 }, CMDR_LETHAL)));
    count.textContent = String(n);
    fewer.disabled = n <= SOLO_OPPONENTS.min;
    more.disabled = n >= SOLO_OPPONENTS.max;
  };
  redraw();
  return { el, redraw };
}
