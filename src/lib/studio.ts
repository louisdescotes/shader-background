import * as THREE from "three";
import type GUIType from "lil-gui";
import { getShader, shaders } from "@/shaders";
import { PALETTES, type Palette } from "@/shaders/palettes";
import type { ParamValues, ShaderDef } from "@/shaders/types";
import { hexToRgb } from "./hex";
import { generatePalette } from "./paletteGen";
import { TONE_DEFAULT_LEVEL, TONE_MODES, toneFragment } from "./tone";

const vertexShader = /* glsl */ `
void main() {
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const EXPORT_SIZES: Record<string, [number, number] | "screen"> = {
  "Screen (native)": "screen",
  "1920 × 1080": [1920, 1080],
  "2560 × 1440": [2560, 1440],
  "3840 × 2160 (4K)": [3840, 2160],
  "5120 × 2880 (5K)": [5120, 2880],
  "1290 × 2796 (phone)": [1290, 2796],
};

type ToneState = { mode: number; level: number; tint: number };
type HashState = { shader: string; params: ParamValues; tone?: ToneState };

function readHash(): HashState | null {
  try {
    const raw = decodeURIComponent(location.hash.slice(1));
    return raw ? (JSON.parse(raw) as HashState) : null;
  } catch {
    return null;
  }
}

/**
 * Mounts the shader studio on a canvas: full-screen render, lil-gui controls,
 * PNG export. Returns a cleanup function.
 */
export function createStudio(canvas: HTMLCanvasElement, GUI: typeof GUIType): () => void {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    // No preserveDrawingBuffer: export reads the canvas synchronously right after drawing.
    powerPreference: "high-performance",
  });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const geometry = new THREE.PlaneGeometry(2, 2);
  const mesh = new THREE.Mesh(geometry);
  mesh.frustumCulled = false;
  scene.add(mesh);

  // Optional pre-pass (ShaderDef.buffer) rendered into a reduced-size texture.
  const bufferScene = new THREE.Scene();
  const bufferMesh = new THREE.Mesh(geometry);
  bufferMesh.frustumCulled = false;
  bufferScene.add(bufferMesh);
  const bufferResolution = { value: new THREE.Vector2(1, 1) };
  const bufferTexture: THREE.IUniform<THREE.Texture | null> = { value: null };
  let bufferTarget: THREE.WebGLRenderTarget | null = null;
  let bufferMaterial: THREE.ShaderMaterial | null = null;

  // Global tone pass (B&W, full noir, full blanc, ink): main pass -> toneTarget -> screen.
  const tone: ToneState = { mode: 0, level: 1, tint: 0 };
  const toneTarget = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    depthBuffer: false,
    generateMipmaps: false,
  });
  const toneUniforms = {
    uInput: { value: toneTarget.texture },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uToneMode: { value: 0 },
    uToneLevel: { value: 1 },
    uToneTint: { value: 0 },
  };
  const toneMaterial = new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader: toneFragment,
    uniforms: toneUniforms,
    depthTest: false,
    depthWrite: false,
  });
  const toneScene = new THREE.Scene();
  const toneMesh = new THREE.Mesh(geometry, toneMaterial);
  toneMesh.frustumCulled = false;
  toneScene.add(toneMesh);

  function syncTone() {
    toneUniforms.uToneMode.value = tone.mode;
    toneUniforms.uToneLevel.value = tone.level;
    toneUniforms.uToneTint.value = tone.tint;
    dirty = true;
    scheduleHash();
  }

  function setToneMode(mode: number) {
    tone.mode = mode;
    tone.level = TONE_DEFAULT_LEVEL[mode] ?? 1;
    gui?.controllersRecursive().forEach((c) => c.updateDisplay());
    syncTone();
  }

  const baseUniforms = {
    uResolution: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
  };

  const settings = {
    shader: "",
    preset: "",
    playing: true,
    quality: 1,
    exportSize: "3840 × 2160 (4K)",
    palette: "",
    keepPalette: false,
  };

  /** Last palette applied (library or random); re-applied when keepPalette is on. */
  let activePalette: Palette | null = null;
  const PALETTE_KEYS = ["color0", "color1", "color2", "color3", "color4"];

  let def: ShaderDef = shaders[0];
  let params: ParamValues = {};
  let material: THREE.ShaderMaterial | null = null;
  let gui: GUIType | null = null;
  let dirty = true;

  function syncUniforms() {
    if (!material) return;
    for (const p of def.params) {
      const u = material.uniforms[`u_${p.key}`];
      const v = params[p.key];
      if (p.type === "color") (u.value as THREE.Vector3).fromArray(hexToRgb(String(v)));
      else u.value = Number(v);
    }
    dirty = true;
    scheduleHash();
  }

  let hashTimer = 0;
  function scheduleHash() {
    window.clearTimeout(hashTimer);
    hashTimer = window.setTimeout(() => {
      const state: HashState = { shader: def.id, params, tone: { ...tone } };
      history.replaceState(null, "", `#${encodeURIComponent(JSON.stringify(state))}`);
    }, 300);
  }

  function loadShader(id: string, initial?: ParamValues) {
    def = getShader(id);
    settings.shader = def.id;
    const presetNames = Object.keys(def.presets);
    settings.preset = initial ? "" : presetNames[0];
    params = { ...def.presets[presetNames[0]], ...(initial ?? {}) };

    // Param uniforms are shared (same objects) by both passes.
    const paramUniforms: Record<string, THREE.IUniform> = {};
    for (const p of def.params) {
      paramUniforms[`u_${p.key}`] = { value: p.type === "color" ? new THREE.Vector3() : 0 };
    }
    material?.dispose();
    material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader: def.fragment,
      uniforms: { ...paramUniforms, ...baseUniforms, uBuffer: bufferTexture },
      depthTest: false,
      depthWrite: false,
    });
    mesh.material = material;

    bufferMaterial?.dispose();
    bufferMaterial = null;
    if (def.buffer) {
      bufferMaterial = new THREE.ShaderMaterial({
        vertexShader,
        fragmentShader: def.buffer.fragment,
        uniforms: { ...paramUniforms, uTime: baseUniforms.uTime, uResolution: bufferResolution },
        depthTest: false,
        depthWrite: false,
      });
      bufferMesh.material = bufferMaterial;
      bufferTarget ??= new THREE.WebGLRenderTarget(1, 1, {
        type: THREE.HalfFloatType,
        format: THREE.RedFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        wrapS: THREE.ClampToEdgeWrapping,
        wrapT: THREE.ClampToEdgeWrapping,
        depthBuffer: false,
        generateMipmaps: false,
      });
      bufferTexture.value = bufferTarget.texture;
    } else {
      bufferTarget?.dispose();
      bufferTarget = null;
      bufferTexture.value = null;
    }
    if (settings.keepPalette && activePalette) writePalette(activePalette);
    else settings.palette = "";
    setResolutionUniform();
    syncUniforms();
    buildGui();
  }

  const supportsPalettes = () => PALETTE_KEYS.every((k) => def.params.some((p) => p.key === k));

  /** Writes a palette into the params the current shader has (colours, positions, space). */
  function writePalette(p: Palette) {
    const has = (k: string) => def.params.some((d) => d.key === k);
    p.colors.forEach((c, i) => has(`color${i}`) && (params[`color${i}`] = c));
    p.pos.forEach((v, i) => has(`pos${i + 1}`) && (params[`pos${i + 1}`] = v));
    if (has("space")) params.space = p.space;
    settings.palette = PALETTES.includes(p) ? p.name : "";
  }

  function applyPalette(p: Palette) {
    if (!supportsPalettes()) return;
    activePalette = p;
    writePalette(p);
    gui?.controllersRecursive().forEach((c) => c.updateDisplay());
    syncUniforms();
  }

  const randomPalette = () => applyPalette(generatePalette());
  const randomLibraryPalette = () => {
    const pool = PALETTES.filter((p) => p.name !== settings.palette);
    applyPalette(pool[Math.floor(Math.random() * pool.length)]);
  };

  function applyPreset(name: string) {
    const preset = def.presets[name];
    if (!preset) return;
    Object.assign(params, preset);
    if (settings.keepPalette && activePalette) writePalette(activePalette);
    else settings.palette = "";
    gui?.controllersRecursive().forEach((c) => c.updateDisplay());
    syncUniforms();
  }

  function applyPresetByName(name: string) {
    if (!def.presets[name]) return;
    settings.preset = name;
    applyPreset(name);
  }

  function buildGui() {
    gui?.destroy();
    gui = new GUI({ title: "Shader Studio" });

    gui.add(settings, "shader", Object.fromEntries(shaders.map((s) => [s.name, s.id])))
      .name("Shader")
      .onChange((id: string) => loadShader(id));
    gui.add(settings, "preset", Object.keys(def.presets))
      .name("Preset")
      .onChange((name: string) => applyPreset(name));

    const toneFolder = gui.addFolder("Tone");
    toneFolder.add(tone, "mode", TONE_MODES).name("Mode (T)").onChange((m: number) => setToneMode(Number(m)));
    toneFolder.add(tone, "level", 0.02, 1, 0.01).name("Level").onChange(syncTone);
    toneFolder.add(tone, "tint", 0, 1, 0.01).name("Palette tint").onChange(syncTone);

    if (supportsPalettes()) {
      const colors = gui.addFolder("Palette");
      const options: Record<string, string> = { "—": "" };
      for (const p of PALETTES) options[p.family ? `${p.family} · ${p.name}` : p.name] = p.name;
      colors
        .add(settings, "palette", options)
        .name("Library")
        .onChange((name: string) => {
          const p = PALETTES.find((x) => x.name === name);
          if (p) applyPalette(p);
        });
      colors.add({ randomPalette }, "randomPalette").name("Generate random (P)");
      colors.add({ randomLibraryPalette }, "randomLibraryPalette").name("Random from library (L)");
      colors.add(settings, "keepPalette").name("Keep across shaders/presets");
      colors.add({ copyPalette }, "copyPalette").name("Copy palette JSON");
    }

    const folders = new Map<string, GUIType>();
    for (const p of def.params) {
      const folderName = p.folder ?? "Params";
      let folder = folders.get(folderName);
      if (!folder) {
        folder = gui.addFolder(folderName);
        folders.set(folderName, folder);
      }
      const ctrl =
        p.type === "color"
          ? folder.addColor(params, p.key)
          : folder.add(params, p.key, p.min, p.max, p.step);
      ctrl.name(p.label ?? p.key).onChange(syncUniforms);
    }

    const view = gui.addFolder("View & export");
    view.add(settings, "playing").name("Animate (space)");
    view.add(settings, "quality", 0.25, 1, 0.05).name("Preview quality").onChange(resize);
    view.add(settings, "exportSize", Object.keys(EXPORT_SIZES)).name("Export size");
    view.add({ exportPNG }, "exportPNG").name("Export PNG (E)");
    view.add({ copyParams }, "copyParams").name("Copy params JSON");
    view.add({ randomSeed }, "randomSeed").name("Random seed (R)");
  }

  function randomSeed() {
    if (!("seed" in params)) return;
    params.seed = Math.round(Math.random() * 10000) / 100;
    gui?.controllersRecursive().forEach((c) => c.updateDisplay());
    syncUniforms();
  }

  async function copyPalette() {
    const pick = (k: string) => params[k];
    const palette = {
      colors: PALETTE_KEYS.map(pick),
      pos: ["pos1", "pos2", "pos3"].map(pick),
      space: pick("space"),
    };
    await navigator.clipboard.writeText(JSON.stringify(palette));
  }

  async function copyParams() {
    const json = JSON.stringify({ shader: def.id, params }, null, 2);
    await navigator.clipboard.writeText(json);
  }

  function setResolutionUniform() {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    baseUniforms.uResolution.value.copy(size);
    sizeBuffer(size.x, size.y, true);
    sizeTone(size.x, size.y);
  }

  function sizeBuffer(w: number, h: number, preview: boolean) {
    if (!def.buffer || !bufferTarget) return;
    let f = def.buffer.scale;
    const cap = def.buffer.maxPreviewSize;
    if (preview && cap) f = Math.min(f, cap / Math.max(w, h));
    const bw = Math.max(1, Math.round(w * f));
    const bh = Math.max(1, Math.round(h * f));
    if (bw !== bufferResolution.value.x || bh !== bufferResolution.value.y) {
      bufferTarget.setSize(bw, bh);
      bufferResolution.value.set(bw, bh);
    }
  }

  function sizeTone(w: number, h: number) {
    if (toneTarget.width !== w || toneTarget.height !== h) toneTarget.setSize(w, h);
    toneUniforms.uResolution.value.set(w, h);
  }

  function draw() {
    if (bufferTarget && bufferMaterial) {
      renderer.setRenderTarget(bufferTarget);
      renderer.render(bufferScene, camera);
    }
    if (tone.mode > 0) {
      toneUniforms.uTime.value = baseUniforms.uTime.value;
      renderer.setRenderTarget(toneTarget);
      renderer.render(scene, camera);
      renderer.setRenderTarget(null);
      renderer.render(toneScene, camera);
    } else {
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
    }
  }

  function resize() {
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2) * settings.quality);
    renderer.setSize(window.innerWidth, window.innerHeight, false);
    setResolutionUniform();
    dirty = true;
  }

  function exportPNG() {
    const choice = EXPORT_SIZES[settings.exportSize];
    const [w, h] =
      choice === "screen"
        ? [Math.round(screen.width * devicePixelRatio), Math.round(screen.height * devicePixelRatio)]
        : choice;

    const prevRatio = renderer.getPixelRatio();
    const prevSize = renderer.getSize(new THREE.Vector2());

    renderer.setPixelRatio(1);
    renderer.setSize(w, h, false);
    baseUniforms.uResolution.value.set(w, h);
    sizeBuffer(w, h, false);
    sizeTone(w, h);
    draw();

    // toBlob snapshots the bitmap synchronously (before the drawing buffer is
    // cleared at the next composite), so we can restore right after.
    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${def.id}-${w}x${h}-${Date.now()}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    }, "image/png");

    renderer.setPixelRatio(prevRatio);
    renderer.setSize(prevSize.x, prevSize.y, false);
    setResolutionUniform();
    dirty = true;
  }

  function onKey(e: KeyboardEvent) {
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === "INPUT" || target.tagName === "SELECT")) return;
    if (e.code === "Space") {
      settings.playing = !settings.playing;
      gui?.controllersRecursive().forEach((c) => c.updateDisplay());
      e.preventDefault();
    } else if (e.key === "h") {
      gui?.show(gui._hidden);
    } else if (e.key === "e") {
      exportPNG();
    } else if (e.key === "r") {
      randomSeed();
    } else if (e.key === "p") {
      randomPalette();
    } else if (e.key === "l") {
      randomLibraryPalette();
    } else if (e.key === "t") {
      setToneMode((tone.mode + 1) % Object.keys(TONE_MODES).length);
    }
  }

  // Boot. ?shader=<id> picks a shader, ?preset=<name> a preset, ?tone=<0-4> a tone mode, ?t=<seconds> freezes
  // time, ?ui=0 hides the panel (handy for screenshots).
  const fromHash = readHash();
  const search = new URLSearchParams(location.search);
  const shaderParam = search.get("shader");
  if (shaderParam && shaderParam !== fromHash?.shader) loadShader(shaderParam);
  else loadShader(fromHash?.shader ?? shaders[0].id, fromHash?.params);
  if (fromHash?.tone) Object.assign(tone, fromHash.tone);
  const toneParam = search.get("tone");
  if (toneParam !== null) setToneMode(Number(toneParam));
  syncTone();
  const frozen = search.get("t");
  if (frozen !== null) {
    baseUniforms.uTime.value = Number(frozen) || 0;
    settings.playing = false;
  }
  if (search.get("preset")) applyPresetByName(search.get("preset")!);
  if (search.get("ui") === "0") (gui as GUIType | null)?.hide();
  resize();
  window.addEventListener("resize", resize);
  window.addEventListener("keydown", onKey);

  // Dev-only: window.__bench(n) renders n frames, waits for the GPU each time,
  // and returns ms per frame at the current canvas size.
  if (process.env.NODE_ENV !== "production") {
    const w = window as unknown as { __bench?: (n: number) => number };
    w.__bench = (n: number) => {
      const gl = renderer.getContext();
      const px = new Uint8Array(4);
      draw();
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const t0 = performance.now();
      for (let i = 0; i < n; i++) {
        baseUniforms.uTime.value += 1 / 60;
        draw();
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      }
      return (performance.now() - t0) / n;
    };

    // Dev-only batch export (scripts/render-all.mjs): renders one variant at w×h
    // and returns the PNG as base64. palette "" keeps the preset's own colours.
    const r = window as unknown as {
      __renderVariant?: (o: {
        shader: string; preset: string; palette: string; tone: number; w: number; h: number; t?: number;
      }) => Promise<string>;
    };
    r.__renderVariant = async ({ shader, preset, palette, tone: mode, w, h, t = 4 }) => {
      settings.keepPalette = false;
      activePalette = null;
      if (def.id !== shader) loadShader(shader);
      applyPresetByName(preset);
      const p = PALETTES.find((x) => x.name === palette);
      if (p) applyPalette(p);
      setToneMode(mode);
      settings.playing = false;
      baseUniforms.uTime.value = t;
      renderer.setPixelRatio(1);
      renderer.setSize(w, h, false);
      baseUniforms.uResolution.value.set(w, h);
      sizeBuffer(w, h, false);
      sizeTone(w, h);
      draw();
      dirty = false;
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/png"));
      dirty = true;
      if (!blob) throw new Error("toBlob failed");
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(bin);
    };
  }

  let raf = 0;
  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min((now - last) / 1000, 0.1);
    last = now;
    if (settings.playing) {
      baseUniforms.uTime.value += dt;
      dirty = true;
    }
    if (dirty) {
      draw();
      dirty = false;
    }
    raf = requestAnimationFrame(loop);
  };
  raf = requestAnimationFrame(loop);

  return () => {
    cancelAnimationFrame(raf);
    window.clearTimeout(hashTimer);
    window.removeEventListener("resize", resize);
    window.removeEventListener("keydown", onKey);
    gui?.destroy();
    material?.dispose();
    bufferMaterial?.dispose();
    bufferTarget?.dispose();
    toneTarget.dispose();
    toneMaterial.dispose();
    geometry.dispose();
    renderer.dispose();
  };
}
