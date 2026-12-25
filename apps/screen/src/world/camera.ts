type Pose = { yaw: number; pitch: number; zoom: number };
export type CameraOptions = Partial<Pose> & {
  /** Half width, bottom and top of the box around the origin that zoom 1 keeps in frame. */
  half?: number;
  base?: number;
  height?: number;
  margin?: number;
  damp?: number;
};

export const PITCH_LIMITS = [0.45, 1.4] as const;
export const ZOOM_LIMITS = [0.6, 2.2] as const;
const TAN_Y = Math.tan((32 * Math.PI) / 360);
export const NEAR = 0.5;
export const FAR = 200;
/** Lens shift up, in clip units: perspective makes the near half of the board taller. */
const SHIFT = 0.1;
const DRIFT_YAW = 0.35;
const DRIFT_SPEED = 0.22;

const clamp = (v: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, v));

/** Damped perspective orbit camera around the origin: Y-up, right-handed, clip z in 0..1. */
export function createCamera(options: CameraOptions = {}) {
  const { half = 4.4, base = 0, height = 0.6, margin = 0.9, damp = 10 } = options;
  const home: Pose = { yaw: options.yaw ?? 0, pitch: options.pitch ?? (48 * Math.PI) / 180, zoom: options.zoom ?? 1 };
  const now = { ...home };
  const target = { ...home };
  let drift = 0;
  let driftTime = 0;

  function setTarget(next: Partial<Pose>) {
    Object.assign(target, next);
    target.pitch = clamp(target.pitch, PITCH_LIMITS);
    target.zoom = clamp(target.zoom, ZOOM_LIMITS);
  }

  const reset = () => setTarget({ ...home, yaw: home.yaw + Math.round((target.yaw - home.yaw) / (2 * Math.PI)) * 2 * Math.PI });

  function attachPointer(el: HTMLElement, signal: AbortSignal) {
    el.style.touchAction = "none";
    el.addEventListener("pointerdown", (e) => {
      if (e.button === 0) el.setPointerCapture(e.pointerId);
    }, { signal });
    el.addEventListener("pointermove", (e) => {
      if (!el.hasPointerCapture(e.pointerId)) return;
      const k = 4 / Math.max(1, el.clientHeight);
      setTarget({ yaw: target.yaw - k * e.movementX, pitch: target.pitch + 0.5 * k * e.movementY });
    }, { signal });
    el.addEventListener("wheel", (e) => {
      e.preventDefault();
      setTarget({ zoom: target.zoom * Math.exp(-0.001 * e.deltaY) });
    }, { signal, passive: false });
    el.addEventListener("dblclick", reset, { signal });
  }

  /** `idle` fades in a slow yaw drift. Reduced motion snaps to the target and removes the drift. */
  function step(dt: number, reducedMotion = false, idle = false) {
    const ease = (rate: number) => (reducedMotion ? 1 : 1 - Math.exp(-rate * Math.max(0, dt)));
    const k = ease(damp);
    now.yaw += (target.yaw - now.yaw) * k;
    now.pitch += (target.pitch - now.pitch) * k;
    now.zoom += (target.zoom - now.zoom) * k;
    drift += ((idle && !reducedMotion ? 1 : 0) - drift) * ease(1.5);
    driftTime += dt * drift;
  }

  /** Column-major view-projection and eye position. The distance fits the box at any yaw and aspect. */
  function frame(width: number, viewHeight: number) {
    const aspect = Math.max(1, width) / Math.max(1, viewHeight);
    const yaw = now.yaw + DRIFT_YAW * drift * Math.sin(driftTime * DRIFT_SPEED);
    const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(now.pitch), Math.sin(now.pitch)];
    const right = [cy, 0, -sy] as const;
    const up = [-sy * sp, cp, -cy * sp] as const;
    const back = [sy * cp, sp, cy * cp] as const;
    const fy = 1 / TAN_Y;
    const fx = fy / aspect;

    let fit = 0;
    for (const x of [-half, half]) for (const y of [base, height]) for (const z of [-half, half]) {
      const px = Math.abs(right[0] * x + right[2] * z) * fx;
      const py = (up[0] * x + up[1] * y + up[2] * z) * fy;
      const spread = Math.max(px / margin, py / (margin - SHIFT), -py / (margin + SHIFT));
      fit = Math.max(fit, spread + back[0] * x + back[1] * y + back[2] * z);
    }
    const dist = fit / now.zoom;
    const reach = (Math.abs(back[0]) + Math.abs(back[2])) * half + back[1] * height;
    const a = FAR / (NEAR - FAR);
    return {
      viewProj: new Float32Array([
        fx * right[0], fy * up[0] - SHIFT * back[0], a * back[0], -back[0],
        fx * right[1], fy * up[1] - SHIFT * back[1], a * back[1], -back[1],
        fx * right[2], fy * up[2] - SHIFT * back[2], a * back[2], -back[2],
        0, SHIFT * dist, a * (NEAR - dist), dist,
      ]),
      eye: [back[0] * dist, back[1] * dist, back[2] * dist] as const,
      /** World ray for a view depth of 1: `x * ndc.x + y * ndc.y + z`. */
      rays: {
        x: right.map((v) => v / fx),
        y: up.map((v) => v / fy),
        z: back.map((v, i) => -v - (SHIFT * up[i]!) / fy),
      },
      /** View depths that contain the box. */
      focus: [dist - reach, dist + reach] as const,
    };
  }

  /** World point to normalized 0..1 screen coordinates, y down. */
  function project(x: number, y: number, z: number, width: number, viewHeight: number): { x: number; y: number } {
    const m = frame(width, viewHeight).viewProj;
    const row = (i: number) => m[i]! * x + m[i + 4]! * y + m[i + 8]! * z + m[i + 12]!;
    const w = row(3);
    return { x: 0.5 + (0.5 * row(0)) / w, y: 0.5 - (0.5 * row(1)) / w };
  }

  return { setTarget, reset, attachPointer, step, frame, project, state: (): Pose => ({ ...now }) };
}

/** Centers a DOM marker inside `#markers` (`container-type: size`) using normalized 0..1 coordinates. */
export function placeMarker(node: HTMLElement, x: number, y: number): void {
  node.style.position = "absolute";
  node.style.transform = `translate(${(100 * x).toFixed(3)}cqw, ${(100 * y).toFixed(3)}cqh) translate(-50%, -50%)`;
}
