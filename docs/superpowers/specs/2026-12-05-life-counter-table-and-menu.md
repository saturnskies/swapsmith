---
description: Life Counter table and menu spec — status bar stays visible, screen orientation follows player count (1–2 portrait, 3+ landscape), 4 players as an upside-down 2×2, three 5-player layouts chosen in Arrange seats, a 5-item Game menu, a 60 life preset, and brighter art
status: draft
updated: 2026-12-05
---

# Life Counter: table, menu and brightness

## Why

Playing on a phone: notifications must stay visible, the table should match how people sit (2 across a phone held upright, 3+ around it held sideways), the Game menu has too many buttons (10), and card art looks dull under the dark mask.

## Goals

1. **Status bar stays visible** on the Life tab in the Android app. The gesture bar stays hidden. The table leaves room for the status bar (safe-area inset top).
2. **Orientation follows player count** (app only): 1 and 2 players → portrait; 3–6 → landscape (either side). A New game with a different count turns the screen. Browsers do nothing.
3. **4 players = landscape 2×2**: top row upside down (seats 2 and 3), bottom row upright (seats 1 and 0), like 3 players extended. Replaces the sideways `side` layout. 3 players unchanged.
4. **5 players, three layouts**, chosen in Arrange seats (a "Layout" row), saved with the game and remembered in the setup:
   - 2 top, 3 bottom (today's)
   - 3 top, 2 bottom
   - 2 top, 2 bottom, 1 on a short side (sideways)
5. **Game menu → 5 items**: Undo · Who goes first · New game (absorbs Reset; Defaults becomes a "Save as default" switch in the sheet) · Players (Edit names & colors, Profiles, Arrange seats) · Leave game. Close = tap outside or a small ✕.
6. **1 player = portrait, top half only.** The life tile fills the top half; the bottom half is a panel with the counters that already exist: Poison, and Commander damage taken from opponents, 3 by default (each with an optional Partner counter). Press and hold the Commander damage heading and a − and + appear to change the number of opponents from 1 to 7; removing the last opponent discards its damage and its undo entries. The count is saved with the game. A 1-player game means the counter is used for one person's own game at a real table, not playing alone, so the opponents are not seats in the app. Shown for a single player only. No new counter kinds (Energy, Experience, Storm, Monarch, Initiative, Day/Night, Tokens) in this round.
7. **Life presets**: 20, 30, 40, **60**, Custom.
8. **Brighter art**: full-art mask `SCRIM_ALPHA` 0.4 → ~0.2; edge glow and hub glow about half the blur and strength. The text bands stay so white text keeps 4.5:1 (`TEXT_SCRIM_TOTAL` contrast tests stay green; adjust the bands only if a test fails).

## Non-goals

No new counter kinds, no tablet mode (a later update: a larger-screen layout with more options for a whole table), no new game rules, no browser-side orientation lock, no change to profiles, art picker, death effect or backup format (the 5-player layout is one optional field in the life record, version stays 1; older apps ignore it).

## Approaches considered

- **Orientation by CSS only** (`@media orientation`) — rejected: the app must lock the screen itself, and a phone that rotates would reshuffle seats.
- **Orientation set from the page through the existing `SwapsmithNative` bridge** (chosen): `setLandscape(on)` becomes `setOrientation('portrait' | 'landscape' | 'free')`; `setImmersive` hides only the navigation bar.
- **Menu**: keep 10 buttons in two groups (rejected, still long) vs. 5 items with sheets (chosen, user's pick).

## Parts decided by the user

4-player layout A (2×2, top upside down); 1 player portrait on the top half with a bottom counters panel (existing counters only, single player only); status bar visible; menu simplified; 5-player variations in Arrange seats; 60 added; less glow, lighter mask.

## Left to the builder (my calls)

- A 1-player game has no opponent seats, so the panel's commander damage rows are "Opponent 1–7" (3 shown by default, each with a revealable Partner counter) kept as virtual seats in the same `cmdr` map (keys `${seat}:${slot}`); the builder picks the storage detail and keeps undo working. Mockup: 1 player, top-half tile over a counters panel.
- Exact glow and scrim numbers: tune in screenshots, keep text contrast.
- Layout names/labels, and where the short-side seat sits in the third 5-player layout.
- The `corner` Menu button and hub cut-out geometry adapt to each layout.

## Tests

Unit: `seating` per count and layout, sanitizer for the layout field, presets. E2E: menu items, 60 preset, layout switch in Arrange seats, 4-player DOM order. Android orientation and status bar checked by hand on a device (cannot run here).
