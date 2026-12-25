import { createCamera, PITCH_LIMITS, ZOOM_LIMITS } from "./camera.ts";

const approx = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;
const need = (ok: boolean, msg: string) => { if (!ok) throw new Error(msg); };

const cam = createCamera();
const center = cam.project(0, 0, 0, 1920, 1080);
need(approx(center.x, 0.5) && approx(center.y, 0.5, 0.06), `origin near (0.5, 0.5), got (${center.x}, ${center.y})`);
need(cam.project(1, 0, 0, 1920, 1080).x > 0.5, "+X (east) projects right");
need(cam.project(0, 1, 0, 1920, 1080).y < center.y, "+Y projects up");
need(cam.project(0, 0, -1, 1920, 1080).y < center.y, "-Z (north) projects up");

for (const [w, h] of [[1920, 1080], [1024, 768], [800, 800], [390, 844]] as const) {
  for (const yaw of [0, 0.6, Math.PI / 4, 2]) {
    const view = createCamera({ yaw });
    const spans: number[] = [];
    for (const x of [-4.4, 4.4]) for (const y of [0, 0.6]) for (const z of [-4.4, 4.4]) {
      const p = view.project(x, y, z, w, h);
      need(p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1, `corner outside the frame at ${w}x${h}, yaw ${yaw}`);
      spans.push(Math.abs(p.x - 0.5), Math.abs(p.y - 0.5));
      const m = view.frame(w, h).viewProj;
      const row = (i: number) => m[i]! * x + m[i + 4]! * y + m[i + 8]! * z + m[i + 12]!;
      need(row(2) / row(3) > 0 && row(2) / row(3) < 1, "clip z stays in 0..1");
    }
    need(approx(Math.max(...spans), 0.45, 1e-4), "the board fills the frame up to the margin");
  }
}

cam.setTarget({ yaw: 1, zoom: 2 });
cam.step(0.05);
need(cam.state().yaw > 0 && cam.state().yaw < 1, "step() damps");
cam.step(0.05, true);
need(approx(cam.state().yaw, 1) && approx(cam.state().zoom, 2), "reduced motion snaps");

for (const [value, i] of [[-99, 0], [99, 1]] as const) {
  cam.setTarget({ pitch: value, zoom: value });
  cam.step(0, true);
  need(approx(cam.state().pitch, PITCH_LIMITS[i]) && approx(cam.state().zoom, ZOOM_LIMITS[i]), "pitch and zoom clamp");
}

cam.setTarget({ yaw: 2 * Math.PI + 0.5 });
cam.reset();
cam.step(0, true);
const home = createCamera().state();
need(approx(cam.state().yaw, 2 * Math.PI) && approx(cam.state().pitch, home.pitch) && approx(cam.state().zoom, 1), "reset() takes the short way home");

const driftX = (reduced: boolean) => {
  const idle = createCamera();
  for (let i = 0; i < 120; i++) idle.step(1 / 30, reduced, true);
  return idle.project(0, 0, 4, 1920, 1080).x;
};
need(!approx(driftX(false), 0.5, 1e-3), "the lobby camera drifts");
need(approx(driftX(true), 0.5), "reduced motion removes the drift");
