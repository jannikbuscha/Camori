import { parseHex, readableOn } from '../themes';

/** Fixed palette offered for events (null = calendar color). */
export const EVENT_COLORS: string[] = [
  '#E8669A', // pink
  '#E85C5C', // red
  '#F08A24', // orange
  '#B8733A', // brown
  '#E8AE24', // amber
  '#8DBF46', // lime
  '#4CAF7A', // green
  '#2FBFC9', // cyan
  '#3F7FE0', // blue
  '#7B7BE8', // indigo
  '#9B4BE0', // purple
  '#C855D4', // magenta
  '#B4B4BE', // gray
];

function toHsl(hex: string): [number, number, number] {
  const [r8, g8, b8] = parseHex(hex);
  const r = r8 / 255;
  const g = g8 / 255;
  const b = b8 / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h * 60, s, l];
}

function fromHsl(h: number, s: number, l: number): string {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let rgb: [number, number, number];
  if (h < 60) rgb = [c, x, 0];
  else if (h < 120) rgb = [x, c, 0];
  else if (h < 180) rgb = [0, c, x];
  else if (h < 240) rgb = [0, x, c];
  else if (h < 300) rgb = [x, 0, c];
  else rgb = [c, 0, x];
  return (
    '#' +
    rgb
      .map((v) => Math.round((v + m) * 255).toString(16).padStart(2, '0'))
      .join('')
  );
}

const cache = new Map<string, EventPalette>();

export interface EventPalette {
  bg: string;
  fg: string;
  strongBg: string;
  strongFg: string;
}

/** Fill colors for an event block (normal + selected state). */
export function eventPalette(color: string): EventPalette {
  let p = cache.get(color);
  if (!p) {
    const [h, s, l] = toHsl(color);
    const strongBg = fromHsl(h, Math.min(1, s + 0.25), Math.max(0.28, l - 0.12));
    p = { bg: color, fg: readableOn(color), strongBg, strongFg: readableOn(strongBg) };
    cache.set(color, p);
  }
  return p;
}
