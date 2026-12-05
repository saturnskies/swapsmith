import { expect, test, type Page } from '@playwright/test';
import { life, menu, start, tile } from './life-helpers';

test.beforeEach(async ({ page }) => {
  await page.route('https://api.scryfall.com/**', (route) => route.abort());
});

const panel = (page: Page) => page.locator('.solo-panel');
const opponents = (page: Page) => panel(page).getByRole('group', { name: /^Opponent \d$/ });
const add = (page: Page, label: string) => panel(page).getByRole('button', { name: `${label}: add 1`, exact: true });
const value = (page: Page, label: string) => panel(page).getByRole('group', { name: label, exact: true }).locator('.counter-value');
const heading = (page: Page) => panel(page).getByRole('button', { name: /^Commander damage/ });
const steppers = (page: Page) => panel(page).getByRole('group', { name: 'Number of opponents' });
const more = (page: Page) => steppers(page).getByRole('button', { name: 'More opponents' });
const fewer = (page: Page) => steppers(page).getByRole('button', { name: 'Fewer opponents' });
const stored = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('swapsmith:life') ?? 'null'));

/** Press and hold the heading with the mouse for longer than the 500 ms hold. */
const hold = async (page: Page) => {
  const box = (await heading(page).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
};

test('one player: the life tile takes the top half and the counters panel the bottom half', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await start(page, { players: 1 });
  const t = (await tile(page, 0).boundingBox())!;
  const p = (await panel(page).boundingBox())!;
  expect(t.y + t.height).toBeLessThanOrEqual(844 / 2 + 8);
  expect(p.y).toBeGreaterThanOrEqual(t.y + t.height - 1);
  expect(p.y + p.height).toBeLessThanOrEqual(844 + 1);
  await expect(page.locator('.tile-counters')).toHaveCount(0);
});

test('with the status bar showing, the corner Menu button sits below it', async ({ page }) => {
  await start(page, { players: 1 });
  await page.evaluate(() => document.documentElement.style.setProperty('--safe-area-inset-top', '30px'));
  const m = (await page.getByRole('button', { name: 'Game menu' }).boundingBox())!;
  expect(m.y).toBeGreaterThanOrEqual(30);
});

test('on a touch screen the Close menu and opponent − and + buttons are at least 44px wide', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'touch target sizes apply on the phone project');
  await start(page, { players: 1 });
  await hold(page);
  for (const b of [fewer(page), more(page), page.getByRole('button', { name: 'Game menu' })]) expect((await b.boundingBox())!.width).toBeGreaterThanOrEqual(44);
  await page.getByRole('button', { name: 'Game menu' }).click();
  expect((await page.getByRole('button', { name: 'Close menu' }).boundingBox())!.width).toBeGreaterThanOrEqual(44);
});

test('only a one-player game has the panel', async ({ page }) => {
  await start(page, { players: 2 });
  await expect(panel(page)).toHaveCount(0);
  await expect(page.locator('.tile-counters')).toHaveCount(2);
});

test('it shows Poison and three opponents by default', async ({ page }) => {
  await start(page, { players: 1 });
  await expect(panel(page).getByRole('group', { name: 'Poison', exact: true })).toBeVisible();
  await expect(opponents(page)).toHaveCount(3);
  await expect(steppers(page)).toBeHidden();
});

test('poison and commander damage change, are saved, and the menu Undo takes them back', async ({ page }) => {
  await start(page, { players: 1 });
  await add(page, 'Poison').click();
  await add(page, 'Opponent 2').click();
  await expect(value(page, 'Poison')).toHaveText('1');
  await expect(value(page, 'Opponent 2')).toHaveText('1');
  expect((await stored(page)).game.players[0].cmdr).toEqual({ '2:0': 1 });
  await page.reload();
  await expect(value(page, 'Opponent 2')).toHaveText('1');
  await (await menu(page)).getByRole('button', { name: 'Undo' }).click();
  await expect(value(page, 'Opponent 2')).toHaveText('0');
  await expect(value(page, 'Poison')).toHaveText('1');
});

test('ten poison or 21 from one opponent shows the death state, and life is untouched', async ({ page }) => {
  await start(page, { players: 1 });
  for (let i = 0; i < 21; i++) await add(page, 'Opponent 1').click();
  await expect(tile(page, 0)).toHaveAttribute('data-dead', 'true');
  await expect(life(page, 0)).toHaveText('40');
});

test('press and hold on Commander damage shows − and +, which change the opponents from 1 to 7', async ({ page }) => {
  await start(page, { players: 1 });
  await hold(page);
  await expect(steppers(page)).toBeVisible();
  await more(page).click();
  await expect(opponents(page)).toHaveCount(4);
  for (let i = 0; i < 3; i++) await more(page).click();
  await expect(opponents(page)).toHaveCount(7);
  await expect(more(page)).toBeDisabled();
  for (let i = 0; i < 6; i++) await fewer(page).click();
  await expect(opponents(page)).toHaveCount(1);
  await expect(fewer(page)).toBeDisabled();
});

test('a plain tap on the heading does not show the steppers', async ({ page }) => {
  await start(page, { players: 1 });
  await heading(page).click();
  await expect(steppers(page)).toBeHidden();
});

test('the keyboard can open them too: Enter on the heading', async ({ page }) => {
  await start(page, { players: 1 });
  await heading(page).focus();
  await page.keyboard.press('Enter');
  await expect(steppers(page)).toBeVisible();
  await steppers(page).getByRole('button', { name: 'Done' }).click();
  await expect(steppers(page)).toBeHidden();
});

test('the count is saved, and fewer opponents drop their damage for good', async ({ page }) => {
  await start(page, { players: 1 });
  await add(page, 'Opponent 3').click();
  await add(page, 'Opponent 3').click();
  await hold(page);
  await more(page).click();
  await more(page).click();
  await add(page, 'Opponent 5').click();
  await page.reload();
  await expect(opponents(page)).toHaveCount(5);
  await expect(value(page, 'Opponent 5')).toHaveText('1');
  await hold(page);
  for (let i = 0; i < 4; i++) await fewer(page).click();
  await expect(opponents(page)).toHaveCount(1);
  for (let i = 0; i < 2; i++) await more(page).click();
  await expect(value(page, 'Opponent 3')).toHaveText('0');
  expect((await stored(page)).game.players[0].cmdr).toEqual({});
  // Their undo entries went with them: there is nothing left to take back.
  await expect((await menu(page)).getByRole('button', { name: 'Undo' })).toBeDisabled();
});

test('the steppers hide by themselves after a few seconds without use', async ({ page }) => {
  await start(page, { players: 1 });
  await hold(page);
  await expect(steppers(page)).toBeVisible();
  await expect(steppers(page)).toBeHidden({ timeout: 8000 });
});

test('seven opponents fit in the panel, which scrolls if it must, without covering the life tile', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await start(page, { players: 1 });
  await hold(page);
  for (let i = 0; i < 4; i++) await more(page).click();
  await expect(opponents(page)).toHaveCount(7);
  const t = (await tile(page, 0).boundingBox())!;
  const p = (await panel(page).boundingBox())!;
  expect(p.y).toBeGreaterThanOrEqual(t.y + t.height - 1);
  expect(p.y + p.height).toBeLessThanOrEqual(640 + 1);
  await add(page, 'Opponent 7').scrollIntoViewIfNeeded();
  await expect(add(page, 'Opponent 7')).toBeInViewport();
});
