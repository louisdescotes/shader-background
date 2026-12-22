import { auroraCurtains } from "./aurora-curtains";
import { causticFloor } from "./caustic-floor";
import { eclipseHalo } from "./eclipse-halo";
import { guilloche } from "./guilloche";
import { kineticGrating } from "./kinetic-grating";
import { prismRays } from "./prism-rays";
import { rasterRelief } from "./raster-relief";
import { ribbonFlow } from "./ribbon-flow";
import { risoPrint } from "./riso-print";
import { schlieren } from "./schlieren";
import { schotter } from "./schotter";
import { silkDunes } from "./silk-dunes";
import { sonagraph } from "./sonagraph";
import { streakPlume } from "./streak-plume";
import type { ShaderDef } from "./types";

/** Every shader shown in the studio. Add new ones here. */
export const shaders: ShaderDef[] = [
  streakPlume,
  auroraCurtains,
  eclipseHalo,
  silkDunes,
  ribbonFlow,
  prismRays,
  guilloche,
  kineticGrating,
  causticFloor,
  rasterRelief,
  sonagraph,
  schlieren,
  risoPrint,
  schotter,
];

export function getShader(id: string | null | undefined): ShaderDef {
  return shaders.find((s) => s.id === id) ?? shaders[0];
}
