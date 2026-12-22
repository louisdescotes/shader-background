import type { Palette } from "@/shaders/palettes";

/**
 * Random palette generator following docs/NOTES.md §2:
 * pure black stop 0, strictly rising OKLab L, saturated darks (at the gamut
 * edge), chroma peaking mid-ramp, tinted-white core, no hue arc through the
 * green/olive zone between warm and cool, dark stops of green/teal/yellow
 * borrowed from blue or maroon.
 */

type Lch = [number, number, number]; // L 0..1, C, h degrees

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function oklchToLinear([L, C, h]: Lch): [number, number, number] {
  const a = C * Math.cos((h * Math.PI) / 180);
  const b = C * Math.sin((h * Math.PI) / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

function hexToOklch(hex: string): Lch {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => toLinear(v / 255));
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
}

const inGamut = (rgb: number[]) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/** Largest chroma at (L, h) that is still displayable in sRGB. */
function maxChroma(L: number, h: number): number {
  let lo = 0;
  let hi = 0.4;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (inGamut(oklchToLinear([L, mid, h]))) lo = mid;
    else hi = mid;
  }
  return lo;
}

function lchToHex(lch: Lch): string {
  const C = Math.min(lch[1], maxChroma(lch[0], lch[2]));
  const rgb = oklchToLinear([lch[0], C, lch[2]]);
  return (
    "#" +
    rgb
      .map((v) => Math.round(Math.min(1, Math.max(0, toSrgb(Math.max(0, v)))) * 255))
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  );
}

const wrap = (h: number) => ((h % 360) + 360) % 360;
/** Shortest signed hue difference a -> b, in degrees. */
const hueDelta = (a: number, b: number) => ((b - a + 540) % 360) - 180;
/** Yellow-green / green / olive band where warm<->cool mixes turn muddy. */
const inMudZone = (h: number) => h > 100 && h < 160;

function arcCrossesMud(a: number, b: number): boolean {
  if (inMudZone(a) || inMudZone(b)) return false; // a green palette is allowed to be green
  const d = hueDelta(a, b);
  for (let i = 1; i < 12; i++) if (inMudZone(wrap(a + (d * i) / 12))) return true;
  return false;
}

/** Hues where dark stops have almost no chroma: borrow a dark hue instead. */
function darkHue(h: number): number {
  if (h >= 85 && h < 120) return 40; // yellow/gold -> deep amber-maroon
  if (h >= 120 && h < 215) return 245; // green/teal/cyan -> deep blue
  return h;
}

type Mode = "analogous" | "warm" | "complement" | "mono" | "pastel" | "lowkey";
const MODES: Mode[] = ["analogous", "warm", "complement", "complement", "mono", "pastel", "lowkey"];

export function generatePalette(rand: () => number = Math.random): Palette {
  const r = (a: number, b: number) => a + (b - a) * rand();
  const mode = MODES[Math.floor(rand() * MODES.length)];
  const h0 = r(0, 360);

  // Hues for stops 1..4.
  let hues: number[];
  let space: Palette["space"] = 2;
  if (mode === "complement") {
    let h1 = wrap(h0 + (rand() < 0.5 ? -1 : 1) * r(110, 180));
    for (let i = 0; i < 12 && arcCrossesMud(h0, h1); i++) h1 = wrap(h0 + (rand() < 0.5 ? -1 : 1) * r(110, 180));
    if (arcCrossesMud(h0, h1)) h1 = wrap(h0 + 60);
    const d = hueDelta(h0, h1);
    hues = [h0, wrap(h0 + d * 0.15), wrap(h0 + d * 0.85), h1];
    space = 3;
  } else if (mode === "mono") {
    const d = r(-12, 12);
    hues = [h0, wrap(h0 + d * 0.5), wrap(h0 + d), wrap(h0 + d)];
  } else {
    // Analogous drift; "warm" drifts toward orange (~60deg) like fire / bloom.
    let d = (rand() < 0.5 ? -1 : 1) * r(25, 65);
    if (mode === "warm") d = Math.sign(hueDelta(h0, 60) || 1) * Math.min(Math.abs(hueDelta(h0, 60)), r(30, 70));
    hues = [h0, wrap(h0 + d * 0.4), wrap(h0 + d * 0.75), wrap(h0 + d)];
    if (Math.abs(d) > 50) space = 3;
  }
  hues[0] = darkHue(hues[0]);
  // Mid-lightness yellow-green reads as olive: pull it to amber-gold.
  if (hues[1] >= 92 && hues[1] < 125) hues[1] = r(70, 85);

  // Lightness and chroma profile.
  const lowkey = mode === "lowkey";
  const L = lowkey
    ? [r(0.17, 0.22), r(0.33, 0.4), r(0.5, 0.57), r(0.66, 0.74)]
    : [r(0.2, 0.27), r(0.45, 0.56), r(0.68, 0.78), r(0.9, 0.96)];
  const chromaScale = [0.95, 1.0, mode === "pastel" ? 0.45 : 0.85];
  const stops: Lch[] = hues.map((h, i) => {
    if (i === 3 && !lowkey) return [L[i], mode === "pastel" ? r(0.02, 0.04) : r(0.025, 0.065), h];
    const scale = i === 3 ? 0.9 : chromaScale[i];
    return [L[i], maxChroma(L[i], h) * scale, h];
  });

  const colors = ["#000000", ...stops.map(lchToHex)] as Palette["colors"];
  const tag = colors[2].slice(1, 4).toUpperCase();
  return {
    name: `Random ${mode} ${tag}`,
    family: "random",
    colors,
    pos: [round2(r(0.2, 0.28)), round2(r(0.5, 0.58)), round2(r(0.79, 0.86))],
    space,
  };
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** OKLab L of each stop, for quick sanity checks. */
export const paletteLightness = (p: Palette) => p.colors.map((c) => hexToOklch(c)[0]);
