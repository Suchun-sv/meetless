import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, normalize } from 'node:path';

/**
 * 「在工作区打开」 for PDFs: pdf.js in a page of its own (a workspace tab), not the browser's PDF
 * plugin, which the desktop's pages do not have (the file downloaded instead). /pdfjs/* serves the
 * library from pdfjs-dist; the page loads the file from its signed /v1/open/ link.
 */
const require = createRequire(import.meta.url);
const ROOT = dirname(require.resolve('pdfjs-dist/package.json'));
const ALLOWED = /^(build\/pdf(\.worker)?\.min\.mjs|web\/pdf_viewer\.(mjs|css)|web\/images\/[\w.-]+\.(svg|png|gif)|cmaps\/[\w.-]+\.bcmap|standard_fonts\/[\w.-]+\.(pfb|ttf))$/;
const TYPES: Record<string, string> = { mjs: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', gif: 'image/gif', bcmap: 'application/octet-stream', pfb: 'application/octet-stream', ttf: 'font/ttf' };

export function pdfjsAsset(sub: string): { body: Buffer; type: string } | null {
  if (!ALLOWED.test(sub)) return null;
  const f = normalize(join(ROOT, sub));
  if (!f.startsWith(ROOT) || !existsSync(f)) return null;
  return { body: readFileSync(f), type: TYPES[sub.split('.').pop()!] ?? 'application/octet-stream' };
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function pdfViewerPage(fileUrl: string, name: string): { html: string; csp: string } {
  const nonce = randomBytes(16).toString('base64');
  const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(name)}</title><link rel="stylesheet" href="/v1/pdfjs/web/pdf_viewer.css">
<style nonce="${nonce}">
:root{color-scheme:light dark;--bg:#f3f3f2;--bar:#fff;--ink:#0d0d0d;--ink2:#5d5d5d;--line:rgba(0,0,0,.1);--btn:#f2f2f1}
@media (prefers-color-scheme:dark){:root{--bg:#181818;--bar:#212121;--ink:#ececec;--ink2:#a3a3a3;--line:rgba(255,255,255,.12);--btn:#2f2f2f}}
html,body{margin:0;height:100%;background:var(--bg);font:13px/1.4 -apple-system,BlinkMacSystemFont,"PingFang SC","Segoe UI",sans-serif;color:var(--ink)}
#bar{position:fixed;inset:0 0 auto 0;height:40px;display:flex;align-items:center;gap:6px;padding:0 10px;background:var(--bar);border-bottom:1px solid var(--line);z-index:10;white-space:nowrap}
#bar button,#bar a{height:26px;min-width:26px;padding:0 8px;border:0;border-radius:6px;background:var(--btn);color:var(--ink);font:inherit;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
#bar .t{color:var(--ink2);font-variant-numeric:tabular-nums}
#q{height:26px;width:160px;border:1px solid var(--line);border-radius:6px;padding:0 8px;background:transparent;color:var(--ink);font:inherit;outline:none}
#sp{flex:1}
#c{position:absolute;inset:40px 0 0 0;overflow:auto}
.pdfViewer .page{box-shadow:0 1px 4px rgba(0,0,0,.12);border:0;margin:12px auto}
#err{padding:40px;text-align:center;color:var(--ink2)}
</style></head><body>
<div id="bar"><button id="out" title="缩小">−</button><span class="t" id="zoom">100%</span><button id="in" title="放大">+</button><button id="fit">适合宽度</button>
<span class="t" id="pg"></span><span id="sp"></span><input id="q" placeholder="搜索" autocomplete="off"><a id="dl" href="${esc(fileUrl)}" download="${esc(name)}">下载</a></div>
<div id="c"><div id="viewer" class="pdfViewer"></div></div>
<script type="module" nonce="${nonce}">
import * as pdfjsLib from '/v1/pdfjs/build/pdf.min.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc = '/v1/pdfjs/build/pdf.worker.min.mjs';
globalThis.pdfjsLib = pdfjsLib;
const { EventBus, PDFLinkService, PDFFindController, PDFViewer } = await import('/v1/pdfjs/web/pdf_viewer.mjs');
const container = document.getElementById('c');
const eventBus = new EventBus();
const linkService = new PDFLinkService({ eventBus });
const findController = new PDFFindController({ eventBus, linkService });
const viewer = new PDFViewer({ container, eventBus, linkService, findController });
linkService.setViewer(viewer);
const $ = (id) => document.getElementById(id);
eventBus.on('pagesinit', () => (viewer.currentScaleValue = 'page-width'));
eventBus.on('scalechanging', (e) => ($('zoom').textContent = Math.round(e.scale * 100) + '%'));
eventBus.on('pagechanging', (e) => ($('pg').textContent = e.pageNumber + ' / ' + viewer.pagesCount));
$('in').onclick = () => viewer.increaseScale();
$('out').onclick = () => viewer.decreaseScale();
$('fit').onclick = () => (viewer.currentScaleValue = 'page-width');
const find = (again) => eventBus.dispatch('find', { source: null, type: again ? 'again' : '', query: $('q').value, caseSensitive: false, entireWord: false, highlightAll: true, findPrevious: false, matchDiacritics: false });
$('q').addEventListener('input', () => find(false));
$('q').addEventListener('keydown', (e) => e.key === 'Enter' && find(true));
try {
  const doc = await pdfjsLib.getDocument({ url: ${JSON.stringify(fileUrl)}, cMapUrl: '/v1/pdfjs/cmaps/', cMapPacked: true, standardFontDataUrl: '/v1/pdfjs/standard_fonts/' }).promise;
  viewer.setDocument(doc);
  linkService.setDocument(doc, null);
  $('pg').textContent = '1 / ' + doc.numPages;
} catch (e) {
  container.innerHTML = '<div id="err">打不开这份 PDF：' + String(e && e.message || e).replace(/[<>&]/g, '') + '</div>';
}
</script></body></html>`;
  const csp = `default-src 'none'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'nonce-${nonce}' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors *`;
  return { html, csp };
}
