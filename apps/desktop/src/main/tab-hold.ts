import type { Event, Input, WebContents } from 'electron';

/**
 * Holding Tab opens the ⌘L switcher (2026-12-11) in the workspace's pages. A Tab is held back until it
 * is let go: released within HOLD_MS it is sent on to the page (focus, indent, completion), still down
 * after it the switcher opens and the page never sees it. Modified Tabs and IME composition pass.
 */
const HOLD_MS = 350;
const state = new WeakMap<WebContents, { timer: ReturnType<typeof setTimeout> | null; replayUntil: number }>();

export function tabHold(wc: WebContents, ev: Event, input: Input, open: () => void): boolean {
  if (input.key !== 'Tab' || input.shift || input.control || input.alt || input.meta || input.isComposing) return false;
  let s = state.get(wc);
  if (!s) state.set(wc, (s = { timer: null, replayUntil: 0 }));
  // Our own re-sent Tab.
  if (Date.now() < s.replayUntil) return false;
  ev.preventDefault();
  if (input.type === 'keyDown') {
    if (input.isAutoRepeat || s.timer) return true;
    const st = s;
    st.timer = setTimeout(() => {
      st.timer = null;
      open();
    }, HOLD_MS);
    return true;
  }
  if (input.type === 'keyUp' && s.timer) {
    clearTimeout(s.timer);
    s.timer = null;
    s.replayUntil = Date.now() + 150;
    if (!wc.isDestroyed()) {
      wc.sendInputEvent({ type: 'keyDown', keyCode: 'Tab' });
      wc.sendInputEvent({ type: 'keyUp', keyCode: 'Tab' });
    }
  }
  return true;
}
