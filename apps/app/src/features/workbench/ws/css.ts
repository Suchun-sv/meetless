import { ws } from './tokens';

/** Gleeok's pane / tab / toolbar CSS (styles.css after Redesign v2, light theme), prefixed ws-. */
const E = 'cubic-bezier(0.2, 0, 0, 1)';
export const WS_CSS = `
.ws-root{position:absolute;inset:0;background:${ws.bg};font:13px/1.4 ${ws.font};color:${ws.text};overflow:hidden}
.ws-root button{background:none;border:0;cursor:pointer;padding:0;font:inherit;color:inherit}
.ws-root button:disabled{opacity:.4;cursor:default}
.ws-root button:focus-visible,.ws-root input:focus-visible{outline:2px solid ${ws.focus};outline-offset:1px}
.ws-panes{position:absolute;inset:0;display:flex;padding:8px 8px 8px 0}
.ws-pane{flex:1 1 0;min-width:0;display:flex;flex-direction:column;background:${ws.panel};border-radius:12px;box-shadow:${ws.shadowPane};overflow:hidden;transition:box-shadow 160ms ${E},flex-grow 240ms ${E}}
.ws-panes.resizing>.ws-pane{transition:box-shadow 160ms ${E}}
.ws-pane.focused{box-shadow:${ws.shadowPaneOn}}
.ws-tabs{flex:none;display:flex;align-items:center;gap:2px;height:40px;padding:0 6px 0 12px;user-select:none;overflow-x:auto;scrollbar-width:none}
.ws-tabs::-webkit-scrollbar{display:none}
.ws-pane.drop-target .ws-tabs{background:${ws.panel2}}
.ws-name{flex:none;padding:0;margin-right:6px;font-size:12px;font-weight:500;color:${ws.ink3};white-space:nowrap;transition:color 160ms ${E}}
.ws-pane.focused .ws-name{color:${ws.text};font-weight:600}
.ws-tab{display:flex;align-items:center;gap:6px;flex:0 1 200px;min-width:48px;max-width:200px;height:28px;padding:0 6px 0 8px;border-radius:999px;color:${ws.ink2};font-size:13px;cursor:default;transition:background 120ms ${E},color 120ms ${E}}
.ws-tab:hover{background:${ws.hover};color:${ws.text}}
.ws-tab.active{background:${ws.panel2};color:${ws.text}}
.ws-tab .fav{width:16px;height:16px;flex:none;border-radius:4px;object-fit:contain}
.ws-tab .fav.none{background:transparent}
.ws-tab .title{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ws-tab .auto{flex:none;font-size:11px;line-height:14px;color:${ws.ink3}}
.ws-tab .need{flex:none;font-size:11px;line-height:16px;padding:0 5px;border-radius:4px;background:${ws.press};color:${ws.text};font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.ws-tab .close{display:grid;place-items:center;flex:none;width:16px;height:16px;border-radius:4px;color:${ws.ink3};opacity:0;transition:opacity 120ms ${E},background 120ms ${E}}
.ws-tab:hover .close,.ws-tab.active .close{opacity:1}
.ws-tab .close:hover{background:${ws.press};color:${ws.text}}
.ws-add{display:inline-grid;place-items:center;flex:none;min-width:28px;height:28px;padding:0 6px;border-radius:8px;color:${ws.ink3};transition:background 120ms ${E},color 120ms ${E}}
.ws-add:hover{background:${ws.hover};color:${ws.text}}
.ws-trailing{position:sticky;right:0;display:flex;align-items:center;gap:1px;margin-left:auto;padding:0 6px 0 8px;background:${ws.panel}}
.ws-icon{display:grid;place-items:center;flex:none;width:24px;height:24px;border-radius:8px;color:${ws.ink2};transition:background 120ms ${E},color 120ms ${E}}
.ws-icon:hover{background:${ws.hover};color:${ws.text}}
.ws-icon.on{color:${ws.accent}}
.ws-sep{width:1px;height:14px;margin:0 3px;background:${ws.line};flex:none}
.ws-tools{display:flex;align-items:center;gap:1px}
.ws-tools button{display:grid;place-items:center;width:28px;height:28px;border-radius:8px;color:${ws.ink2}}
.ws-tools button:hover,.ws-tools button.on{background:${ws.hover};color:${ws.text}}
.ws-bartoggle{color:${ws.ink3}}
.ws-root.satellite .ws-panes{padding:0;background:${ws.panel}}
.ws-root.satellite .ws-pane,.ws-root.satellite .ws-pane.focused{border-radius:0;box-shadow:none}
.ws-root.satellite .ws-content{margin:0;border-radius:0}
.ws-root.satellite .ws-frame{border-radius:0}
.ws-bar{flex:none;display:flex;align-items:center;gap:2px;height:40px;padding:0 8px 0 6px;background:${ws.panel};border-bottom:1px solid ${ws.line}}
.ws-bar button{display:grid;place-items:center;flex:none;width:28px;height:28px;border-radius:8px;color:${ws.ink2}}
.ws-bar button:hover:not(:disabled){background:${ws.hover};color:${ws.text}}
.ws-bar button:disabled{opacity:.3}
.ws-bar button.on{color:${ws.accent}}
.ws-bar input{flex:1;min-width:0;height:28px;margin-left:4px;padding:0 12px;border:1px solid transparent;border-radius:999px;background:${ws.panel2};font:12px ${ws.font};color:${ws.text};outline:none}
.ws-bar input:focus{border-color:${ws.focus};background:${ws.panel}}
.ws-content{flex:1;min-height:0;position:relative;margin:0;border-radius:0 0 12px 12px;overflow:hidden;background:${ws.panel}}
.ws-divider{position:relative;flex:none;width:8px;z-index:1;cursor:col-resize}
.ws-divider::after{content:'';position:absolute;inset:40% 3px;border-radius:2px;background:transparent;transition:background 120ms ${E}}
.ws-divider:hover::after,.ws-divider.active::after{background:${ws.ink3}}
.ws-peek{flex:none;position:relative;height:12px;cursor:pointer}
.ws-peek::before{content:'';position:absolute;top:5px;left:50%;width:32px;height:3px;margin-left:-16px;border-radius:2px;background:${ws.line}}
.ws-pane.focused .ws-peek::before{background:${ws.ink3}}
.ws-frame{position:absolute;border-radius:0 0 12px 12px;overflow:hidden;background:${ws.panel}}
.ws-frame.off{opacity:0;pointer-events:none;z-index:0}
.ws-frame.on{z-index:2}
.ws-drop{position:absolute;z-index:3;display:grid;place-items:center;border:2px dashed transparent;border-radius:0 0 12px 12px;background:rgba(22,23,27,.25);transition:background .1s}
.ws-drop span{padding:6px 14px;border-radius:14px;background:${ws.panel};color:${ws.muted};opacity:0}
.ws-drop.target{border-color:${ws.accent};background:rgba(106,167,255,.22)}
.ws-drop.target span{opacity:1;color:${ws.text}}
.ws-ghost{position:fixed;left:0;top:0;z-index:1000;max-width:220px;padding:5px 10px;border-radius:6px;background:${ws.panel2};border:1px solid ${ws.accent};color:${ws.text};font:12px ${ws.font};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;box-shadow:0 4px 14px rgba(0,0,0,.3)}
body.ws-dragging,body.ws-dragging *{cursor:grabbing!important;user-select:none}
body.ws-resizing,body.ws-resizing *{cursor:col-resize!important;user-select:none}
.ws-asleep{position:absolute;inset:0;z-index:4;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;padding:24px;background:${ws.bg};text-align:center;border-radius:0 0 12px 12px}
.ws-asleep .title{margin:0;max-width:90%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
.ws-asleep .hint{margin:0 0 6px;color:${ws.muted}}
.ws-asleep .primary{padding:6px 16px;border-radius:8px;background:${ws.accent};color:#0b1220;font-weight:500}
.ws-newtab{position:absolute;inset:0;overflow-y:auto;padding:48px 20px 32px;background:${ws.panel};display:flex;flex-direction:column;align-items:center}
.ws-newtab .search{width:min(620px,100%);height:48px;padding:0 20px;border:0;border-radius:24px;background:${ws.panel};box-shadow:0 0 0 1px ${ws.line},0 4px 16px rgba(0,0,0,.06);font:16px ${ws.font};color:${ws.text};outline:none;box-sizing:border-box}
.ws-newtab .search:focus{box-shadow:0 0 0 1px ${ws.focus},0 6px 20px rgba(0,0,0,.08)}
.ws-newtab .label{display:flex;align-items:baseline;gap:8px;width:min(620px,100%);margin:28px 0 8px;padding:0 4px;font-size:13px;font-weight:600;color:${ws.text};box-sizing:border-box}
.ws-newtab .label .sub{font-weight:400;color:${ws.ink3};font-size:12px}
.ws-newtab .links{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,170px),1fr));gap:8px;width:min(620px,100%)}
.ws-newtab .link{position:relative;display:grid;grid-template-columns:20px minmax(0,1fr);grid-template-rows:auto auto;column-gap:10px;align-items:center;justify-items:start;height:56px;padding:0 12px;border-radius:12px;background:${ws.panel};box-shadow:0 0 0 1px ${ws.line};text-align:left;transition:box-shadow 140ms ${E},transform 140ms ${E}}
.ws-newtab .link:hover{box-shadow:0 0 0 1px ${ws.ink3},0 4px 14px rgba(0,0,0,.07)}
.ws-newtab .link:active{transform:scale(.98)}
.ws-newtab .link img,.ws-newtab .link .ph{grid-row:1/3;width:20px;height:20px;border-radius:5px}
.ws-newtab .link .ph{background:${ws.panel2}}
.ws-newtab .link .name{font-size:13px;font-weight:500;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ws-newtab .link .sub{font-size:12px;color:${ws.ink3};max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ws-newtab .link .rm{position:absolute;top:6px;right:6px;width:18px;height:18px;border-radius:5px;display:grid;place-items:center;color:${ws.ink3};opacity:0}
.ws-newtab .link:hover .rm{opacity:1}
.ws-newtab .link .rm:hover{background:${ws.press};color:${ws.text}}
.ws-newtab .empty{width:min(620px,100%);padding:0 4px;color:${ws.ink3};font-size:13px;box-sizing:border-box}
@media (prefers-reduced-motion: reduce){.ws-tab,.ws-pane,.ws-bar button{transition:none}}
`;

let injected = false;
export function injectWsCss() {
  if (injected || typeof document === 'undefined') return;
  injected = true;
  const el = document.createElement('style');
  el.id = 'ws-css';
  el.textContent = WS_CSS;
  document.head.appendChild(el);
}
