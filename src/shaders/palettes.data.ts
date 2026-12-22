import type { Palette } from "./palettes";

/**
 * Palette library data, grouped by family. Every palette passes the rules in
 * docs/NOTES.md §2 (pure black stop 0, max-chroma dark stop, strictly rising
 * OKLab L, chroma peak mid-ramp, tinted-white core except the "moody" family
 * and Lantern). Exceptions kept on purpose: Solar Jet (reference fit) and
 * Lagoon (teal meets cream at white).
 */
export const PALETTES: Palette[] = [
  // references: Fitted to the reference images (sRGB, equal stops).
  { name: "Violet Fall", family: "references", colors: ["#000000", "#000040", "#4a009c", "#9400f6", "#fb04ff"], pos: [0.25, 0.5, 0.75], space: 0 },
  { name: "Solar Jet", family: "references", colors: ["#000000", "#0050f0", "#d890e0", "#ff9645", "#dcfac0"], pos: [0.25, 0.5, 0.75], space: 0 },
  { name: "Ember Drift", family: "references", colors: ["#000000", "#7a0000", "#ff0000", "#ff7200", "#ff9650"], pos: [0.25, 0.5, 0.75], space: 0 },
  { name: "Rose Rise", family: "references", colors: ["#000000", "#5a001d", "#f60a60", "#fb7ca6", "#ffeeeb"], pos: [0.25, 0.5, 0.75], space: 0 },
  // warm: Red-orange to amber; dark stops from maroon.
  { name: "Infrared", family: "warm", colors: ["#000000", "#1e003f", "#b00031", "#f65311", "#ffd9bb"], pos: [0.22, 0.52, 0.82], space: 3 },
  { name: "Copper", family: "warm", colors: ["#000000", "#410400", "#9d4616", "#df9962", "#feebd6"], pos: [0.22, 0.52, 0.82], space: 2 },
  { name: "Lantern", family: "warm", colors: ["#000000", "#4b0100", "#ab4501", "#f48e04", "#ffc674"], pos: [0.2, 0.5, 0.8], space: 2 },
  // gold: Amber to champagne; dark stops from maroon, never ochre.
  { name: "Gold Leaf", family: "gold", colors: ["#000000", "#370600", "#9c5300", "#edb333", "#fcf2cd"], pos: [0.22, 0.52, 0.82], space: 2 },
  { name: "Champagne", family: "gold", colors: ["#000000", "#3e0900", "#8f5c2f", "#d6ba86", "#fbf5e3"], pos: [0.22, 0.52, 0.82], space: 2 },
  { name: "Honey", family: "gold", colors: ["#000000", "#3f0f00", "#b26f02", "#fdc507", "#fff6cb"], pos: [0.22, 0.52, 0.82], space: 2 },
  // green: Dark stops borrowed from blue-teal (green has no chroma in the darks).
  { name: "Aurora", family: "green", colors: ["#000000", "#002020", "#00755d", "#56db8f", "#e4fad8"], pos: [0.22, 0.52, 0.82], space: 2 },
  { name: "Emerald", family: "green", colors: ["#000000", "#002334", "#027558", "#06cc69", "#ddf7d8"], pos: [0.22, 0.52, 0.82], space: 3 },
  { name: "Sage", family: "green", colors: ["#000000", "#00242c", "#46755c", "#a9c09d", "#f3f3e4"], pos: [0.22, 0.52, 0.82], space: 2 },
  { name: "Matcha", family: "green", colors: ["#000000", "#002527", "#1d7d3e", "#97ca5d", "#f0f6d0"], pos: [0.22, 0.52, 0.82], space: 2 },
  // teal: Teal and aqua; dark stops from blue.
  { name: "Lagoon", family: "teal", colors: ["#000000", "#001f26", "#008287", "#c8f4f0", "#fff3d6"], pos: [0.22, 0.52, 0.82], space: 2 },
  { name: "Sea Glass", family: "teal", colors: ["#000000", "#002242", "#02787d", "#78d1c0", "#e7fbf1"], pos: [0.22, 0.52, 0.82], space: 2 },
  { name: "Tidepool", family: "teal", colors: ["#000000", "#002148", "#027685", "#06cbc3", "#cff9ef"], pos: [0.22, 0.52, 0.82], space: 2 },
  // cool: Blue to cyan.
  { name: "Glacier", family: "cool", colors: ["#000000", "#001449", "#0067ab", "#2ccceb", "#dcf8fb"], pos: [0.22, 0.52, 0.82], space: 2 },
  { name: "Cherenkov", family: "cool", colors: ["#000000", "#090069", "#006edc", "#6cd3fa", "#e7f9ff"], pos: [0.22, 0.52, 0.82], space: 2 },
  { name: "Steel", family: "cool", colors: ["#000000", "#021a4d", "#3f6789", "#9cbdd0", "#eaf4f8"], pos: [0.22, 0.52, 0.82], space: 2 },
  // mono: Single hue from dark to core.
  { name: "Chlorophyll", family: "mono", colors: ["#000000", "#002d12", "#02853c", "#5ed476", "#dbf8da"], pos: [0.22, 0.52, 0.82], space: 2 },
  { name: "Ultraviolet", family: "mono", colors: ["#000000", "#240059", "#6602d6", "#aa83ff", "#ebe3ff"], pos: [0.22, 0.52, 0.82], space: 2 },
  { name: "Kumquat", family: "mono", colors: ["#000000", "#511900", "#d06202", "#ffb077", "#ffeee2"], pos: [0.22, 0.52, 0.82], space: 2 },
  // duotone: Two hue families joined by a bridge stop or an OKLCH arc that avoids green.
  { name: "Sunset", family: "duotone", colors: ["#000000", "#1b0052", "#ab0089", "#fb794a", "#ffe3be"], pos: [0.22, 0.52, 0.82], space: 3 },
  { name: "Neon Orchid", family: "duotone", colors: ["#000000", "#090b68", "#7927d6", "#fb40ad", "#ffe2ee"], pos: [0.22, 0.52, 0.82], space: 3 },
  { name: "Tropic", family: "duotone", colors: ["#000000", "#003442", "#039390", "#e08bbc", "#ffe1d2"], pos: [0.2, 0.58, 0.8], space: 3 },
  { name: "Biolume", family: "duotone", colors: ["#000000", "#0b0075", "#0388a7", "#59e7b9", "#e3fde7"], pos: [0.22, 0.52, 0.82], space: 2 },
  { name: "Glasshouse", family: "duotone", colors: ["#000000", "#00273e", "#028b56", "#36dede", "#e2faff"], pos: [0.22, 0.52, 0.82], space: 3 },
  // pastel: Saturated body, wide soft pastel core (core-heavy positions).
  { name: "Peach Sorbet", family: "pastel", colors: ["#000000", "#4b0002", "#db4502", "#f7c5a7", "#fff3e8"], pos: [0.18, 0.4, 0.66], space: 2 },
  { name: "Pistachio", family: "pastel", colors: ["#000000", "#00283b", "#03915f", "#bce5b3", "#f6fbec"], pos: [0.18, 0.4, 0.66], space: 3 },
  { name: "Buttercream", family: "pastel", colors: ["#000000", "#440f00", "#c07b03", "#f0dda5", "#fdfbec"], pos: [0.18, 0.4, 0.66], space: 2 },
  { name: "Seafoam", family: "pastel", colors: ["#000000", "#00234c", "#03919d", "#aee8e0", "#f0fef9"], pos: [0.18, 0.4, 0.66], space: 2 },
  // neon: Max-chroma body, bright tinted-white core.
  { name: "Electric Cyan", family: "neon", colors: ["#000000", "#002472", "#04a3be", "#0af4fe", "#e4fffd"], pos: [0.2, 0.46, 0.78], space: 2 },
  { name: "Toxic Lime", family: "neon", colors: ["#000000", "#00353a", "#03a14a", "#bcf608", "#f6ffc9"], pos: [0.2, 0.46, 0.78], space: 3 },
  { name: "Laser Lemon", family: "neon", colors: ["#000000", "#571000", "#ce8703", "#fde809", "#feffd9"], pos: [0.2, 0.46, 0.78], space: 3 },
  // moody: Low-key: core stays well below white (L 0.66-0.86), dark-heavy positions.
  { name: "Abyss", family: "moody", colors: ["#000000", "#00112b", "#004555", "#027f7f", "#6aada4"], pos: [0.28, 0.6, 0.88], space: 2 },
  { name: "Bronze", family: "moody", colors: ["#000000", "#2f0500", "#6b2f01", "#a06522", "#c09f6a"], pos: [0.28, 0.6, 0.88], space: 2 },
  { name: "Moss", family: "moody", colors: ["#000000", "#00151c", "#004937", "#258343", "#79af6d"], pos: [0.28, 0.6, 0.88], space: 2 },
  { name: "Firefly", family: "moody", colors: ["#000000", "#001040", "#014b58", "#1c985a", "#bfe255"], pos: [0.34, 0.68, 0.9], space: 3 },
  { name: "Oxblood", family: "moody", colors: ["#000000", "#2a0005", "#6e000f", "#af2c1f", "#c67c63"], pos: [0.28, 0.6, 0.88], space: 2 },
];
