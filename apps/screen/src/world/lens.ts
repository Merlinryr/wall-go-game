import type { ShadowMap } from "hephaestos-core/passes/shadow";
import { bindGroup, fullscreenPass, fullscreenPipeline, groupLayout } from "hephaestos-core/utils";
import airCode from "./shaders/air.wgsl?raw";
import dofCode from "./shaders/dof.wgsl?raw";
import occlusionCode from "./shaders/occlusion.wgsl?raw";
import softenCode from "./shaders/soften.wgsl?raw";

const HDR: GPUTextureFormat = "rgba16float";

/** Occlusion, haze, sun shafts and depth of field. All of them read the multisampled depth. */
export function createLens(device: GPUDevice, frameCode: string, uniform: GPUBuffer, shadow: ShadowMap) {
  const depth: GPUBindGroupLayoutEntry = { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth", multisampled: true } };
  const occlusionLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} }, depth,
    { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: "depth" } },
    { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: "comparison" } },
  ] });
  const airLayout = device.createBindGroupLayout({ entries: [
    { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: {} }, depth,
    { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: {} }, { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
  ] });
  const softenLayout = groupLayout(device, ["tex"]);
  const dofLayout = groupLayout(device, ["uniform", "tex", "tex", "sampler"]);
  const targets = [{ format: HDR }];
  const occlusionPipe = fullscreenPipeline(device, occlusionLayout, frameCode + occlusionCode, targets);
  const softenPipe = fullscreenPipeline(device, softenLayout, softenCode, targets);
  const airPipe = fullscreenPipeline(device, airLayout, frameCode + airCode, targets);
  const gatherPipe = fullscreenPipeline(device, dofLayout, frameCode + dofCode, targets, "gather");
  const combinePipe = fullscreenPipeline(device, dofLayout, frameCode + dofCode, targets, "combine");
  const linear = device.createSampler({ magFilter: "linear", minFilter: "linear" });
  let textures: GPUTexture[] = [];
  let bound: ReturnType<typeof bind> | undefined;

  function bind(depthView: GPUTextureView, scene: GPUTextureView, w: number, h: number) {
    const target = (scale: number) => {
      const size = [Math.ceil(w * scale), Math.ceil(h * scale)];
      const texture = device.createTexture({ size, format: HDR, usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      textures.push(texture);
      return texture.createView();
    };
    // Blur, occlusion and shafts carry no fine detail, so they stop growing at 1440p.
    const low = Math.min(0.5, 720 / h);
    const [raw, soft, air, half] = [target(low), target(low), target(1), target(low)];
    return {
      raw, soft, air, half,
      occlusion: bindGroup(device, occlusionLayout, [uniform, depthView, shadow.view, shadow.compareSampler]),
      soften: bindGroup(device, softenLayout, [raw]),
      airGroup: bindGroup(device, airLayout, [uniform, depthView, scene, soft, linear]),
      // The gather pass writes `half`, so it binds `air` in both slots.
      gather: bindGroup(device, dofLayout, [uniform, air, air, linear]),
      combine: bindGroup(device, dofLayout, [uniform, air, half, linear]),
    };
  }

  const destroy = () => { for (const texture of textures) texture.destroy(); textures = []; };
  return {
    resize(depthView: GPUTextureView, scene: GPUTextureView, w: number, h: number) {
      destroy();
      bound = bind(depthView, scene, w, h);
    },
    /** Returns the view that holds the result. */
    air(encoder: GPUCommandEncoder) {
      const b = bound!;
      fullscreenPass(encoder, b.raw, occlusionPipe, b.occlusion);
      fullscreenPass(encoder, b.soft, softenPipe, b.soften);
      fullscreenPass(encoder, b.air, airPipe, b.airGroup);
      return b.air;
    },
    focus(encoder: GPUCommandEncoder, dst: GPUTextureView) {
      fullscreenPass(encoder, bound!.half, gatherPipe, bound!.gather);
      fullscreenPass(encoder, dst, combinePipe, bound!.combine);
    },
    destroy,
  };
}
