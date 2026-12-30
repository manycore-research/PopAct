import { FILTER_NEAREST, PIXELFORMAT_R32F, Texture, type GraphicsDevice, type ShaderMaterial } from 'playcanvas';
import type { WebGuideDepth } from '../../shared/web-scene-protocol';

interface PageRect { left: number; top: number; width: number; height: number }

export function webGuideOcclusion(device: GraphicsDevice, canvas: HTMLCanvasElement) {
  let depth: WebGuideDepth | undefined;
  let texture: Texture | undefined;
  const materials = new Set<ShaderMaterial>();
  const uv = new Float32Array(4);
  function upload(width: number, height: number, data?: Float32Array) {
    if (!texture || texture.width !== width || texture.height !== height) {
      texture?.destroy();
      texture = new Texture(device, { name: 'Web guide depth', width, height, format: PIXELFORMAT_R32F,
        mipmaps: false, minFilter: FILTER_NEAREST, magFilter: FILTER_NEAREST });
      for (const material of materials) material.setParameter('guideDepthMap', texture);
    }
    const pixels = texture.lock() as Float32Array;
    if (data) pixels.set(data);
    else pixels.fill(0);
    texture.unlock();
  }
  function layout(area: PageRect) {
    uv.set([canvas.clientWidth / area.width, canvas.clientHeight / area.height, -area.left / area.width, -area.top / area.height]);
  }
  return {
    layout,
    update(map?: WebGuideDepth) {
      if (map === depth) return false;
      depth = map;
      upload(map?.width ?? 1, map?.height ?? 1, map?.samples);
      return true;
    },
    attach(material: ShaderMaterial) {
      const shader = material.shaderDesc!;
      const fragment = shader.fragmentGLSL!.replace(/void main\(void\)\s*\{/, match => match + `
        vec2 screenUV = gl_FragCoord.xy * screen_size.zw;
        vec2 uv = vec2(screenUV.x, 1.0 - screenUV.y) * guidePageUV.xy + guidePageUV.zw;
        if (all(greaterThanEqual(uv, vec2(0.0))) && all(lessThan(uv, vec2(1.0)))) {
          float surface = texture2D(guideDepthMap, uv).r;
          if (surface > 0.0 && 1.0 / surface + 0.001 < 1.0 / gl_FragCoord.w) discard;
        }`);
      material.shaderDesc = { ...shader, uniqueName: shader.uniqueName + ' with Web scene depth',
        fragmentGLSL: 'uniform vec4 screen_size;\nuniform vec4 guidePageUV;\nuniform sampler2D guideDepthMap;\n' + fragment,
        fragmentWGSL: undefined };
      if (!texture) upload(1, 1);
      materials.add(material);
      material.setParameter('guideDepthMap', texture!);
      material.setParameter('guidePageUV', uv);
    },
    hidden(x: number, y: number, distance: number) {
      if (!depth) return false;
      const u = x / canvas.clientWidth * uv[0] + uv[2], v = y / canvas.clientHeight * uv[1] + uv[3];
      if (u < 0 || u >= 1 || v < 0 || v >= 1) return false;
      const sample = depth.samples[Math.floor(v * depth.height) * depth.width + Math.floor(u * depth.width)];
      return sample > 0 && 1 / sample + 0.001 < distance;
    },
    destroy() { texture?.destroy(); materials.clear(); }
  };
}
export type WebGuideOcclusion = ReturnType<typeof webGuideOcclusion>;
