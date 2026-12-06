import { Capacitor, SystemBars, SystemBarType } from '@capacitor/core';
import { backTarget } from '../lib/nav';

/**
 * Inside the Android app, the system back gesture (swipe from the screen edge) or button follows
 * `backTarget`: to "Your decks" from any other screen, the Life Counter game included (it is that tab's
 * only screen), and out of the app only from there. Browsers keep their own back.
 */
export async function installNativeBack(): Promise<void> {
  if (!Capacitor.isNativePlatform()) return;
  const { App } = await import('@capacitor/app');
  await App.addListener('backButton', () => {
    const open = document.querySelector<HTMLDialogElement>('dialog[open]');
    if (open) {
      open.close();
      return;
    }
    const target = backTarget(location.hash);
    if (target) location.replace(target);
    else void App.exitApp();
  });
}

/**
 * One short buzz, where the platform offers it (`navigator.vibrate`: Android Chrome and the Android app's WebView; not iOS).
 * It does nothing under reduced motion, when `vibrate` is missing, or when the browser refuses; it never throws.
 */
export function buzz(ms = 80): void {
  try {
    if (typeof navigator.vibrate !== 'function') return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    navigator.vibrate(ms);
  } catch {
    // A blocked or broken vibrate is not worth a message.
  }
}

/**
 * Inside the Android app the Life Counter hides the gesture bar (a swipe from the edge shows it for a moment) and leaves the
 * status bar up, so notifications stay visible; every other screen gets all the bars back. Browsers do nothing. It never throws.
 */
export function setImmersive(on: boolean): void {
  if (!Capacitor.isNativePlatform()) return;
  void (on ? SystemBars.hide({ bar: SystemBarType.NavigationBar }) : SystemBars.show()).catch(() => undefined);
}

/**
 * Locks the app's screen to portrait or landscape (landscape follows the sensor, either side), or lets it turn freely. The
 * Life Counter asks for the one its player count wants and every other screen asks for `free`. Browsers do nothing. It never throws.
 */
export function setOrientation(o: 'portrait' | 'landscape' | 'free'): void {
  if (!Capacitor.isNativePlatform()) return;
  try {
    (window as { SwapsmithNative?: { setOrientation(o: string): void } }).SwapsmithNative?.setOrientation(o);
  } catch {
    // An app build without the bridge keeps its rotation.
  }
}
