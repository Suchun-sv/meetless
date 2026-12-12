import { tabHold } from './tab-hold';
import { app, BrowserWindow, ipcMain, session, shell, WebContentsView, type Input, type WebContents } from 'electron';
import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { PUSH_CHANNEL } from '../shared/ipc';

/*
 * 工作台 pages on the desktop as native views (Gleeok's views.ts): one WebContentsView per tab, owned
 * here, placed where the renderer's placeholder is. Native views keep their own focus and IME (the
 * <webview> tag lost IME composition to other pages in the same window). They draw over the DOM, so
 * the renderer asks to `cover` them (screenshots shown in their place, views hidden) while its
 * overlays, tab drags and resizes are up.
 */

export const WORK_PARTITION = 'persist:meetless-work';
type Rect = { x: number; y: number; width: number; height: number };
export interface FrameSpec {
  id: string;
  url: string;
  rect: Rect | null;
  visible: boolean;
}
interface Entry {
  view: WebContentsView;
  url: string;
  rect: Rect | null;
  visible: boolean;
}

const hostOf = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

/**
 * A page's service worker can keep serving an old app after its server was upgraded (Paseo 0.16 →
 * 0.21 left its pages spinning on a stale client). Service workers and their caches are cleared once
 * per CLEAN_ID (logins and local storage stay), and the reload button always clears them first.
 */
const CLEAN_ID = '2026-12-11-sw';
async function clearWorkCaches(origin?: string) {
  const ses = session.fromPartition(WORK_PARTITION);
  await ses.clearStorageData({ ...(origin ? { origin } : {}), storages: ['serviceworkers', 'cachestorage'] }).catch(() => undefined);
  await ses.clearCache().catch(() => undefined);
}
async function freshReload(wc: WebContents) {
  let origin: string | undefined;
  try {
    origin = new URL(wc.getURL()).origin;
  } catch {
    origin = undefined;
  }
  await clearWorkCaches(origin);
  if (!wc.isDestroyed()) wc.reloadIgnoringCache();
}
async function cleanOnce(log: (m: string, extra?: unknown) => void) {
  const mark = join(app.getPath('userData'), `work-clean-${CLEAN_ID}`);
  if (existsSync(mark)) return;
  await clearWorkCaches();
  try {
    writeFileSync(mark, new Date().toISOString());
  } catch {
    /* next start tries again */
  }
  log('work caches cleared', { id: CLEAN_ID });
}

export function installWorkViews(opts: {
  allowed: (wc: WebContents) => boolean;
  isWebUrl: (u: string) => boolean;
  shortcut: (input: Input) => string | null;
  log: (m: string, extra?: unknown) => void;
}): void {
  // Before any page loads: drop service workers left by old versions of the pages' apps.
  const cleaned = cleanOnce(opts.log);
  const byWin = new Map<number, Map<string, Entry>>();
  const covered = new Set<number>();

  const send = (owner: WebContents, msg: unknown) => {
    if (!owner.isDestroyed()) owner.send(PUSH_CHANNEL, msg);
  };
  const report = (owner: WebContents, id: string, wc: WebContents, extra: Record<string, unknown> = {}) => {
    if (wc.isDestroyed()) return;
    send(owner, { type: 'wsView', id, url: wc.getURL(), canBack: wc.navigationHistory.canGoBack(), canForward: wc.navigationHistory.canGoForward(), failed: null, crashed: null, ...extra });
  };

  const create = (win: BrowserWindow, owner: WebContents, id: string, url: string): Entry => {
    const view = new WebContentsView({ webPreferences: { partition: WORK_PARTITION, plugins: true, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true } });
    view.setBorderRadius(12);
    const wc = view.webContents;
    // Links that open a window go to the system browser; a page navigates only to http(s).
    wc.setWindowOpenHandler(({ url: u }) => {
      if (opts.isWebUrl(u)) void shell.openExternal(u);
      return { action: 'deny' };
    });
    wc.on('will-navigate', (e, u) => {
      if (!opts.isWebUrl(u)) e.preventDefault();
    });
    // App-level shortcuts work with the focus in a page (never touching an IME composition).
    wc.on('before-input-event', (e, input) => {
      if (tabHold(wc, e, input, () => (owner.focus(), send(owner, { type: 'wsShortcut', name: 'switcher' })))) return;
      if (input.type !== 'keyDown' || input.isComposing || input.key === 'Process') return;
      const name = opts.shortcut(input);
      if (!name) return;
      e.preventDefault();
      // ⌘L opens the switcher in the renderer: its search field needs the keyboard.
      if (name === 'switcher' || name.startsWith('cycle')) owner.focus();
      send(owner, { type: 'wsShortcut', name });
    });
    const nav = () => report(owner, id, wc);
    wc.on('did-navigate', nav);
    wc.on('did-navigate-in-page', nav);
    wc.on('did-stop-loading', nav);
    wc.on('did-fail-load', (_e, code, desc, vurl, isMain) => {
      if (!isMain || code === -3) return;
      report(owner, id, wc, { failed: { host: hostOf(vurl || url), reason: desc } });
    });
    wc.on('render-process-gone', (_e, d) => {
      if (d.reason !== 'clean-exit') report(owner, id, wc, { crashed: d.reason });
    });
    wc.on('focus', () => send(owner, { type: 'wsViewFocus', id }));
    view.setVisible(false);
    win.contentView.addChildView(view);
    opts.log('work view', { id: id.slice(0, 40), host: hostOf(url) });
    void cleaned.then(() => (wc.isDestroyed() ? undefined : wc.loadURL(url))).catch(() => undefined);
    return { view, url, rect: null, visible: false };
  };

  const entriesFor = (sender: WebContents): { win: BrowserWindow; map: Map<string, Entry> } | null => {
    if (!opts.allowed(sender)) throw new Error('unknown sender');
    const win = BrowserWindow.fromWebContents(sender);
    if (!win) return null;
    let map = byWin.get(win.id);
    if (!map) {
      const m = new Map<string, Entry>();
      map = m;
      byWin.set(win.id, m);
      const id = win.id;
      // The renderer reloaded (a hot update, a theme change): the pages are hidden, not closed; the new
      // renderer's first sync takes back the ones it still shows (same ids) and closes the rest.
      sender.on('did-navigate', () => {
        for (const en of m.values()) en.view.setVisible(false);
        covered.delete(id);
      });
      win.on('closed', () => {
        for (const en of m.values()) if (!en.view.webContents.isDestroyed()) en.view.webContents.close();
        byWin.delete(id);
        covered.delete(id);
      });
    }
    return { win, map };
  };

  // The renderer sends every frame it shows, each time something changes.
  ipcMain.handle('meetless:ws:sync', (e, frames: unknown) => {
    const at = entriesFor(e.sender);
    if (!at || !Array.isArray(frames)) return;
    const { win, map } = at;
    const seen = new Set<string>();
    for (const raw of frames.slice(0, 40) as FrameSpec[]) {
      if (typeof raw?.id !== 'string' || typeof raw.url !== 'string' || !opts.isWebUrl(raw.url)) continue;
      seen.add(raw.id);
      let en = map.get(raw.id);
      if (!en) {
        en = create(win, e.sender, raw.id, raw.url);
        map.set(raw.id, en);
      } else if (en.url !== raw.url) {
        en.url = raw.url;
        void en.view.webContents.loadURL(raw.url).catch(() => undefined);
      }
      const r = raw.rect;
      if (r && [r.x, r.y, r.width, r.height].every((n) => typeof n === 'number' && Number.isFinite(n))) {
        const b = { x: Math.round(r.x), y: Math.round(r.y), width: Math.max(0, Math.round(r.width)), height: Math.max(0, Math.round(r.height)) };
        if (!en.rect || en.rect.x !== b.x || en.rect.y !== b.y || en.rect.width !== b.width || en.rect.height !== b.height) en.view.setBounds(b);
        en.rect = b;
      }
      en.visible = !!raw.visible && !!en.rect && en.rect.width > 0;
      en.view.setVisible(en.visible && !covered.has(win.id));
    }
    for (const [id, en] of map) {
      if (seen.has(id)) continue;
      win.contentView.removeChildView(en.view);
      if (!en.view.webContents.isDestroyed()) en.view.webContents.close();
      map.delete(id);
    }
  });

  ipcMain.handle('meetless:ws:cmd', (e, id: unknown, action: unknown, arg: unknown) => {
    const at = entriesFor(e.sender);
    const en = at && typeof id === 'string' ? at.map.get(id) : undefined;
    if (!en || en.view.webContents.isDestroyed()) return;
    const wc = en.view.webContents;
    if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else if (action === 'reload') void freshReload(wc);
    else if (action === 'load' && typeof arg === 'string' && opts.isWebUrl(arg)) void wc.loadURL(arg).catch(() => undefined);
    else if (action === 'focus') wc.focus();
  });

  // Covering, in two steps so nothing flashes: 'shoot' answers the visible pages as screenshots (600 ms
  // at most each), the renderer shows them, then 'hide' takes the views away; 'show' brings them back.
  ipcMain.handle('meetless:ws:cover', async (e, step: unknown) => {
    const at = entriesFor(e.sender);
    if (!at) return {};
    const { win, map } = at;
    if (step === 'show') {
      covered.delete(win.id);
      for (const en of map.values()) en.view.setVisible(en.visible);
      return {};
    }
    if (step === 'hide') {
      covered.add(win.id);
      for (const en of map.values()) en.view.setVisible(false);
      return {};
    }
    const shots: Record<string, string> = {};
    await Promise.all(
      [...map.entries()]
        .filter(([, en]) => en.visible)
        .map(async ([id, en]) => {
          try {
            const img = await Promise.race([en.view.webContents.capturePage(), new Promise<null>((r) => setTimeout(() => r(null), 600))]);
            if (img && !img.isEmpty()) {
              // Half size: a stand-in under a dimmed panel, encoded fast enough to take in the background.
              const { width } = img.getSize();
              const small = width > 800 ? img.resize({ width: Math.round(width / 2), quality: 'good' }) : img;
              shots[id] = `data:image/jpeg;base64,${small.toJPEG(75).toString('base64')}`;
            }
          } catch {
            /* no shot: the placeholder stays plain */
          }
        }),
    );
    return shots;
  });
}
