export type FloatParam = {
  type: "float";
  key: string;
  label?: string;
  min: number;
  max: number;
  step?: number;
  folder?: string;
};

export type ColorParam = {
  type: "color";
  key: string;
  label?: string;
  folder?: string;
};

export type ParamDef = FloatParam | ColorParam;

/** Values keyed by param key. Floats are numbers, colors are "#rrggbb". */
export type ParamValues = Record<string, number | string>;

export type ShaderDef = {
  id: string;
  name: string;
  /**
   * Fragment shader source. Each param is exposed as a uniform named `u_<key>`
   * (float or vec3). Always available: `uResolution` (vec2, px), `uTime` (float, s).
   */
  fragment: string;
  /**
   * Optional pre-pass rendered into a single-channel half-float texture, exposed to
   * `fragment` as `uniform sampler2D uBuffer` (linear filtering, clamped edges).
   * Use it for smooth, expensive fields the main pass samples many times.
   * Same uniforms as the main pass; `uResolution` is the buffer's own size.
   */
  buffer?: {
    fragment: string;
    /** Buffer size as a fraction of the output size. */
    scale: number;
    /** Cap on the buffer's long side while previewing (exports ignore it). */
    maxPreviewSize?: number;
  };
  params: ParamDef[];
  presets: Record<string, ParamValues>;
};
