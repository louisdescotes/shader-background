import type { ParamDef } from "./types";

/**
 * Shared palette library. Any shader that uses the standard colour params
 * (see `paletteParams`) can take any of these palettes from the studio's
 * "Palette" menu or the random generator. Rules: docs/NOTES.md §2.
 */
export type Palette = {
  name: string;
  /** 5 sRGB stops, darkest -> brightest core. */
  colors: [string, string, string, string, string];
  /** Inner stop positions p1 < p2 < p3, in 0..1. */
  pos: [number, number, number];
  /** Interpolation space: 0 sRGB, 1 linear, 2 OKLab, 3 OKLCH. */
  space: 0 | 1 | 2 | 3;
  /** Loose family, used to group the menu (e.g. "warm", "cool", "duotone"). */
  family?: string;
};

/**
 * Standard colour params. Spread them into a ShaderDef's `params` so the
 * shader gets `u_color0..u_color4`, `u_pos1..u_pos3` and `u_space`.
 */
export const paletteParams: ParamDef[] = [
  { type: "color", key: "color0", label: "Stop 0 (dark)", folder: "Colors" },
  { type: "color", key: "color1", label: "Stop 1", folder: "Colors" },
  { type: "color", key: "color2", label: "Stop 2", folder: "Colors" },
  { type: "color", key: "color3", label: "Stop 3", folder: "Colors" },
  { type: "color", key: "color4", label: "Stop 4 (core)", folder: "Colors" },
  { type: "float", key: "pos1", label: "Position 1", min: 0.02, max: 0.98, step: 0.01, folder: "Colors" },
  { type: "float", key: "pos2", label: "Position 2", min: 0.02, max: 0.98, step: 0.01, folder: "Colors" },
  { type: "float", key: "pos3", label: "Position 3", min: 0.02, max: 0.98, step: 0.01, folder: "Colors" },
  { type: "float", key: "space", label: "Space (0 sRGB · 2 OKLab · 3 OKLCH)", min: 0, max: 3, step: 1, folder: "Colors" },
];

export { PALETTES } from "./palettes.data";
