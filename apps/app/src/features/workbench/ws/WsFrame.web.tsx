import { createElement, forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { useApp } from '@/state';
import { ws } from './tokens';
import { dropView, NATIVE, putView, useShot, viewCmd } from './views';

/**
 * One workspace page. Desktop: a <webview> in its own persistent partition (DOM, so Meetless draws
 * over it; Gleeok used native views and screenshots for that). Web: an iframe (no history access).
 * A frame is never re-parented (that reloads it): the workspace positions it over its pane.
 */
export const ELECTRON = typeof window !== 'undefined' && (window as unknown as { meetlessShell?: { host?: string } }).meetlessShell?.host === 'electron';

export interface FrameHandle {
  back(): void;
  forward(): void;
  reload(): void;
  load(url: string): void;
  focus(): void;
}
export interface FrameState {
  url: string;
  canBack: boolean;
  canForward: boolean;
  failed: { host: string; reason: string } | null;
  crashed: string | null;
}

type WebviewEl = HTMLElement & {
  goBack(): void;
  goForward(): void;
  reload(): void;
  loadURL(u: string): Promise<void>;
  getURL(): string;
  canGoBack(): boolean;
  canGoForward(): boolean;
  focus(): void;
};

const host = (u: string) => {
  try {
    return new URL(u).host;
  } catch {
    return u;
  }
};

type FrameProps = { url: string; title: string; paneId: string; frameId: string; visible: boolean; onState: (s: FrameState) => void; onFocus: () => void; passThrough: boolean };

export const WsFrame = forwardRef<FrameHandle, FrameProps>(function WsFrame(props, ref) {
  return NATIVE ? <NativeFrame {...props} ref={ref} /> : <DomFrame {...props} ref={ref} />;
});

/**
 * Desktop (Gleeok's way): the page is a native view in the main process, placed over this box. The box
 * reports where it is and whether it shows; while the pages are covered it shows the page's screenshot.
 */
const NativeFrame = forwardRef<FrameHandle, FrameProps>(function NativeFrame({ url, paneId, frameId, visible, onState, onFocus }, ref) {
  const box = useRef<HTMLDivElement | null>(null);
  const shot = useShot(frameId);
  const cb = useRef({ onState, onFocus });
  cb.current = { onState, onFocus };
  const { bridge } = useApp();
  useImperativeHandle(ref, () => ({
    back: () => viewCmd(frameId, 'back'),
    forward: () => viewCmd(frameId, 'forward'),
    reload: () => viewCmd(frameId, 'reload'),
    load: (u) => viewCmd(frameId, 'load', u),
    focus: () => viewCmd(frameId, 'focus'),
  }));
  const place = () => {
    const el = box.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    putView({ id: frameId, url, visible, rect: r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, width: r.width, height: r.height } : null });
  };
  useLayoutEffect(place);
  useEffect(() => {
    const ro = new ResizeObserver(place);
    if (box.current) ro.observe(box.current);
    window.addEventListener('resize', place);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', place);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [frameId, url, visible]);
  useEffect(() => () => dropView(frameId), [frameId]);
  useEffect(
    () =>
      bridge.subscribe((ev) => {
        const e = ev as unknown as { type?: string; id?: string } & Partial<FrameState>;
        if (e.id !== frameId) return;
        if (e.type === 'wsView') cb.current.onState({ url: e.url ?? url, canBack: !!e.canBack, canForward: !!e.canForward, failed: e.failed ?? null, crashed: e.crashed ?? null });
        else if (e.type === 'wsViewFocus') cb.current.onFocus();
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bridge, frameId],
  );
  return (
    <div ref={box} data-ws-pane={paneId} style={{ position: 'absolute', inset: 0, background: ws.panel }}>
      {shot ? <img src={shot} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', objectPosition: 'top left', display: 'block' }} /> : null}
    </div>
  );
});

const DomFrame = forwardRef<FrameHandle, FrameProps>(function DomFrame({ url, title, paneId, onState, onFocus, passThrough }, ref) {
  const el = useRef<HTMLElement | null>(null);
  const [src, setSrc] = useState(url);
  const cb = useRef({ onState, onFocus });
  cb.current = { onState, onFocus };
  useEffect(() => setSrc(url), [url]);

  useImperativeHandle(ref, () => ({
    back: () => (ELECTRON ? (el.current as WebviewEl | null)?.goBack() : undefined),
    forward: () => (ELECTRON ? (el.current as WebviewEl | null)?.goForward() : undefined),
    reload: () => {
      if (ELECTRON) (el.current as WebviewEl | null)?.reload();
      else if (el.current) (el.current as HTMLIFrameElement).src = (el.current as HTMLIFrameElement).src;
    },
    load: (u) => {
      if (ELECTRON) void (el.current as WebviewEl | null)?.loadURL(u).catch(() => undefined);
      else setSrc(u);
    },
    focus: () => el.current?.focus(),
  }));

  // Desktop: when the page takes the focus, its <webview> becomes the document's focused element (see
  // wsGuestFocus in the main process), so re-activating the window gives the focus back to the page.
  const { bridge } = useApp();
  useEffect(() => {
    if (!ELECTRON) return;
    return bridge.subscribe((ev) => {
      const e = ev as unknown as { type?: string; id?: number };
      const w = el.current as (WebviewEl & { getWebContentsId(): number }) | null;
      if (e.type !== 'wsGuestFocus' || !w) return;
      let id = -1;
      try {
        id = w.getWebContentsId();
      } catch {
        return;
      }
      if (id === e.id && document.activeElement !== w) w.focus();
    });
  }, [bridge]);

  useEffect(() => {
    const node = el.current;
    if (!node) return;
    if (!ELECTRON) {
      cb.current.onState({ url: src, canBack: false, canForward: false, failed: null, crashed: null });
      return;
    }
    const w = node as WebviewEl;
    const report = (extra: Partial<FrameState> = {}) => {
      let u = src;
      let b = false;
      let f = false;
      try {
        u = w.getURL() || src;
        b = w.canGoBack();
        f = w.canGoForward();
      } catch {
        /* not attached yet */
      }
      cb.current.onState({ url: u, canBack: b, canForward: f, failed: null, crashed: null, ...extra });
    };
    const nav = () => report();
    const fail = (e: Event) => {
      const d = e as Event & { errorCode: number; errorDescription: string; validatedURL: string; isMainFrame: boolean };
      if (!d.isMainFrame || d.errorCode === -3) return;
      report({ failed: { host: host(d.validatedURL || src), reason: d.errorDescription } });
    };
    const gone = (e: Event) => {
      const d = e as Event & { details?: { reason?: string } };
      if (d.details?.reason === 'clean-exit') return;
      report({ crashed: d.details?.reason ?? 'crashed' });
    };
    const focus = () => cb.current.onFocus();
    w.addEventListener('did-navigate', nav);
    w.addEventListener('did-navigate-in-page', nav);
    w.addEventListener('did-stop-loading', nav);
    w.addEventListener('did-fail-load', fail);
    w.addEventListener('render-process-gone', gone);
    w.addEventListener('focus', focus);
    return () => {
      w.removeEventListener('did-navigate', nav);
      w.removeEventListener('did-navigate-in-page', nav);
      w.removeEventListener('did-stop-loading', nav);
      w.removeEventListener('did-fail-load', fail);
      w.removeEventListener('render-process-gone', gone);
      w.removeEventListener('focus', focus);
    };
  }, [src]);

  const style = { border: 0, width: '100%', height: '100%', display: 'flex', flex: 1, background: ws.panel, pointerEvents: passThrough ? 'none' : 'auto' };
  if (ELECTRON) return createElement('webview', { ref: el, src, partition: 'persist:meetless-work', allowpopups: 'true', style, 'data-ws-pane': paneId });
  return createElement('iframe', { ref: el, src, title, style, allow: 'clipboard-read; clipboard-write; fullscreen', referrerPolicy: 'no-referrer', 'data-ws-pane': paneId });
});
