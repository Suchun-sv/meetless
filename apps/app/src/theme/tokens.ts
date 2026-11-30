import { Appearance } from 'react-native';
/**
 * 2026-11-30 workbench-v4 (ChatGPT-like, one language with the workspace): warm greys made neutral —
 * canvas (sidebar) #F3F3F2 is the shell, white (bg) the content card, ink 0D / 5D / 8F.
 * Meetless v4 design tokens, ported from apps/desktop/src/renderer/styles/tokens.css (values approved
 * 2026-11-24). Use these, never raw colours. Violet (`ai`, `aiBg`) is reserved for AI and rule output.
 */
const light = {
  // surfaces
  bg: '#FFFFFF',
  sidebar: '#F3F3F2',
  surface: '#F3F3F3',
  hover: '#EBEBEA',
  selected: '#E4E4E3',
  scrim: 'rgba(0,0,0,0.24)',
  // text
  text: '#0D0D0D',
  textSecondary: '#5D5D5D',
  textTertiary: '#8F8F8F',
  textInverse: '#FFFFFF',
  // lines
  border: '#EAEAEA',
  borderStrong: '#D6D6D5',
  focus: '#0D0D0D',
  /** mobile-v1: 0.5px separators that start at the text (m.css .hair). */
  hairline: 'rgba(0,0,0,0.10)',
  /** mobile-v1: the translucent tab bar background. */
  bar: 'rgba(255,255,255,0.92)',
  /** mobile-v1: sheets and cards on phones are white over the bg. */
  sheet: '#FFFFFF',
  // AI (violet, AI and rule output only)
  ai: '#6A4FA3',
  aiBg: '#F1EDF8',
  // status: dark text on a pastel tint
  info: '#1F6C9F',
  infoBg: '#E7F1F8',
  success: '#2F6B3A',
  successBg: '#EAF3EB',
  warning: '#956400',
  warningBg: '#FBF3DB',
  danger: '#9F2F2D',
  dangerBg: '#FDEBEC',
  /** Delete buttons and destructive actions (iOS red, mobile-v2-delete decision 1); not for deadlines. */
  destructive: '#C4423A',
  /** Remaining-days levels (mine-v3, src/ui/urgency.ts): orange 3 to 7 days, yellow 8 to 14, and the marks of the grey levels. */
  urgentOrange: '#B4541A',
  urgentOrangeBg: '#FBEEE4',
  urgentYellow: '#8F6A00',
  markGrey: '#B8B8B8',
  markFar: '#CFCFCF',
  /** Calendar days outside the shown month (mobile-v2). */
  otherMonth: '#C8C8C8',
  // avatars
  avatar: ['#B07D57', '#5A7DA3', '#A5698A', '#5C8868', '#4D878C', '#8A7657', '#7B8A4B', '#8C8A85'] as const,
} as const;

/** workbench-v4 V5: the dark palette (ChatGPT dark: canvas #171717, cards #212121, ink EC / B4 / 8A). */
const dark: Palette = {
  bg: '#212121',
  sidebar: '#171717',
  surface: '#2C2C2C',
  hover: '#2A2A2A',
  selected: '#333333',
  scrim: 'rgba(0,0,0,0.55)',
  text: '#ECECEC',
  textSecondary: '#B4B4B4',
  textTertiary: '#8A8A8A',
  textInverse: '#0D0D0D',
  border: '#2E2E2E',
  borderStrong: '#3B3B3B',
  focus: '#ECECEC',
  hairline: 'rgba(255,255,255,0.10)',
  bar: 'rgba(33,33,33,0.92)',
  sheet: '#2A2A2A',
  ai: '#B9A4E8',
  aiBg: 'rgba(185,164,232,0.14)',
  info: '#7AB0FF',
  infoBg: 'rgba(122,176,255,0.14)',
  success: '#7CC48A',
  successBg: 'rgba(124,196,138,0.14)',
  warning: '#E3B341',
  warningBg: 'rgba(227,179,65,0.14)',
  danger: '#F08A87',
  dangerBg: 'rgba(240,138,135,0.14)',
  destructive: '#FF6B5E',
  urgentOrange: '#F0A06A',
  urgentOrangeBg: 'rgba(240,160,106,0.14)',
  urgentYellow: '#E3B341',
  markGrey: '#5A5A5A',
  markFar: '#444444',
  otherMonth: '#4A4A4A',
  avatar: light.avatar,
};

export type ThemePref = 'system' | 'light' | 'dark';
export const THEME_KEY = 'meetless.theme';
/** The saved choice (web and desktop keep it in localStorage; native follows the system). */
export function themePref(): ThemePref {
  try {
    const v = typeof localStorage !== 'undefined' ? localStorage.getItem(THEME_KEY) : null;
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}
/** Light or dark for this run: chosen once at start (styles are built from it); a change reloads the app. */
export const scheme: 'light' | 'dark' = (() => {
  const p = themePref();
  if (p !== 'system') return p;
  try {
    return Appearance.getColorScheme() === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
})();
type Palette = { [K in keyof typeof light]: K extends 'avatar' ? readonly string[] : string };
export const colors: Palette = scheme === 'dark' ? dark : light;

export type ColorName = Exclude<keyof Palette, 'avatar'>;

/** Status tones: text colour on its tint. */
export const tones = {
  neutral: { fg: colors.textSecondary, bg: colors.surface },
  info: { fg: colors.info, bg: colors.infoBg },
  success: { fg: colors.success, bg: colors.successBg },
  warning: { fg: colors.warning, bg: colors.warningBg },
  danger: { fg: colors.danger, bg: colors.dangerBg },
  ai: { fg: colors.ai, bg: colors.aiBg },
} as const;
export type Tone = keyof typeof tones;

export const fontSize = { xs: 12, sm: 13, base: 14, md: 15, lg: 17, xl: 20, '2xl': 28 } as const;
export type FontSize = keyof typeof fontSize;
export const leading = { tight: 1.25, normal: 1.6 } as const;
export const weight = { regular: '400', medium: '500', semibold: '600' } as const;
export type Weight = keyof typeof weight;
/** -0.02em, as a multiplier of the font size (React Native wants letterSpacing in px). */
export const trackingTight = -0.02;

export const space = { 1: 4, 2: 8, 3: 12, 4: 16, 5: 20, 6: 24, 8: 32, 10: 40, 12: 48 } as const;
export type Space = keyof typeof space;

export const radius = { sm: 4, md: 6, lg: 8, xl: 12, full: 9999 } as const;
export const borderWidth = 1;
export const border = { width: borderWidth, color: colors.border, strong: colors.borderStrong } as const;

export const shadow = {
  sm: { shadowColor: '#000000', shadowOpacity: 0.04, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 1 },
  md: { shadowColor: '#000000', shadowOpacity: 0.05, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 2 },
  lg: { shadowColor: '#000000', shadowOpacity: 0.08, shadowRadius: 40, shadowOffset: { width: 0, height: 16 }, elevation: 4 },
} as const;

export const layout = {
  sidebar: 260,
  drawer: 420,
  topbar: 56,
  content: 768,
  /** Phone nav drawer: min(300, 86% of the window). */
  nav: 300,
  touchMin: 44,
  /** Below this window width the app uses the phone layout (design 2026-11-25 §7). */
  phoneMax: 760,
} as const;

export const motion = { fast: 120, normal: 180 } as const;
export const z = { drawer: 20, modal: 50, toast: 60 } as const;
