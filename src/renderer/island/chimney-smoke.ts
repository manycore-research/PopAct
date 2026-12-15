import { BoundingBox, Vec3, type Entity, type AppBase } from 'playcanvas';
import { particleQuads } from './particle-quads';
import type { ModelObject } from '../../shared/modeling';

// A pool of quads shares one draw call. The shader reconstructs each particle
// from its birth index, so scrubbing and out-of-order export reproduce its pose.
const emissionRate = 32;
const poolSize = 160;
const vertexGLSL = `
  attribute vec3 cornerAndSlot;
  uniform mat4 matrix_model;
  uniform mat4 matrix_view;
  uniform mat4 matrix_projection;
  uniform vec3 wind;
  uniform float seconds;
  varying vec2 uv;
  varying float opacity;
  varying float seed;
  varying float age;
  float hash(float x) { return fract(sin(mod(x, 991.0) * 12.9898) * 43758.5453); }
  void main() {
    float slot = cornerAndSlot.z;
    float births = seconds * ${emissionRate.toFixed(1)};
    float birth = floor((births - slot) / ${poolSize.toFixed(1)}) * ${poolSize.toFixed(1)} + slot;
    age = (births - birth) / ${emissionRate.toFixed(1)};
    seed = hash(birth + 300.0);
    float life = mix(3.9, 4.95, hash(birth + 119.0));
    float fraction = clamp(age / life, 0.0, 1.0);
    float angle = hash(birth + 186.0) * 6.2832;
    vec3 origin = vec3(cos(angle), 0.0, sin(angle)) * (.14 * sqrt(seed));
    float tBirth = birth / ${emissionRate.toFixed(1)};
    float phase = 2.8*tBirth + 1.2*sin(1.9*tBirth);
    float distanceInWind = age - 1.12 * (1.0 - exp(-age / 1.12));
    vec3 center = origin + wind * distanceInWind;
    center.y += (1.55 + .20*sin(phase) + .15*seed) * (1.0 - exp(-.67*age)) / .67 + .14*age;
    float eddy = (1.0 - exp(-age)) * (.085 + .095*age);
    center += eddy * vec3(sin(phase + 1.4*age), .65*sin(phase + age + 1.2),
                          cos(phase + 1.2*age));
    center += age * vec3(.10*cos(angle), .06*sin(angle), .095*sin(angle));
    float radius = (.17 + .16*age + .040*age*age) * mix(.78, 1.23, seed);
    float spin = angle + age*(seed - .5)*.9;
    uv = cornerAndSlot.xy;
    vec2 billboard = mat2(cos(spin),sin(spin),-sin(spin),cos(spin)) * uv;
    vec4 viewCenter = matrix_view * matrix_model * vec4(center, 1.0);
    viewCenter.xy += billboard * radius;
    gl_Position = matrix_projection * viewCenter;
    opacity = smoothstep(0.0,.16,age) * (1.0-smoothstep(.16,1.0,fraction))
      * (.36 + .14*sin(phase)) / (1.0 + .48*age);
  }`;
const fragmentGLSL = `
  varying vec2 uv;
  varying float opacity;
  varying float seed;
  varying float age;
  float hash(vec2 p) {
    vec3 q = fract(p.xyx * .1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    f = f*f*(3.0-2.0*f);
    return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),
               mix(hash(i+vec2(0,1)),hash(i+1.0),f.x),f.y);
  }
  void main() {
    vec2 p = uv*2.35 + seed*67.0 + vec2(.13,-.18)*age;
    float n = .52*noise(p) + .27*noise(p*2.03+9.4) + .14*noise(p*4.11-7.3) + .07*noise(p*8.17);
    float edge = 1.0-smoothstep(.04,.71+.27*n,length(uv) + .38*(.5-n));
    float density = edge * smoothstep(.17,.82,n);
    vec3 color = mix(vec3(.65,.66,.64), vec3(.93,.92,.87), n);
    gl_FragColor = vec4(color, density * opacity);
  }`;

export function chimneySmoke(app: AppBase, parent: Entity, config: NonNullable<ModelObject['smokeEmitter']>) {
  const { emitter, material, mesh, setTime, destroy } = particleQuads(app, parent, 'Chimney smoke particles', poolSize, vertexGLSL, fragmentGLSL);
  emitter.setLocalPosition(...config.offset);
  material.setParameter('wind', config.wind);
  const drift = new Vec3(...config.wind).mulScalar(4);
  const center = drift.clone().mulScalar(.5);
  center.y += 1.5;
  mesh.aabb = new BoundingBox(center, new Vec3(Math.abs(drift.x)/2 + 2, Math.abs(drift.y)/2 + 3.5, Math.abs(drift.z)/2 + 2));
  return { setTime, destroy };
}
