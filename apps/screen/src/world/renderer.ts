import { BOARD_SIZE, cellLabel } from "@wallgo/protocol";
import type { Graph } from "hephaestos-core/graph";
import { createBloom, createGpuTimer, createGrade } from "hephaestos-core/passes";
import { createShadowMap, shadowPcf, shadowPcss, snapOrthoLightMatrix } from "hephaestos-core/passes/shadow";
import type { SceneContext } from "hephaestos-core/shell";
import { additive, bindGroup, bufferFrom, groupLayout } from "hephaestos-core/utils";
import { hash, srgb } from "hephaestos-core/wgsl";
import { createNoiseTexture, noiseTexture } from "hephaestos-core/wgsl/noise-texture";
import { accentOf, buildDynamicBoard, buildStaticBoard, cellToWorld, FRAME_MID, FRAME_TOP, isAnimating, STAGE_BASE, STAGE_HALF, type BoardState } from "./board.ts";
import { BRICK_FLOATS, brickIndices, packBricks, type Vec3 } from "./bricks.ts";
import { createCamera, FAR, NEAR, placeMarker } from "./camera.ts";
import { BLADE_FLOATS, buildGarden, LEAF_FLOATS, WATER_LEVEL } from "./garden.ts";
import { createLens } from "./lens.ts";
import type sceneFile from "./scene.json";
import brickCode from "./shaders/brick.wgsl?raw";
import flyerCode from "./shaders/flyers.wgsl?raw";
import groundCode from "./shaders/ground.wgsl?raw";
import plantCode from "./shaders/plants.wgsl?raw";
import sceneCode from "./shaders/scene.wgsl?raw";

export const steps = ["Shadows", "Board", "Garden", "Air", "Focus", "Bloom"] as const;
const HDR: GPUTextureFormat = "rgba16float";
const DEPTH: GPUTextureFormat = "depth32float";
const SHADOW_RADIUS = 14;
const BUTTERFLIES = 18;
const MOTES = 260;
const LAMPS = 4;

/** `writeFrame` packs the same order. */
const FRAME_FLOATS = 88;
const frameCode = /* wgsl */ `
struct Frame {
  viewProj: mat4x4f,
  lightViewProj: mat4x4f,
  eye: vec4f, // position, time
  rayX: vec4f, // see rays in camera.ts; w: depth projection scale
  rayY: vec4f, // w: near plane
  rayZ: vec4f,
  sun: vec4f, // direction to the sun, intensity
  accent: vec4f, // sRGB, pulse
  light: vec4f, // ambient, rim, shadow texel in world units, wind
  air: vec4f, // haze, shafts, occlusion, widest blur radius in screen heights
  focus: vec4f, // nearest and farthest sharp view depth
  size: vec4f, // pixels
  lamps: array<vec4f, ${LAMPS}>, // position, strength
}
@group(0) @binding(0) var<uniform> u: Frame;
fn viewDepth(z: f32) -> f32 { return u.rayX.w * u.rayY.w / (z + u.rayX.w); }
fn viewPosition(uv: vec2f, depth: f32) -> vec3f {
  return u.eye.xyz + depth * (u.rayX.xyz * (uv.x * 2.0 - 1.0) + u.rayY.xyz * (1.0 - uv.y * 2.0) + u.rayZ.xyz);
}
`;

const floats = (sizes: number[], stepMode: GPUVertexStepMode): GPUVertexBufferLayout => {
  let offset = 0;
  const attributes = sizes.map((n, shaderLocation) => {
    const attribute = { shaderLocation, offset, format: `float32x${n}` as GPUVertexFormat };
    offset += 4 * n;
    return attribute;
  });
  return { arrayStride: offset, stepMode, attributes };
};

export type World = { board: BoardState };

export function renderWorld(ctx: SceneContext, world: World, graph: Graph, markers: HTMLElement | null) {
  const { device, context, shader, own } = ctx;
  const settings = graph.settings as typeof sceneFile.settings;
  const enabled = (step: (typeof steps)[number]) => graph.isEnabled(step);
  // Half the bandwidth of rgba16float, which counts at 4K with 4x MSAA.
  const sceneFormat: GPUTextureFormat = device.features.has("rg11b10ufloat-renderable") ? "rg11b10ufloat" : HDR;
  const shadow = createShadowMap(device, { size: 4096 });
  const bloom = createBloom(device, { levels: 6 });
  const grade = createGrade(device, { format: ctx.format, tonemap: "agx" });
  const timer = location.search.includes("debug") ? createGpuTimer(device) : undefined;
  if (timer) ctx.setPassTimings(timer.timings);
  const setup = device.createCommandEncoder();
  const noise = createNoiseTexture(device, setup);
  device.queue.submit([setup.finish()]);

  const frame = new Float32Array(FRAME_FLOATS);
  const uniform = bufferFrom(device, frame, GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST);
  const lens = createLens(device, frameCode, uniform, shadow);
  const stages = GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT;
  const frameLayout = groupLayout(device, ["uniform"], stages);
  const sceneLayout = groupLayout(device, ["depth", "compare", "nearest", "tex", "sampler"], stages);
  const frameGroup = bindGroup(device, frameLayout, [uniform]);
  const sceneGroup = bindGroup(device, sceneLayout, [shadow.view, shadow.compareSampler, shadow.depthSampler, noise.view, noise.sampler]);

  const shared = `${hash}${srgb}${noiseTexture}${shadowPcf}${shadowPcss}${frameCode}const WATER_LEVEL = ${WATER_LEVEL};\n${sceneCode}`;
  const bricks = { module: shader(shared + brickCode, "Bricks"), buffers: [floats([4, 4, 4, 4, 4], "instance")] };
  const ground = { module: shader(shared + groundCode, "Ground"), buffers: [floats([3, 3, 2], "vertex")] };
  const plants = shader(shared + plantCode, "Plants");
  const blades = { module: plants, buffers: [floats([4, 4], "instance")] };
  const leaves = { module: plants, buffers: [floats([4, 4, 4, 4], "instance")] };
  const flyers = { module: shader(shared + flyerCode, "Flyers"), buffers: [] };

  const sceneLayouts = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, sceneLayout] });
  const casterLayout = device.createBindGroupLayout({ entries: [
    { binding: 3, visibility: stages, texture: {} }, { binding: 4, visibility: stages, sampler: {} },
  ] });
  const casterLayouts = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, casterLayout] });
  type Source = { module: GPUShaderModule; buffers: GPUVertexBufferLayout[] };
  type Look = { vs?: string; fs?: string; strip?: boolean; cull?: boolean; blend?: GPUBlendState; write?: boolean };
  const alphaBlend: GPUBlendState = {
    color: { srcFactor: "src-alpha", dstFactor: "one-minus-src-alpha" },
    alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
  };
  const scenePipe = ({ module, buffers }: Source, { vs = "vs", fs = "fs", strip, cull, blend, write = true }: Look = {}) => device.createRenderPipeline({
    label: vs,
    layout: sceneLayouts,
    vertex: { module, entryPoint: vs, buffers },
    fragment: { module, entryPoint: fs, targets: [{ format: sceneFormat, blend }] },
    primitive: { topology: strip ? "triangle-strip" : "triangle-list", cullMode: cull ? "back" : "none" },
    depthStencil: { format: DEPTH, depthWriteEnabled: write, depthCompare: "less" },
    multisample: { count: 4 },
  });
  const casterPipe = ({ module, buffers }: Source, entryPoint: string, strip = false) => device.createRenderPipeline({
    label: entryPoint,
    // Leaves read the wind noise, so casters need every scene resource except the shadow map itself.
    layout: casterLayouts,
    vertex: { module, entryPoint, buffers },
    primitive: { topology: strip ? "triangle-strip" : "triangle-list" },
    depthStencil: { format: shadow.format, depthWriteEnabled: true, depthCompare: "less", depthBias: 2, depthBiasSlopeScale: 2 },
  });
  const casterGroup = device.createBindGroup({ layout: casterLayout, entries: [{ binding: 3, resource: noise.view }, { binding: 4, resource: noise.sampler }] });

  const pipes = {
    bricks: scenePipe(bricks, { cull: true }),
    glass: scenePipe(bricks, { cull: true, blend: alphaBlend, write: false }),
    ground: scenePipe(ground),
    water: scenePipe(ground, { vs: "waterVS", fs: "waterFS", blend: alphaBlend }),
    blades: scenePipe(blades, { vs: "bladeVS", strip: true }),
    leaves: scenePipe(leaves, { vs: "leafVS", strip: true }),
    butterflies: scenePipe(flyers, { vs: "butterflyVS", fs: "butterflyFS", strip: true }),
    motes: scenePipe(flyers, { vs: "moteVS", fs: "moteFS", strip: true, blend: additive, write: false }),
    brickCasters: casterPipe(bricks, "shadowVS"),
    leafCasters: casterPipe(leaves, "leafShadowVS", true),
  };

  const { VERTEX, INDEX, COPY_DST } = GPUBufferUsage;
  const instances = (data: Float32Array<ArrayBuffer>, size: number) => ({ buffer: bufferFrom(device, data, VERTEX), count: data.length / size });
  const garden = buildGarden();
  const still = {
    indices: bufferFrom(device, brickIndices(), INDEX),
    groundIndices: bufferFrom(device, garden.ground.indices, INDEX),
    ground: bufferFrom(device, garden.ground.vertices, VERTEX),
  };
  const brickIndexCount = brickIndices().length;
  const castle = instances(packBricks(buildStaticBoard()), BRICK_FLOATS);
  const cottage = instances(packBricks(garden.bricks), BRICK_FLOATS);
  const bladeList = instances(garden.blades, BLADE_FLOATS);
  const leafList = instances(garden.leaves, LEAF_FLOATS);
  const groundIndexCount = garden.ground.indices.length;

  let dynamicBricks: GPUBuffer | undefined;
  let dynamicCount = 0;
  let casterCount = 0;
  let lamps: Vec3[] = [];
  /** Inputs of the current dynamic bricks. Empty while a piece still moves, which forces a rebuild. */
  let built: unknown[] = [];

  const camera = createCamera({ half: STAGE_HALF, base: STAGE_BASE, height: 1.1, margin: 0.8, pitch: (41 * Math.PI) / 180 });
  camera.attachPointer(ctx.canvas, ctx.signal);
  const labels = markers ? createLabels(markers) : [];
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const accent = [...accentOf(world.board)];
  const targets: GPUTexture[] = [];
  let hdrView: GPUTextureView;
  let spareViews: [GPUTextureView, GPUTextureView];
  let msaaView: GPUTextureView;
  let depthView: GPUTextureView;
  let width = 1;
  let height = 1;

  own(() => {
    for (const { node } of labels) node.remove();
    const buffers = [...Object.values(still), castle.buffer, cottage.buffer, bladeList.buffer, leafList.buffer, dynamicBricks];
    for (const item of [...targets, ...buffers, shadow, lens, noise, bloom, grade, timer, uniform]) item?.destroy();
  });

  function resize(w: number, h: number) {
    for (const texture of targets) texture.destroy();
    targets.length = 0;
    const target = (format: GPUTextureFormat, sampleCount: number, read: boolean) => {
      const usage = GPUTextureUsage.RENDER_ATTACHMENT | (read ? GPUTextureUsage.TEXTURE_BINDING : 0);
      const texture = device.createTexture({ size: [w, h], format, sampleCount, usage });
      targets.push(texture);
      return texture.createView();
    };
    hdrView = target(sceneFormat, 1, true);
    spareViews = [target(HDR, 1, true), target(HDR, 1, true)];
    msaaView = target(sceneFormat, 4, false);
    depthView = target(DEPTH, 4, true);
    [width, height] = [w, h];
    lens.resize(depthView, hdrView, w, h);
    bloom.resize(w, h);
    grade.resize(w, h);
  }

  function rebuild(now: number) {
    const inputs = [world.board, reduced.matches, settings.board.wallGlow, settings.board.territoryGlow];
    if (inputs.every((value, i) => value === built[i])) return;
    built = !reduced.matches && isAnimating(world.board, now) ? [] : inputs;
    const next = buildDynamicBoard(world.board, now, reduced.matches, settings.board);
    ({ casters: casterCount, lamps } = next);
    dynamicCount = next.bricks.length;
    if (!dynamicCount) return;
    const data = packBricks(next.bricks);
    if (!dynamicBricks || dynamicBricks.size < data.byteLength) {
      dynamicBricks?.destroy();
      dynamicBricks = bufferFrom(device, data, VERTEX | COPY_DST);
    } else device.queue.writeBuffer(dynamicBricks, 0, data);
  }

  function writeFrame(dt: number, time: number) {
    const { sun, lighting, air } = settings;
    const [azimuth, elevation] = [(sun.azimuth * Math.PI) / 180, (sun.elevation * Math.PI) / 180];
    const toSun: Vec3 = [Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation)];
    const { viewProj, eye, rays, focus } = camera.frame(width, height);
    const ease = reduced.matches ? 1 : 1 - Math.exp(-4 * dt);
    accentOf(world.board).forEach((v, i) => { accent[i]! += (v - accent[i]!) * ease; });
    const pulse = reduced.matches ? 1 : 1 + 0.4 * Math.sin(time * 3.2);
    frame.set(viewProj, 0);
    frame.set(snapOrthoLightMatrix([-toSun[0], -toSun[1], -toSun[2]], [0, 0, 0], SHADOW_RADIUS, shadow.size), 16);
    frame.set([
      ...eye, time,
      ...rays.x, FAR / (NEAR - FAR),
      ...rays.y, NEAR,
      ...rays.z, 0,
      ...toSun, sun.intensity,
      ...accent, pulse,
      lighting.ambient, lighting.rim, (2 * SHADOW_RADIUS) / shadow.size, settings.garden.wind,
      air.haze, air.shafts, air.occlusion, air.blur,
      ...focus, 0, 0,
      width, height, 0, 0,
      ...Array.from({ length: LAMPS }, (_, i) => (lamps[i] ? [...lamps[i], lighting.lamps] : [0, 0, 0, 0])).flat(),
    ], 32);
    device.queue.writeBuffer(uniform, 0, frame);
  }

  type List = { buffer: GPUBuffer; count: number };
  function drawBricks(pass: GPURenderPassEncoder, { buffer, count }: List, first = 0) {
    pass.setVertexBuffer(0, buffer);
    pass.setIndexBuffer(still.indices, "uint16");
    if (count) pass.drawIndexed(brickIndexCount, count, 0, 0, first);
  }
  function drawStrips(pass: GPURenderPassEncoder, { buffer, count }: List, vertices: number) {
    pass.setVertexBuffer(0, buffer);
    pass.draw(vertices, count);
  }
  function drawGround(pass: GPURenderPassEncoder) {
    pass.setVertexBuffer(0, still.ground);
    pass.setIndexBuffer(still.groundIndices, "uint32");
    pass.drawIndexed(groundIndexCount);
  }

  function drawShadows(pass: GPURenderPassEncoder) {
    if (!enabled("Shadows")) return;
    pass.setBindGroup(0, frameGroup);
    pass.setBindGroup(1, casterGroup);
    pass.setPipeline(pipes.brickCasters);
    drawBricks(pass, castle);
    if (dynamicBricks) drawBricks(pass, { buffer: dynamicBricks, count: casterCount });
    if (!enabled("Garden")) return;
    drawBricks(pass, cottage);
    pass.setPipeline(pipes.leafCasters);
    drawStrips(pass, leafList, 4);
  }

  /** Opaque first, roughly front to back, then the blended layers. */
  function drawScene(pass: GPURenderPassEncoder) {
    pass.setBindGroup(0, frameGroup);
    pass.setBindGroup(1, sceneGroup);
    const [board, plantsOn] = [enabled("Board"), enabled("Garden")];
    pass.setPipeline(pipes.bricks);
    if (board && dynamicBricks) drawBricks(pass, { buffer: dynamicBricks, count: casterCount });
    if (board) drawBricks(pass, castle);
    if (plantsOn) {
      drawBricks(pass, cottage);
      pass.setPipeline(pipes.leaves);
      drawStrips(pass, leafList, 4);
      pass.setPipeline(pipes.blades);
      drawStrips(pass, bladeList, 7);
      pass.setPipeline(pipes.butterflies);
      pass.draw(4, 2 * BUTTERFLIES);
      pass.setPipeline(pipes.ground);
      drawGround(pass);
      pass.setPipeline(pipes.water);
      drawGround(pass);
    }
    if (board && dynamicBricks) {
      pass.setPipeline(pipes.glass);
      drawBricks(pass, { buffer: dynamicBricks, count: dynamicCount - casterCount }, casterCount);
    }
    if (plantsOn) {
      pass.setPipeline(pipes.motes);
      pass.draw(4, MOTES);
    }
  }

  function draw(dt: number, elapsed: number) {
    const time = reduced.matches ? 0 : elapsed % 600;
    camera.step(dt, reduced.matches, !world.board.view);
    rebuild(performance.now());
    writeFrame(dt, time);
    for (const { node, point } of labels) {
      const { x, y } = camera.project(...point, width, height);
      placeMarker(node, x, y);
    }
    Object.assign(bloom.settings, settings.bloom);
    Object.assign(grade.settings, settings.grade);

    const encoder = device.createCommandEncoder();
    const measure = (name: string, fn: () => void) => (timer ? timer.measure(encoder, name, fn) : fn());
    let image = hdrView;

    measure("Shadows", () => shadow.encode(encoder, drawShadows, undefined));
    measure("Scene", () => {
      const pass = encoder.beginRenderPass({
        colorAttachments: [{ view: msaaView, resolveTarget: hdrView, clearValue: [0.5, 0.55, 0.55, 1], loadOp: "clear", storeOp: "discard" }],
        depthStencilAttachment: { view: depthView, depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "store" },
      });
      drawScene(pass);
      pass.end();
    });
    if (enabled("Air")) measure("Air", () => { image = lens.air(encoder); });
    if (enabled("Air") && enabled("Focus")) {
      measure("Focus", () => lens.focus(encoder, spareViews[0]));
      image = spareViews[0];
    }
    if (enabled("Bloom")) {
      measure("Bloom", () => bloom.encode(encoder, image, spareViews[1]));
      image = spareViews[1];
    }
    measure("Grade", () => grade.encode(encoder, image, context.getCurrentTexture().createView(), time));

    timer?.resolve(encoder);
    device.queue.submit([encoder.finish()]);
    timer?.read();
  }

  return { resize, draw };
}

/** Column letters on the south beam, row numbers on the west beam. */
function createLabels(markers: HTMLElement) {
  return Array.from({ length: BOARD_SIZE }, (_, i) => {
    const [offset] = cellToWorld({ r: i, c: i });
    const [column, row] = cellLabel({ r: i, c: i });
    return [
      { text: column!, point: [offset, FRAME_TOP, FRAME_MID] as const },
      { text: row!, point: [-FRAME_MID, FRAME_TOP, offset] as const },
    ];
  }).flat().map(({ text, point }) => {
    const node = document.createElement("span");
    node.className = "coord";
    node.textContent = text;
    markers.append(node);
    return { node, point };
  });
}
