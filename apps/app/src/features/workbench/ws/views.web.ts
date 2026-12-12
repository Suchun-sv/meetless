import { useSyncExternalStore } from 'react';

/*
 * Desktop: the workspace pages are native views in the main process (apps/desktop work-views.ts).
 * Every <WsFrame> puts its spec here (id, address, place in the window, shown); one sync carries them
 * all. Native views draw over the DOM, so whatever must show over them (sheets and dialogs, a tab
 * being dragged, a divider being dragged) covers them: their screenshots in their place, views hidden.
 */
type Api = {
  sync(frames: unknown): Promise<void>;
  cmd(id: string, action: string, arg?: string): Promise<void>;
  cover(step: 'shoot' | 'hide' | 'show'): Promise<Record<string, string>>;
};
const api = typeof window !== 'undefined' ? (window as unknown as { meetlessViews?: Api }).meetlessViews : undefined;
export const NATIVE = !!api;

export type Rect = { x: number; y: number; width: number; height: number };
export type Spec = { id: string; url: string; rect: Rect | null; visible: boolean };
const specs = new Map<string, Spec>();
let pending = false;
const flush = () => {
  pending = false;
  void api?.sync([...specs.values()]).catch(() => undefined);
};
const schedule = () => {
  if (pending) return;
  pending = true;
  requestAnimationFrame(flush);
};
const same = (a: Spec | undefined, b: Spec) =>
  !!a && a.url === b.url && a.visible === b.visible && JSON.stringify(a.rect) === JSON.stringify(b.rect);
export function putView(s: Spec) {
  if (same(specs.get(s.id), s)) return;
  specs.set(s.id, s);
  schedule();
}
export function dropView(id: string) {
  if (specs.delete(id)) schedule();
}
export const viewCmd = (id: string, action: 'back' | 'forward' | 'reload' | 'load' | 'focus', arg?: string) => void api?.cmd(id, action, arg).catch(() => undefined);

/* Covering: by reason (busy: a drag; modal: a sheet or dialog open; switcher: ⌘L / ⌥Tab). */
const reasons = new Set<string>();
let shots: Record<string, string> = {};
/** The latest screenshot of each page (kept fresh in the background) for covering at once. */
let lastShots: Record<string, string> = {};
const subs = new Set<() => void>();
let chain: Promise<void> = Promise.resolve();
let coveredNow = false;
const notify = () => subs.forEach((f) => f());
const frame = () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
/**
 * `fast`: the pages go away at once (a native page sits above everything the renderer draws, so a
 * panel opened over it would be hidden behind it until fresh screenshots were taken); their latest
 * background screenshots stand in. Otherwise screenshots are taken first, so nothing flashes.
 */
export function setCover(reason: string, on: boolean, fast = false) {
  if (!api) return;
  if (on === reasons.has(reason)) return;
  if (on) reasons.add(reason);
  else reasons.delete(reason);
  chain = chain.then(async () => {
    const want = reasons.size > 0;
    if (want === coveredNow) return;
    coveredNow = want;
    if (want) {
      flush();
      if (fast) {
        shots = { ...lastShots };
        notify();
        await api.cover('hide').catch(() => undefined);
        return;
      }
      shots = await api.cover('shoot').catch(() => ({}));
      lastShots = { ...lastShots, ...shots };
      notify();
      await frame();
      await api.cover('hide').catch(() => undefined);
    } else {
      await api.cover('show').catch(() => undefined);
      setTimeout(() => {
        if (coveredNow) return;
        shots = {};
        notify();
      }, 150);
    }
  });
}
// Background screenshots for the fast cover: every 8 s while the window shows and nothing covers.
if (api && typeof window !== 'undefined') {
  setInterval(() => {
    // Not document.hasFocus(): with the keyboard in a page (a native view) the renderer has no focus.
    if (coveredNow || reasons.size || document.visibilityState !== 'visible') return;
    chain = chain.then(async () => {
      if (coveredNow) return;
      const s = await api.cover('shoot').catch(() => ({}));
      lastShots = { ...lastShots, ...s };
    });
  }, 8_000);
  // A first set soon after start, so the first ⌥Tab already has stand-ins.
  setTimeout(() => {
    if (coveredNow || reasons.size) return;
    chain = chain.then(async () => {
      if (coveredNow) return;
      lastShots = { ...lastShots, ...(await api.cover('shoot').catch(() => ({}))) };
    });
  }, 3_000);
}
export function useShot(id: string): string | null {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => shots[id] ?? null,
    () => null,
  );
}

// Sheets and dialogs (react-native-web's Modal marks its content aria-modal) cover the pages.
if (api && typeof document !== 'undefined') {
  let queued = false;
  const check = () => {
    queued = false;
    setCover('modal', !!document.querySelector('[aria-modal="true"]'));
  };
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(check);
  }).observe(document.body ?? document.documentElement, { childList: true, subtree: true });
}
