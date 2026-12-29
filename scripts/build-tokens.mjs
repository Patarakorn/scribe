// Generates src/lib/tokens.ts from the visual system in PRD section 9 and the design's CSS.
// The design is written in OKLCH; React Native needs sRGB, so colours are converted here once.
//
//   node scripts/build-tokens.mjs          write src/lib/tokens.ts
//
// src/lib/__tests__/tokens.test.ts fails when the file on disk is stale.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { formatHex, formatHex8, interpolate, parse } from 'culori';

const oklch = (l, c, h, alpha) => ({ mode: 'oklch', l, c, h, alpha });
const hex = (color) => (color.alpha !== undefined && color.alpha < 1 ? formatHex8(color) : formatHex(color));
// CSS color-mix(in oklch, a p%, b)
const mix = (a, b, share) => interpolate([b, a], 'oklch')(share);
const white = (alpha) => `rgba(255,255,255,${alpha})`;

const ACCENT = '#9da8f5';
const BASE = { l: 0.155, c: 0.006, h: 65 };
const TILES = {
  today: oklch(0.76, 0.11, 235),
  scheduled: oklch(0.76, 0.12, 25),
  all: oklch(0.76, 0.1, 310),
  flagged: oklch(0.8, 0.12, 75),
  completed: oklch(0.78, 0.11, 155),
};

function palette({ step, t2, t3 }) {
  const surface = (n) => oklch(BASE.l + step * n, BASE.c, BASE.h);
  const s1 = surface(1);
  return {
    bg: hex(surface(0)),
    s1: hex(s1),
    s2: hex(surface(2)),
    s3: hex(surface(3)),
    line: hex(surface(4.5)),
    t1: hex(oklch(0.955, 0.006, 80)),
    t2: hex(t2),
    t3: hex(t3),
    accent: ACCENT,
    ink: hex(oklch(0.2, 0.04, 275)),
    soft: hex(mix(parse(ACCENT), s1, 0.2)),
    red: hex(oklch(0.77, 0.13, 25)),
    destructive: hex(oklch(0.55, 0.19, 25)),
    tileInk: hex(oklch(0.19, 0.02, 60)),
    tabActive: white(0.13),
    field: white(0.1),
    control: white(0.12),
    disabled: white(0.1),
    tiles: Object.fromEntries(
      Object.entries(TILES).map(([name, tint]) => [name, { tint: hex(tint), wash: hex(mix(tint, s1, 0.13)) }]),
    ),
  };
}

const tokens = {
  palettes: {
    standard: palette({ step: 0.034, t2: oklch(0.81, 0.008, 75), t3: oklch(0.7, 0.008, 75) }),
    increased: palette({ step: 0.046, t2: oklch(0.9, 0.006, 75), t3: oklch(0.82, 0.006, 75) }),
  },
  glass: {
    regular: { gradient: [hex(oklch(0.45, 0.008, 65, 0.5)), hex(oklch(0.29, 0.008, 65, 0.52))] },
    dark: { gradient: [hex(oklch(0.31, 0.008, 65, 0.9)), hex(oklch(0.215, 0.008, 65, 0.94))] },
    // Opaque stand-ins used when Reduce Transparency is on.
    solid: { regular: hex(oklch(0.34, 0.008, 65)), dark: hex(oklch(0.25, 0.008, 65)) },
    blur: 22,
    saturation: 1.5,
    highlight: white(0.24),
    border: white(0.1),
    shadow: { color: '#000000', opacity: 0.32, radius: 14, offsetY: 10 },
    contrastOutline: { width: 1.5, color: white(0.62) },
  },
  layout: {
    screen: { top: 62, side: 20, bottom: 125 },
    // The system tab bar on iOS 26, measured: it sits 5 pt lower and 5 pt further in than the board's drawn bar,
    // so everything that floats above it is 5 pt lower than on the boards and keeps the same gap.
    tabBar: { height: 62, side: 21, bottom: 21 },
    capture: { size: 62 },
    toast: { side: 16, radius: 24, minHeight: 48, lift: 95, liftAsk: 163 },
    composer: { side: 12, minHeight: 56, radius: 28, bottom: 95, keyboardGap: 10 },
    circleButton: 44,
    minTouch: 44,
    chip: { height: 36, radius: 18, paddingX: 13 },
    card: { radius: 22 },
    primaryButton: { height: 50 },
    field: { height: 50, radius: 16, paddingX: 16 },
    tick: 24,
    icon: { regular: 22, small: 16, stroke: 1.8, smallStroke: 2.1 },
    edge: { top: 124, bottom: 150, blur: 7 },
  },
  motion: {
    // PRD section 9. Every curve is ease-out or ends in a small overshoot; none eases in.
    // The numbers are the design's own CSS (project/Main.dc.html).
    ease: { out: [0.2, 0.8, 0.2, 1] },
    press: { scale: 0.955, duration: 160, bezier: [0.2, 0.9, 0.3, 1.25] },
    // The white flash under a finger: up at once, away slowly enough that a quick tap still shows it.
    flash: { opacity: 0.18, in: 40, out: 300 },
    tab: { duration: 80 },
    rise: { distance: 10, duration: 260, bezier: [0.2, 0.8, 0.2, 1] },
    fade: { duration: 200 },
    keyboard: { duration: 240, bezier: [0.2, 0.8, 0.2, 1] },
    barFade: { duration: 160 },
    // The capture sheet scales up from the + button and lands with a slight overshoot.
    sheet: { in: 270, out: 180, bezier: [0.2, 0.9, 0.25, 1.06] },
    // A card or a row opening into its Area or save. The app uses the system's zoom for this
    // (docs/DEVIATIONS.md, M9), which sets its own timing; these are the board's.
    grow: { in: 280, out: 200, bezier: [0.2, 0.85, 0.25, 1] },
    drawer: { duration: 240 },
    complete: { hold: 320, leave: 280 },
    shimmer: { duration: 1500 },
    shareTimer: { duration: 2000 },
    // Smaller moves the table does not name, as the design draws them.
    switch: { track: 140, knob: 180, bezier: [0.2, 0.9, 0.3, 1.15] },
    tick: { duration: 100 },
    // A row that was fading out and is wanted back.
    restore: { duration: 120 },
    // A dragged row let go where it was.
    drop: { duration: 160 },
    // The next step of a routine comes in from the side.
    push: { distance: 36, duration: 220 },
    // A save that has just been read settles into its row.
    settle: { duration: 500 },
    shutter: { duration: 280 },
    // The loops: the recording dot, and the bars while Scribe listens.
    pulse: { duration: 1200 },
    bars: { duration: 900 },
    // A released gesture. `settle` comes to rest with no overshoot; `snap` is for something that was thrown.
    spring: { settle: { duration: 300, dampingRatio: 1 }, snap: { duration: 300, dampingRatio: 0.8 } },
  },
  typography: {
    largeTitle: { fontSize: 34, fontWeight: '700', letterSpacing: -0.75, lineHeight: 37.4 },
    section: { fontSize: 20, fontWeight: '700', letterSpacing: -0.2 },
    body: { fontSize: 16, lineHeight: 21.6 },
    bodyLarge: { fontSize: 17 },
    caption: { fontSize: 13 },
    label: { fontSize: 13, fontWeight: '600' },
    article: { fontFamily: 'Newsreader', fontSize: 18.5, lineHeight: 29.6 },
  },
};

export function renderTokens() {
  const body = Object.entries(tokens)
    .map(([name, value]) => `export const ${name} = ${JSON.stringify(value, null, 2)} as const;`)
    .join('\n\n');
  return `// GENERATED by scripts/build-tokens.mjs from PRD section 9 and the design's CSS. Do not edit by hand.
// Run \`npm run tokens\` after changing the script.

${body}

export type Contrast = keyof typeof palettes;
export type Palette = (typeof palettes)[Contrast];
`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const target = fileURLToPath(new URL('../src/lib/tokens.ts', import.meta.url));
  writeFileSync(target, renderTokens());
  console.log(`wrote ${target}`);
}
