// Batch export, flat folder: for every preset of the chosen shaders, its own
// colours in every tone mode, then every library palette in colour.
//
//   node scripts/render-all.mjs [--size 1920x1080] [--out exports] [--jobs 3] [--shaders id,id] [--prune]
//
// Needs `pnpm dev` running on :3000 and playwright-core (PLAYWRIGHT_CORE=/path or
// the copy found under ~/.npm/_npx). Uses the dev-only window.__renderVariant hook.
// Existing files are never overwritten (skipped), so a stopped run can be resumed;
// delete a file to render it again.
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const [W, H] = arg("size", "3840x2160").split("x").map(Number);
const OUT = resolve(root, arg("out", "exports"));
const JOBS = Number(arg("jobs", "3"));
const URL_BASE = arg("url", "http://localhost:3000");
const SHADERS = arg("shaders", "streak-plume,aurora-curtains,eclipse-halo,silk-dunes,ribbon-flow,prism-rays").split(",");

// The tone modes ignore most of the palette (they keep its lightness), so they
// are only rendered for the preset's own colours; library palettes get colour only.
const TONES = ["couleur", "noir-et-blanc", "full-noir", "full-blanc", "encre"];
const FORMAT = `${W >= H ? "desktop" : "mobile"}-${W}x${H}`;

function findPlaywright() {
  if (process.env.PLAYWRIGHT_CORE) return process.env.PLAYWRIGHT_CORE;
  const npx = join(homedir(), ".npm/_npx");
  for (const d of readdirSync(npx)) {
    const p = join(npx, d, "node_modules/playwright-core");
    if (existsSync(p)) return p;
  }
  throw new Error("playwright-core not found");
}
const { chromium } = createRequire(import.meta.url)(findPlaywright());

// Read names and colours straight from the sources so the list follows the code.
const palettes = [...readFileSync(join(root, "src/shaders/palettes.data.ts"), "utf8")
  .matchAll(/name: "([^"]+)", family: "([^"]+)", colors: \[([^\]]+)\]/g)]
  .map((m) => ({ name: m[1], family: m[2], colors: m[3].match(/#[0-9a-f]{6}/gi) }));

function shaderInfo(id) {
  const src = readFileSync(join(root, "src/shaders", id, "index.ts"), "utf8");
  const name = src.match(/\n  name: "([^"]+)"/)[1];
  const block = src.slice(src.indexOf("presets: {"));
  const heads = [...block.matchAll(/^ {4}(?:"([^"]+)"|([A-Za-z]\w*)): \{/gm)];
  const presets = heads.map((m, i) => {
    const body = block.slice(m.index, heads[i + 1]?.index);
    const ref = body.match(/palette\("([^"]+)"\)/);
    const colors = ref
      ? palettes.find((p) => p.name === ref[1]).colors
      : [0, 1, 2, 3, 4].map((k) => body.match(new RegExp(`color${k}: "(#[0-9a-f]{6})"`, "i"))?.[1]);
    return { name: m[1] ?? m[2], colors };
  });
  return { id, name, presets };
}

// A library palette whose stops all sit within ~20/255 of the preset's own colours
// renders the same image as 00-original: skip it.
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const samePalette = (a, b) => a.every((h, i) => h && rgb(h).every((v, j) => Math.abs(v - rgb(b[i])[j]) <= 20));

const slug = (s) => s.toLowerCase().replace(/&/g, "et").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
// Flat folder, one unique, sortable name per image:
//   <format>_<shader>_<preset>_<NN-palette>_<mode>.png   (00-original = preset colours)
const jobs = [];
const expected = new Set();
mkdirSync(OUT, { recursive: true });
for (const id of SHADERS) {
  const s = shaderInfo(id);
  for (const preset of s.presets) {
    const colours = [{ name: "", tag: "00-original", tones: [0, 1, 2, 3, 4] },
      ...palettes.map((p, i) => ({ ...p, tag: `${String(i + 1).padStart(2, "0")}-${slug(p.name)}`, tones: [0] }))
        .filter((p) => !samePalette(preset.colors, p.colors))];
    for (const c of colours) {
      for (const mode of c.tones) {
        const file = join(OUT, [FORMAT, slug(s.name), slug(preset.name), c.tag, TONES[mode]].join("_") + ".png");
        expected.add(file);
        if (!existsSync(file)) jobs.push({ shader: id, preset: preset.name, palette: c.name, tone: mode, file });
      }
    }
  }
}
// --prune deletes this format's files for these shaders that the rules above no longer produce.
if (process.argv.includes("--prune")) {
  const prefixes = SHADERS.map((id) => `${FORMAT}_${slug(shaderInfo(id).name)}_`);
  const stale = readdirSync(OUT).filter((f) => f.endsWith(".png") && prefixes.some((p) => f.startsWith(p)))
    .map((f) => join(OUT, f)).filter((f) => !expected.has(f));
  stale.forEach((f) => { unlinkSync(f); console.log("removed", f.slice(OUT.length + 1)); });
}
const LIMIT = Number(arg("limit", "0"));
if (LIMIT) jobs.splice(LIMIT);
console.log(`${jobs.length} images to render at ${W}x${H} -> ${OUT}`);
if (!jobs.length) process.exit(0);

const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"],
});
let done = 0;
const t0 = Date.now();

async function worker(list) {
  const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
  page.on("pageerror", (e) => console.error("pageerror:", e.message));
  await page.goto(`${URL_BASE}/?ui=0&t=4&shader=${list[0].shader}`, { waitUntil: "load" });
  await page.waitForFunction(() => typeof window.__renderVariant === "function", null, { timeout: 60000 });
  for (const job of list) {
    const b64 = await page.evaluate((o) => window.__renderVariant(o), {
      shader: job.shader, preset: job.preset, palette: job.palette, tone: job.tone, w: W, h: H,
    });
    writeFileSync(job.file, Buffer.from(b64, "base64"));
    done++;
    if (done % 50 === 0 || done === jobs.length) {
      const s = (Date.now() - t0) / 1000;
      const eta = (s / done) * (jobs.length - done);
      console.log(`${done}/${jobs.length}  ${(s / done).toFixed(2)} s/img  ETA ${Math.round(eta / 60)} min`);
    }
  }
  await page.close();
}

// Split by shader so each page compiles each shader once.
const byShader = SHADERS.map((id) => jobs.filter((j) => j.shader === id)).filter((l) => l.length);
const chunks = Array.from({ length: Math.min(JOBS, jobs.length) }, () => []);
byShader.flat().forEach((j, i) => chunks[Math.floor((i * chunks.length) / jobs.length)].push(j));
await Promise.all(chunks.filter((c) => c.length).map(worker));
await browser.close();
console.log(`done in ${Math.round((Date.now() - t0) / 1000)} s`);
