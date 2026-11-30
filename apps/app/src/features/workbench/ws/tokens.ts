import { scheme } from '@/theme';

const DARK = scheme === 'dark';
/** The workspace palette: Gleeok's light theme, tuned to workbench-v4 (one language with Meetless: canvas #F3F3F2, white panes). */
export const ws = {
  bg: DARK ? '#171717' : '#F3F3F2',
  panel: DARK ? '#212121' : '#ffffff',
  panel2: DARK ? '#2c2c2c' : '#F3F3F3',
  line: DARK ? 'rgba(255,255,255,0.09)' : 'rgba(0,0,0,0.08)',
  text: DARK ? '#ececec' : '#0d0d0d',
  muted: DARK ? '#9a9a9a' : '#8f8f8f',
  accent: DARK ? '#7ab0ff' : '#3b82f6',
  ink2: DARK ? '#b4b4b4' : '#5d5d5d',
  ink3: DARK ? '#8a8a8a' : '#8f8f8f',
  hover: DARK ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
  press: DARK ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
  focus: DARK ? '#7ab0ff' : '#3f7be0',
  shadowPane: DARK ? '0 0 0 1px rgba(255,255,255,.06)' : '0 0 0 1px rgba(0,0,0,.05), 0 1px 2px rgba(0,0,0,.04)',
  shadowPaneOn: DARK ? '0 0 0 1px rgba(255,255,255,.14), 0 8px 24px rgba(0,0,0,.35)' : '0 0 0 1px rgba(0,0,0,.10), 0 2px 6px rgba(0,0,0,.05), 0 8px 24px rgba(0,0,0,.06)',
  font: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', system-ui, sans-serif",
  /** Sizes (px). */
  strip: 40,
  bar: 40,
  tabH: 28,
  tabW: 168,
  gap: 8,
  inset: 6,
  rMd: 12,
  rSm: 8,
  minPane: 220,
  peek: 8,
};
