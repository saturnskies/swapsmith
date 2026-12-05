---
description: Implementation plan for the Life Counter table and menu round — 60 preset and brighter art, a 5-item Game menu, 4- and 5-player layouts, status bar and orientation by player count, and the solo portrait panel
status: draft
updated: 2026-12-05
---

# Life Counter Table and Menu Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the changes in the spec: visible status bar, orientation by player count, 4- and 5-player layouts, a 5-item Game menu, a 60 life preset, brighter art, and a solo portrait panel.

**Architecture:** Pure logic stays in `src/lib/life.ts` (seating by layout, orientation rule, solo commander damage) and is unit-tested; `src/ui/life.ts` renders from it; `src/style.css` holds the layouts; `src/ui/native.ts` and `MainActivity.java` carry the screen lock and bar visibility. Each task is a vertical slice with its own tests, committed on its own.

**Tech Stack:** TypeScript, Vite, Vitest, Playwright, Capacitor 8 (Android).

**Spec:** [`docs/superpowers/specs/2026-12-05-life-counter-table-and-menu.md`](../specs/2026-12-05-life-counter-table-and-menu.md)

## Global Constraints

- Orientation: 1 and 2 players portrait; 3–6 landscape (either side); app only, browsers do nothing.
- 4 players: landscape 2×2, top row upside down (seats 2, 3), bottom row upright (seats 1, 0); the old `data-layout='side'` layout and its CSS are removed (finish the migration, no two patterns).
- 5-player layouts: `top2` (default, 2 top / 3 bottom), `top3` (3 top / 2 bottom), `side` (2 top / 2 bottom / 1 on a short side).
- Game menu: Undo · Who goes first · New game · Players · Leave game; Close = ✕ or tap outside.
- Life presets: 20, 30, 40, 60, Custom.
- Brightness: `SCRIM_ALPHA` 0.4 → ~0.2; glows about half; text stays ≥ 4.5:1 (`TEXT_SCRIM_TOTAL` contrast tests stay green).
- Solo (1 player): portrait, life tile on the top half, panel on the bottom half with Poison and Commander damage (3 opponents by default, 1–7 by press-and-hold on the Commander damage heading, each with an optional Partner counter; a 1-player game is one person's own counter at a real table, not playing alone); no new counter kinds; no tablet mode.
- Storage: `swapsmith:life` stays version 1; new fields are optional (an older app ignores them). Never change the `swapsmith:v1` key or package id (CLAUDE.md, Android signing).
- Commit per file with a specific message; run `npm run check` before each task's final commit; `tools/doc-index.sh` after touching docs.

## Review Focus

- A saved game from before this change (no layout field, 1–6 players) loads and draws without error.
- A 5-player game switched between the three layouts keeps every player's life, counters and seat numbers (only positions change).
- Changing the player count in New game while on the Life tab changes the requested orientation (portrait ↔ landscape) in the same step.
- A dead player in any new layout does not replay the death burst when layouts or seats change.
- Solo commander damage: undo restores it, 21 from one source marks the solo player dead, reset clears it, and a restored backup with `cmdr` keys `1:0`–`7:1` on a 1-player game survives load.
- Lowering the opponent count discards that opponent's damage and undo entries, and an undo after that never resurrects it; the count survives reload, reset and restore, and is ignored on games with 2+ players.
- Reset life totals is still reachable and still offers Undo for 8 seconds after the menu shrinks.

---

### Task 1: 60 preset and brighter art

**Files:**
- Modify: `src/lib/life.ts` (`LIFE_PRESETS`), `src/lib/art.ts` (`SCRIM_ALPHA`, `TEXT_SCRIM_ALPHA`), `src/style.css` (glows near lines 488 and 592)
- Test: `tests/unit/life.test.ts`, `tests/unit/art.test.ts`, `tests/e2e/life.spec.ts`

**Interfaces:**
- Produces: `LIFE_PRESETS = [20, 30, 40, 60] as const`; `SCRIM_ALPHA = 0.2`; `TEXT_SCRIM_ALPHA` chosen so `TEXT_SCRIM_TOTAL` stays ≥ 0.58 (0.48 gives 0.584).

- [ ] **Step 1: Write failing tests.** Unit: `expect(LIFE_PRESETS).toContain(60)`; `expect(SCRIM_ALPHA).toBeLessThanOrEqual(0.25)`. Existing art contrast test (white text on brightest art at `TEXT_SCRIM_TOTAL`) must still pass. E2E in `life.spec.ts`: `start(page, { players: 2, life: 60 })` then `life(page, 0)` has text `60`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/life.test.ts tests/unit/art.test.ts` and `npx playwright test tests/e2e/life.spec.ts` — the new assertions FAIL.
- [ ] **Step 3: Implement.** Change the constants. In `style.css` halve the inset glow on `.tile-art` (`inset 0 0 34px 4px … 85%` → `inset 0 0 18px 2px … 45%`) and the same on `.hub-glow` (`0 0 34px 4px … 85%` → `0 0 18px 2px … 45%`); keep the 3px solid edge.
- [ ] **Step 4: Run** the same commands plus `npm run typecheck`; all PASS. Take a Playwright screenshot of a tile with art (see `tests/e2e/life-art.spec.ts` for how art is mocked) and confirm the art is visibly brighter and text readable; tune numbers only if it is not.
- [ ] **Step 5: Commit** (separate commits: `src/lib/life.ts`, `src/lib/art.ts`, `src/style.css`, each test file).

---

### Task 2: Seating by layout (pure logic)

**Files:**
- Modify: `src/lib/life.ts`
- Test: `tests/unit/life.test.ts`

**Interfaces:**
- Produces:
  - `export type FiveLayout = 'top2' | 'top3' | 'side'`
  - `export function seating(n: number, five?: FiveLayout): { top: number[]; bottom: number[]; side: number[] }` — `side` is `[]` except for `five === 'side'` with `n === 5`. `five` is ignored unless `n === 5`.
  - `Game.layout?: FiveLayout` and `Setup.layout?: FiveLayout`, copied by `newGame(setup)` and kept by `resetGame`, `swapSeats`; `export function setLayout(game: Game, layout: FiveLayout): Game` (same game returned when unchanged or not 5 players); `sanitizeLayout(x: unknown): FiveLayout | undefined` used by `sanitizeGame` and `sanitizeSetup`.
  - `export function orientationFor(players: number): 'portrait' | 'landscape'` — 1, 2 → portrait; else landscape.
- Seat order stays clockwise from the bottom left. For 5 players: `top2` top `[1,2]`, bottom `[0,4,3]` (today's); `top3` top `[1,2,3]`, bottom `[0,4]`; `side` top `[1,2]`, side `[3]`, bottom `[0,4]`.

- [ ] **Step 1: Write failing tests** (extend the `seating` table: add `side: []` to every existing row, plus rows for `top3` and `side` as above). Add: sanitizer drops an unknown layout string and keeps a valid one; `loadLife` of a pre-change save (no layout) round-trips unchanged; `setLayout` on a 4-player game returns the same object; `orientationFor` table for 1–6; every layout seats each player exactly once.
- [ ] **Step 2: Run** `npx vitest run tests/unit/life.test.ts` — FAIL.
- [ ] **Step 3: Implement** the signatures above. `loadLife` stays version 1.
- [ ] **Step 4: Run** `npx vitest run tests/unit/life.test.ts && npm run typecheck` — PASS (callers of `seating` in `life.ts`/`seatPicker.ts` still compile since the extra field is additive).
- [ ] **Step 5: Commit.**

---

### Task 3: 4- and 5-player layouts, with a Layout row in Arrange seats

**Files:**
- Modify: `src/ui/life.ts` (table build near line 1171, `data-layout`), `src/ui/seatPicker.ts`, `src/style.css` (remove `[data-layout='side']` rules at ~473, 494–500; add 2×2 and side-seat rules)
- Test: `tests/e2e/life-seats.spec.ts`, `tests/e2e/life.spec.ts`, `tests/e2e/life-counters.spec.ts`

**Interfaces:**
- Consumes: `seating(n, five)`, `setLayout`, `Game.layout` (Task 2).
- Produces: `openSeatPicker` options gain `layout: { top: number[]; bottom: number[]; side: number[] }`, `fiveLayout?: FiveLayout` and `onLayout?(l: FiveLayout): void`; with `onLayout` set, the dialog shows a "Layout" segmented row (labels "2 top, 3 bottom" / "3 top, 2 bottom" / "2 top, 2 bottom, 1 side") above the grid and redraws the grid after a choice. The table section gets `data-players` only (no `data-layout`); a short-side seat sits in a `.table-side` column at the table's right edge, its tile content rotated −90°.

- [ ] **Step 1: Write failing e2e tests.** `life.spec.ts`: with 4 players, tiles 2 and 3 (top row) are rotated 180° and tile 1, 0 are upright; the tiles are arranged 2×2 (compare bounding boxes: top row y < bottom row y, two tiles per row). `life-seats.spec.ts`: with 5 players, Arrange seats shows a "Layout" group; choosing "3 top, 2 bottom" gives `.table-row.top` three tiles and `.table-row.bottom` two; "2 top, 2 bottom, 1 side" gives a `.table-side` tile for seat 3 (player 4); after each switch every player's life is unchanged; reload keeps the choice; a dead player stays `data-dying` absent after a switch. The existing 4-player sideways expectations in `life-seats.spec.ts` and `life-counters.spec.ts` are rewritten for 2×2.
- [ ] **Step 2: Run** `npx playwright test tests/e2e/life*.spec.ts` — new assertions FAIL.
- [ ] **Step 3: Implement.** Build rows from `seating(n, game.layout)`; wire `onLayout` to `setLayout` + `store.setup = { ...store.setup, layout }` + `persist()` + `drawGame(view)` (preset each tile's `data-dead` first, as the swap does). Delete the `side` CSS and any now-unused rules; the Menu button/hub cut-out (`placeHub`) must still sit at the table center for each layout, and at the corner for 1 player.
- [ ] **Step 4: Run** `npx playwright test tests/e2e/life*.spec.ts && npm run typecheck` — PASS. Screenshot 4 players and each 5-player layout at 800×360 landscape and compare to the spec's mockup.
- [ ] **Step 5: Commit** (per file).

---

### Task 4: The 5-item Game menu

**Files:**
- Modify: `src/ui/life.ts` (menu near lines 698–1170: `menu`, `reset`, `defaultsDialog`, `newGameDialog`, `edit`, `arrangeBtn`, `profilesBtn`), `src/style.css`
- Test: `tests/e2e/life-helpers.ts` and every spec that clicks `Edit names & colors`, `Arrange seats`, `Profiles`, `Defaults` or `Reset life totals` (`life-players.spec.ts`, `life-profiles.spec.ts`, `life-seats.spec.ts`, `life.spec.ts`, `life-accent.spec.ts`, `life-art.spec.ts`, `life-counters.spec.ts`, `life-death.spec.ts`)

**Interfaces:**
- Produces: Game menu dialog (name `Game menu`) with buttons `Undo`, `Who goes first`, `New game`, `Players`, and link `Leave game`, plus a `✕` button (`aria-label="Close menu"`) and light dismiss (click on the backdrop closes). `Players` opens a sheet named `Players` with `Edit names & colors`, `Profiles` and (more than 1 player) `Arrange seats`, each opening the dialog it opens today. The `New game` sheet gains a `Save as default` checkbox (writes `store.defaults` on Start, replacing the Defaults dialog) and a `Reset life totals` button that keeps the same players and offers Undo for 8 seconds as today (replacing the menu's danger button). The helper exports `editPlayers`, `menu`, `start` keep their names and signatures; `editPlayers` now goes Menu → Players → Edit names & colors.

- [ ] **Step 1: Write failing tests.** `life.spec.ts`: the Game menu has exactly the five items above and no `Defaults`, `Profiles`, `Reset life totals` or `Roll for first player` buttons; `Players` lists the three entries (two for 1 player); clicking the backdrop closes the menu; New game with `Save as default` checked changes what a later fresh game starts with, unchecked does not; `Reset life totals` inside New game resets life and shows the Undo toast, Undo restores. Roll (renamed `Who goes first`) still marks a winner.
- [ ] **Step 2: Run** `npx playwright test tests/e2e/life*.spec.ts` — FAIL.
- [ ] **Step 3: Implement** the new structure, reusing the existing dialog builders; remove `defaultsDialog` and the old buttons (no two patterns). Update the in-app strings that point at old menu paths (`PROFILES_FULL`, `NO_SAVED` near line 64) to "Menu → Players → Profiles" wording. Update `life-helpers.ts` and fix every spec that used the old paths.
- [ ] **Step 4: Run** `npm run check` — PASS (all unit and e2e).
- [ ] **Step 5: Commit** (per file; helpers and specs may share a commit per spec file).

---

### Task 5: Status bar stays visible; orientation follows player count

**Files:**
- Modify: `src/ui/native.ts` (`setImmersive`), `src/ui/app.ts` (line ~140), `src/ui/life.ts` (expose the orientation), `android/app/src/main/java/io/github/saturnskies/swapsmith/MainActivity.java`, `src/style.css` (top padding), `docs/android-build.md` if it mentions immersive
- Test: `tests/unit/life.test.ts` (`orientationFor` from Task 2), `tests/unit/native.test.ts` (new)

**Interfaces:**
- Consumes: `orientationFor(players)` (Task 2).
- Produces: `setImmersive(on: boolean)` hides only the navigation bar (`SystemBars.hide({ bar: SystemBarType.NavigationBar })`) and shows all bars when off; the status bar is never hidden. `export function setOrientation(o: 'portrait' | 'landscape' | 'free'): void` replaces `setLandscape`, calling the bridge `SwapsmithNative.setOrientation(String)`, which maps to `SCREEN_ORIENTATION_SENSOR_PORTRAIT`, `SCREEN_ORIENTATION_SENSOR_LANDSCAPE` or `SCREEN_ORIENTATION_UNSPECIFIED`. `Life` gains `orientation(): 'portrait' | 'landscape'` (from the current game) and calls an `onOrientation(o)` hook after every draw so New game with a different count re-locks the screen; `app.ts` calls `setOrientation(tab === 'life' ? life.orientation() : 'free')` on every tab change.

- [ ] **Step 1: Write failing tests.** `native.test.ts` with a stubbed `Capacitor.isNativePlatform` and `window.SwapsmithNative`: `setOrientation('portrait')` calls the bridge with `'portrait'`; on a non-native platform nothing is called and nothing throws; a missing bridge does not throw. E2E (browser, no native): starting New game 2→4 players still draws, and `window.__orientation` is not needed — skip native assertions there.
- [ ] **Step 2: Run** `npx vitest run tests/unit/native.test.ts` — FAIL.
- [ ] **Step 3: Implement** as above. With the status bar showing, the table's top padding must clear it: confirm `.table` padding uses the safe-area top inset (it does today); add the inset the Capacitor SystemBars plugin exposes if `env()` is 0 with a visible bar (check the plugin docs via context7 first).
- [ ] **Step 4: Run** `npm run check`; then `npm run apk:debug` if the toolchain exists here (CLAUDE.md: JDK 21, Android SDK); otherwise state it was not built.
- [ ] **Step 5: Commit.** **Manual check on a phone (cannot run here):** status bar and notifications visible on the Life tab; 2 and 1 players lock portrait; 3+ lock landscape either side; New game 2→4 rotates the screen; leaving the Life tab frees rotation. Report this as unverified until the user has done it.

---

### Task 6: Solo portrait panel

**Files:**
- Create: `src/ui/soloPanel.ts`
- Modify: `src/lib/life.ts` (virtual opponents for 1 player), `src/ui/life.ts` (build the solo screen), `src/style.css`
- Test: `tests/unit/life.test.ts`, `tests/e2e/life-solo.spec.ts` (new)

**Interfaces:**
- Produces in `src/lib/life.ts`: `export const SOLO_OPPONENTS = { min: 1, max: 7, default: 3 } as const`; `Game.opponents?: number` (1–7, absent means 3, only read when there is 1 player, sanitized on load, kept by `resetGame`); `export function setOpponents(game: Game, n: number): Game` (clamps to 1–7, returns the same game when unchanged or when there is not exactly 1 player; lowering drops the removed opponents' `cmdr` entries and undo entries, as `setPartners` does); for a 1-player game `exists`, the sanitizer regexes (widen `[0-5]` to `[0-7]` for `from`) and `warnings` accept commander damage `from` 1 to `opponents` with slot 0 or 1 (slot 1 is that opponent's partner), without needing those seats to exist or a `partners` flag; with 2+ players behavior is unchanged. `warnings` text for a virtual source is `Commander damage N from an opponent`.
- `export function createSoloPanel(o: { game(): Game; change(t: Target, delta: number): void; setOpponents(n: number): void }): { el: HTMLElement; refresh(): void }` in `src/ui/soloPanel.ts`: rows `Poison` and `Opponent 1`–`Opponent N` (N = `game.opponents ?? 3`), each with − and + buttons and a `Partner` button that reveals that opponent's partner counter (shown automatically when its value is above 0; reveal state is not saved); the panel scrolls inside its half if the rows do not fit; the `Commander damage` heading is a button (`aria-label` "Commander damage, hold to change the number of opponents") whose press-and-hold (500 ms) or keyboard Enter/Space shows `Fewer opponents` / `More opponents` (− and +) with the current count, calling `o.setOpponents(n)`, and hides them again after a tap on Done or 5 s without use; buttons (`aria-label` `Poison: lose 1`/`gain 1`, etc., values 0–99 through `applyChange`, so undo and the 21-damage lethal rule are the existing ones).
- Layout: with `data-players='1'` the table is one tile on the top half (`flex: 0 0 50%`) and the panel fills the bottom half; the tile's `Counters` button is hidden for 1 player; the Menu button stays in the corner.

- [ ] **Step 1: Write failing tests.** Unit: on a 1-player game `applyChange(g, 0, { kind: 'cmdr', from: 1, slot: 0 }, 5)` returns a game with that counter at 5 and `undo` restores 0; `from: 4` on a default 1-player game returns the same game, `setOpponents(g, 7)` then `from: 7, slot: 1` succeeds, `setOpponents(g, 8)` clamps to 7, `setOpponents(g, 0)` clamps to 1, `setOpponents` lowering from 7 to 3 drops a 21 from opponent 6 and its undo entry, and `from: 5, slot: 1` (with `opponents` 5) succeeds on a 1-player game but returns the same game on a 2-player game whose seat 1 has no partner; 21 from opponent 2 makes `isDead(g, 0)` true; `resetGame` clears it; a saved 1-player game with `opponents: 6` and `cmdr: { '1:0': 7, '6:1': 2 }`; `opponents: 12` loads as 7 and `opponents: 'x'` as 3 survives `loadLife`; the same keys on a 2-player game are dropped as today. E2E `life-solo.spec.ts`: New game with 1 player shows the tile in the top half (tile bottom ≤ viewport height/2 + tolerance) and the panel below; three opponent rows show by default; a long press on the Commander damage heading (mouse down for 600 ms) shows the steppers, + adds Opponent 4, + to 7 stops, − back to 1 leaves Opponent 1, the count survives a reload; + on Poison and on Opponent 1 changes the values; tapping Partner on Opponent 2 reveals a counter that changes; 10 poison shows the death state; Menu → Undo reverts the last one; with 2 players the panel is absent.
- [ ] **Step 2: Run** `npx vitest run tests/unit/life.test.ts && npx playwright test tests/e2e/life-solo.spec.ts` — FAIL.
- [ ] **Step 3: Implement** the signatures above.
- [ ] **Step 4: Run** `npm run check` — PASS. Screenshot the solo screen at 360×720 and compare to the approved mockup.
- [ ] **Step 5: Commit.**

---

### Task 7: Docs and wrap-up

**Files:**
- Modify: `CLAUDE.md` (the `src/ui/seatPicker.ts`, `src/ui/life.ts`, native and `src/lib/art.ts` lines that describe `side` seats, immersive, the scrim and the menu), the spec's `status` → `current`, `docs/superpowers/plans` front matter → `done`; add `src/ui/soloPanel.ts` to the architecture list
- Test: `tools/doc-index.sh --check`

- [ ] **Step 1:** Update the docs as listed; grep `CLAUDE.md`, `docs/` and `tutorial/` for `side` layout, "landscape", "Defaults" menu and `setLandscape` mentions still teaching the old behavior.
- [ ] **Step 2:** Run `tools/doc-index.sh && tools/doc-index.sh --check && npm run check` — all PASS.
- [ ] **Step 3: Commit and push** to `claude/life-counter-ui-adjustments-m5gdnx`. Do not open a PR unless the user asks.

## Self-review notes

- Spec coverage: status bar and orientation (Task 5), 4-player 2×2 and 5-player layouts (Tasks 2–3), 5-item menu (Task 4), 60 preset and brightness (Task 1), solo panel (Task 6), non-goals untouched.
- Builder calls recorded here: the 1-player panel has 3 opponents by default and 1–7 by press-and-hold (keyboard Enter/Space does the same, so it is not touch-only), each with a hidden-until-needed Partner counter, named "Opponent N" (renaming them is a later option); the third 5-player layout seats player 4 (index 3) alone at the right edge (`side: [3]`, bottom `[0,4]`, so turn order stays clockwise); `TEXT_SCRIM_ALPHA` raised to 0.48 to keep today's text contrast with the lighter mask.
