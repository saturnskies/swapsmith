import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const platform = { native: false };
const bars = { hide: vi.fn(async (_o?: unknown) => undefined), show: vi.fn(async (_o?: unknown) => undefined) };

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => platform.native },
  SystemBars: bars,
  SystemBarType: { StatusBar: 'StatusBar', NavigationBar: 'NavigationBar' },
}));

const { setImmersive, setOrientation } = await import('../../src/ui/native');

type Bridge = { setOrientation(o: string): void };
const win = globalThis as unknown as { SwapsmithNative?: Bridge };

beforeEach(() => {
  (globalThis as { window?: unknown }).window = globalThis; // the unit tests run in node: the page's window is the global here
  platform.native = false;
  bars.hide.mockClear();
  bars.show.mockClear();
  delete win.SwapsmithNative;
});
afterEach(() => {
  delete win.SwapsmithNative;
});

describe('setOrientation', () => {
  it('asks the app for each orientation', () => {
    platform.native = true;
    const bridge = { setOrientation: vi.fn() };
    win.SwapsmithNative = bridge;
    setOrientation('portrait');
    setOrientation('landscape');
    setOrientation('free');
    expect(bridge.setOrientation.mock.calls).toEqual([['portrait'], ['landscape'], ['free']]);
  });

  it('does nothing in a browser', () => {
    const bridge = { setOrientation: vi.fn() };
    win.SwapsmithNative = bridge;
    setOrientation('portrait');
    expect(bridge.setOrientation).not.toHaveBeenCalled();
  });

  it('does not throw without the bridge or when it throws', () => {
    platform.native = true;
    expect(() => setOrientation('landscape')).not.toThrow();
    win.SwapsmithNative = { setOrientation: () => { throw new Error('no'); } };
    expect(() => setOrientation('landscape')).not.toThrow();
  });
});

describe('setImmersive', () => {
  it('hides only the navigation bar, never the status bar', () => {
    platform.native = true;
    setImmersive(true);
    expect(bars.hide).toHaveBeenCalledWith({ bar: 'NavigationBar' });
    expect(bars.hide).not.toHaveBeenCalledWith(undefined);
    expect(bars.hide).not.toHaveBeenCalledWith({ bar: 'StatusBar' });
  });

  it('shows the bars again when switched off', () => {
    platform.native = true;
    setImmersive(false);
    expect(bars.show).toHaveBeenCalledTimes(1);
  });

  it('does nothing in a browser', () => {
    setImmersive(true);
    expect(bars.hide).not.toHaveBeenCalled();
  });
});
