import { THEMES, THEME_GROUPS } from './themes.generated';
import type { ThemeDefinition } from './types';

export { THEMES, THEME_GROUPS };
export type { ThemeDefinition };

/** Special theme id that follows the OS light/dark preference. */
export const SYSTEM_THEME_ID = 'SYSTEM';
const SYSTEM_DARK = 'DARKER';
const SYSTEM_LIGHT = 'LIGHTER';

export function findTheme(id: string): ThemeDefinition | undefined {
  return THEMES.find((t) => t.id === id);
}

export function resolveTheme(id: string, prefersDark: boolean): ThemeDefinition {
  if (id === SYSTEM_THEME_ID) {
    return findTheme(prefersDark ? SYSTEM_DARK : SYSTEM_LIGHT)!;
  }
  return findTheme(id) ?? findTheme(SYSTEM_DARK)!;
}

/** Parses `#RGB`, `#RRGGBB` or `#RRGGBBAA` into [r, g, b, a(0..1)]. */
export function parseHex(hex: string): [number, number, number, number] {
  let h = hex.trim().replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const a = h.length >= 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
  return [r || 0, g || 0, b || 0, a];
}

/** WCAG relative luminance (0..1). */
export function luminance(hex: string): number {
  const [r, g, b] = parseHex(hex).map((v, i) => {
    if (i === 3) return v;
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Readable text color (near black / white) on top of `hex`. */
export function readableOn(hex: string): string {
  return luminance(hex) > 0.36 ? '#15191c' : '#ffffff';
}

/** Applies a theme by writing CSS custom properties onto :root. */
export function applyTheme(theme: ThemeDefinition): void {
  const c = theme.colors;
  const root = document.documentElement;
  const vars: Record<string, string> = {
    '--bg': c.background,
    '--fg': c.foreground,
    '--fg-strong': c.white,
    '--fg-muted': c.text,
    '--surface': c.second,
    '--menu': c.notif,
    '--sidebar': c.contrast,
    '--contrast': c.contrast,
    '--button': c.button,
    '--hover': c.hl,
    '--selection': c.selectBg,
    '--selection-fg': c.selectFg,
    '--table': c.table,
    '--disabled': c.disabled,
    '--accent': c.accent,
    '--accent-fg': readableOn(c.accent),
    '--accent2': c.accent2,
    '--now': c.red,
    '--today-fg': readableOn(c.red),
    '--danger': c.error,
    '--success': c.green,
    '--warning': c.yellow,
    '--link': c.links,
    '--theme-border': c.border,
  };
  for (const [key, value] of Object.entries(vars)) root.style.setProperty(key, value);
  root.style.colorScheme = theme.light ? 'light' : 'dark';
  root.dataset.theme = theme.className;
  root.dataset.mode = theme.light ? 'light' : 'dark';
}
