import { configure, type ControlSchema } from "hephaestos-core/debug";

const range = (min: number, max: number, step = 0.001): ControlSchema => ({ type: "number", min, max, step });
const folder = (controls: Record<string, ControlSchema>): ControlSchema => ({ type: "folder", controls });

export default configure({
  title: "Stage",
  schema: {
    sun: folder({ azimuth: range(-180, 180, 1), elevation: range(15, 85, 1), intensity: range(0, 8, 0.01) }),
    lighting: folder({ ambient: range(0, 2, 0.01), rim: range(0, 2, 0.01), lamps: range(0, 4, 0.01) }),
    board: folder({ wallGlow: range(0, 2, 0.01), territoryGlow: range(0, 1, 0.01) }),
    garden: folder({ wind: range(0, 3, 0.01) }),
    air: folder({ haze: range(0, 0.2), shafts: range(0, 0.5), occlusion: range(0, 1, 0.01), blur: range(0, 0.03, 0.0005) }),
    bloom: folder({ intensity: range(0, 1), threshold: range(0, 4), knee: range(0, 1), radius: range(0, 3) }),
    grade: folder({ exposure: range(0, 3), saturation: range(0, 2), contrast: range(0.5, 2), vignette: range(0, 1), grain: range(0, 0.1) }),
  },
});
