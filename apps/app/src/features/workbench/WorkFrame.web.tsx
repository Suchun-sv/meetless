import { createElement } from 'react';

/**
 * One workbench page. Desktop (Electron): a <webview> in its own persistent partition, so a page's
 * logins stay apart from Meetless and are kept, and Meetless's sheets still draw over it (it is DOM).
 * Web: an iframe (Paseo and code-server allow framing; *.<tailnet>.ts.net is one site, so their
 * logins hold).
 */
const ELECTRON = typeof window !== 'undefined' && (window as unknown as { meetlessShell?: { host?: string } }).meetlessShell?.host === 'electron';

export function WorkFrame({ url, title }: { url: string; title: string }) {
  const style = { border: 0, width: '100%', height: '100%', display: 'flex', flex: 1, background: 'transparent' };
  if (ELECTRON) return createElement('webview', { src: url, partition: 'persist:meetless-work', allowpopups: 'true', style });
  return createElement('iframe', { src: url, title, style, allow: 'clipboard-read; clipboard-write; fullscreen', referrerPolicy: 'no-referrer' });
}
