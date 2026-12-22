import { BoundingBox, Vec3, type AppBase, type Camera, type Entity } from 'playcanvas';
import type { ModelObject } from '../../shared/modeling';
import { particleQuads } from './particle-quads';

type Field = NonNullable<ModelObject['particleField']>;
type Preset = { count: number; motion: string; surface?: string };

const cloudySurface = `
  vec2 p = uv * 2.3 + seed * 92.0 + vec2(.042, -.065) * seconds;
  float n = noise(p)*.53 + noise(2.1*p+4.7)*.28 + noise(4.3*p-9.2)*.14 + noise(8.8*p)*.05;
  float rim = length(uv) + (.50-n)*.48;
  float density = (1.0-smoothstep(.07,.98,rim)) * (.35 + .65*n);
  gl_FragColor = vec4(tint * (1.0 + .08*(n-.5)), floorWeight * alpha * density);
`;

// Positions are local to the field. Widths and heights are world-space radii.
// Random values depend on the slot, so sampling a frame does not advance simulation state.
const presets: Record<Field['kind'], Preset> = {
  cumulus: {
    count: 1152,
    motion: `
      float group = floor(slot/64.0), lobe = floor(mod(slot,64.0)/8.0);
      vec3 groupPos = vec3(hash(group+71.0)-.5, hash(group+41.0)*.15-.11, hash(group+8.0)-.5);
      float maturity = .42 + .88*hash(group+15.0);
      float a = hash(group*11.0+lobe+2.0)*6.283;
      float radial = sqrt(hash(group*7.0+lobe+17.0));
      float lobeHeight = pow(1.0-radial,1.6);
      vec3 cluster = vec3(cos(a)*radial*.116, .31*lobeHeight, sin(a)*radial*.089);
      vec3 piece = (r-.5)*vec3(.047,.10,.045);
      pos = (groupPos + (cluster+piece)*maturity)*extent;
      pos.x += seconds*.45;
      float radius = extent.y*(.073+.074*seed)*maturity;
      radiusXY = vec2(radius*1.6,radius*(.64+.77*lobeHeight));
      alpha = .79;
      float light = clamp(.16+.58*lobeHeight+.23*r.y+.19*cos(a),0.0,1.0);
      tint = mix(vec3(.23,.29,.37),vec3(1.0,.98,.93),light);
    `,
    surface: `
      vec2 p = uv*2.5 + seed*73.0 + vec2(.023,-.031)*seconds;
      float n = .51*noise(p)+.27*noise(p*2.07+1.8)+.15*noise(p*4.03)+.07*noise(p*8.1);
      float edge = length(uv) + .57*(.50-n);
      float light = clamp(.44+.52*uv.y-.22*uv.x+.31*(n-.5),0.0,1.0);
      gl_FragColor = vec4(mix(tint*.73,vec3(.98,.97,.94),light*.86),alpha*(1.0-smoothstep(.43,.96,edge))*(.63+.37*n));
    `
  },
  'low-cloud': {
    count: 620,
    motion: `
      // Lens travels across the narrow axis through a patchy bank on the mountainside.
      float x = r.x-.5;
      pos = vec3(.075+.71*x, (r.y-.5)*(.46+.35*cos(9.0*x)), (r.z-.5)*.66+x*.22)*extent;
      pos.x += sin(seconds*.27+seed*6.28)*extent.x*.014;
      float radius = extent.y*(.24+.30*seed);
      radiusXY = vec2(radius*1.65,radius);
      alpha = (.11+.09*seed)*(1.0-smoothstep(.24,.49,abs(x)))*(.71+.29*sin(11.0*x+3.0*r.z));
      tint = mix(vec3(.71,.76,.76), vec3(.88,.90,.88),r.y);
    `
  },
  'distance-fog': {
    count: 2592,
    motion: `
      float layer = floor(slot/36.0);
      vec2 cell = vec2(mod(slot,6.0),mod(floor(slot/6.0),6.0));
      pos.xy = ((cell+.5+(r.xy-.5)*.7)/6.0-.5)*extent.xy;
      float along = (layer+r.z)/72.0;
      pos.z = (.5-pow(along,1.38))*extent.z;
      radiusXY = extent.xy*vec2(.25,.26);
      alpha = .065 * pow(max(along,.01),.38)*smoothstep(1.2,1.8,seconds);
      tint = vec3(.77,.79,.77);
    `,
    surface: `gl_FragColor = vec4(tint, floorWeight * alpha * pow(max(0.0,1.0-dot(uv,uv)),2.0));`
  },
  'ground-fog': {
    count: 410,
    motion: `
      pos.xz = (r.xz-.5)*extent.xz;
      pos.y = pow(r.y,2.4)*extent.y*.68;
      pos.x += sin(seconds*.35+seed*6.28)*extent.x*.017;
      radiusXY = vec2(extent.x*.13,extent.y*(.18+.33*seed));
      alpha = .27*(1.0-smoothstep(.30,.50,abs(r.z-.5)));
      tint = mix(vec3(.73,.77,.77),vec3(.87,.89,.85),seed);
    `
  },
  dust: {
    count: 250,
    motion: `
      float phase = fract(r.x+seconds*(.08+.035*seed));
      pos = vec3(phase-.5, .04+.40*r.y*r.y, r.z-.5)*extent;
      pos.y += extent.y*.075*sin(14.0*phase+seed*7.0);
      radiusXY = vec2(extent.x*(.050+.035*seed), extent.y*(.16+.18*r.y));
      alpha = .29 * smoothstep(.0,.12,phase)*(1.0-smoothstep(.80,1.0,phase));
      tint = mix(vec3(.67,.54,.40),vec3(.88,.77,.59),seed);
    `
  },
  gust: {
    count: 850,
    motion: `
      float coarse = step(300.0,slot);
      float life = mix(2.25+1.10*r.z,.70+.75*r.z,coarse);
      float age = (seconds-(.37+1.75*r.y))/life;
      float u = clamp(age,0.0,1.0);
      float lift = 4.0*u*(1.0-u);
      pos = vec3(-.56+.25*r.x + u*(.87+.25*r.z), (.04+.86*r.x)*lift,
                 (r.z-.5)*.85 + .045*sin(7.0*u+seed*5.0))*extent;
      radiusXY = mix(vec2(extent.x*(.038+.062*u),extent.y*(.13+.22*u)),vec2(extent.y*.0024),coarse);
      alpha = smoothstep(.0,.10,age)*(1.0-smoothstep(.63,1.0,age))*mix(.79,.97,coarse);
      tint = mix(vec3(.66,.51,.33),vec3(.86,.72,.52),r.y);
    `
  },
  rain: {
    count: 6400,
    motion: `
      float speed = 7.1+2.6*seed;
      float fall = extent.y / speed;
      float age = mod(seconds+r.y*(fall+.12),fall+.12);
      float drop = min(age,fall);
      pos = vec3((r.x-.5)*extent.x+drop*1.55,extent.y-speed*drop,(r.z-.5)*extent.z+.13*drop);
      float splash = max(0.0,age-fall);
      pos.y += splash*(1.85-15.0*splash);
      pos.x += splash*(seed-.5)*2.3;
      velocity = age<fall ? vec3(1.55,-speed,.13) : vec3((seed-.5)*2.3,1.85-30.0*splash,0.0);
      trail = age<fall ? min(.012+.011*seed,drop+.0001) : .008;
      radiusXY = vec2(.0032+.0038*seed);
      alpha = (age<fall ? .53 : .75*(1.0-smoothstep(.055,.12,splash)));
      tint = vec3(.76,.81,.84);
    `, surface: `gl_FragColor = vec4(tint,alpha*(1.0-smoothstep(.1,1.0,abs(uv.x)))*(1.0-smoothstep(.60,1.0,abs(uv.y))));`
  },
  snow: {
    count: 2250,
    motion: `
      float speed = .59+.70*r.y;
      float life = extent.y/speed;
      float age = mod(seconds+seed*life,life);
      float phase = age*(1.6+seed)+r.z*6.28;
      pos = vec3((r.x-.5)*extent.x+age*.24+.23*sin(phase), extent.y-speed*age,(r.z-.5)*extent.z+.17*cos(phase*.91));
      float radius = .009 + .018*seed*seed;
      radiusXY = radius*vec2(1.0,.32+.68*abs(cos(phase)));
      spin = phase*.75;
      alpha = .86 * smoothstep(0.0,.2,age)*smoothstep(0.0,.09,pos.y);
      tint = mix(vec3(.70,.77,.81),vec3(.98,.99,1.),r.y);
    `, surface: `gl_FragColor = vec4(tint, alpha*(1.0-smoothstep(.22,.98,length(uv))));`
  },
  'marine-snow': {
    count: 4450,
    motion: `
      float rise = fract(r.y + seconds * (.038 + .054 * seed) / extent.y);
      float sway = seconds * .52 + slot + rise * extent.y;
      pos = (vec3(r.x, rise, r.z) - .5) * extent;
      pos.xz += vec2(sin(sway), cos(sway * .83)) * .18;
      radiusXY = vec2(.002 + .009 * seed);
      alpha = (.14 + .46 * r.z) * smoothstep(0., .04, rise) * (1. - smoothstep(.96, 1., rise));
      tint = vec3(.40, .78, .94);
    `,
    surface: `gl_FragColor = vec4(tint, alpha * pow(max(0., 1. - length(uv)), 2.));`
  },
  bubbles: {
    count: 330,
    motion: `
      float column = floor(slot / 30.);
      float angle = column * 2.39996;
      float rise = fract(r.y + seconds * (.282 + .054 * seed) / extent.y);
      vec2 plume = vec2(cos(angle), sin(angle)) * .161 + (r.xz - .5) * .019;
      float wobble = seconds * 1.2 + rise * extent.y + seed * 6.283;
      pos = vec3(plume.x * extent.x, (rise - .5) * extent.y, plume.y * extent.z);
      pos.xz += vec2(sin(wobble), cos(wobble * .76)) * (.05 + .08 * seed);
      float radius = (.018 + .017 * seed) * (1. + .25 * rise);
      radiusXY = radius * vec2(1., .91 + .09 * sin(wobble));
      alpha = (.23 + .38 * seed) * smoothstep(0., .07, rise) * (1. - smoothstep(.9, 1., rise));
      tint = vec3(.53, .89, 1.);
    `,
    surface: `
      float radius = length(uv);
      float rim = smoothstep(.55, .87, radius) * (1. - smoothstep(.89, 1., radius));
      float glint = exp(-length(uv + vec2(.4, .46)) * 9.);
      gl_FragColor = vec4(tint, alpha * (rim * .58 + glint) * (1. - smoothstep(.94, 1., radius)));
    `
  },
  sparks: {
    count: 348,
    motion: `
      float burst = mod(slot,3.0);
      float start = burst<1.0 ? .68 : (burst<2.0 ? 1.62 : 3.12);
      float age = seconds-start-r.x*r.x*.26;
      float life = .25+.57*r.z;
      float t = clamp(age,0.0,life);
      vec3 launch = vec3(1.7+2.7*r.y, -.47+1.37*seed, .35+.85*r.z);
      float gravity = 5.9+2.6*r.x;
      pos = extent*(launch*t-vec3(0.0,.5*gravity*t*t,0.0));
      velocity = extent*(launch-vec3(0.0,gravity*t,0.0));
      trail = min(t,.014+.025*r.y);
      radiusXY = vec2(.0018+.0022*seed);
      alpha = step(0.0,age)*(1.0-smoothstep(.53,1.0,t/life));
      tint = mix(vec3(1.0,.95,.65),vec3(.98,.28,.045),smoothstep(.05,.85,t/life));
    `, surface: `gl_FragColor=vec4(tint,alpha*(1.0-smoothstep(.20,1.0,abs(uv.x)))*(1.0-smoothstep(.63,1.0,abs(uv.y))));`
  }
};

const varyings = `
  varying vec2 uv;
  varying float seed;
  varying vec3 tint;
  varying float alpha;
  varying float floorWeight;
  uniform float seconds;
`;
const noise = `
  float hash2(vec2 p) {
    vec3 q = fract(p.xyx*.1031);
    q += dot(q,q.yzx+33.33);
    return fract((q.x+q.y)*q.z);
  }
  float noise(vec2 p) {
    vec2 i=floor(p), f=fract(p);
    f=f*f*(3.0-2.0*f);
    return mix(mix(hash2(i),hash2(i+vec2(1,0)),f.x),mix(hash2(i+vec2(0,1)),hash2(i+1.0),f.x),f.y);
  }
`;
export function weatherParticles(app: AppBase, parent: Entity, field: Field, attenuationDistance?: number) {
  const preset = presets[field.kind];
  const drifting = field.kind === 'marine-snow' || field.kind === 'bubbles';
  const vertex = `
    attribute vec3 cornerAndSlot;
    uniform mat4 matrix_model;
    uniform mat4 matrix_view;
    uniform mat4 matrix_projection;
    uniform vec3 extent;
    uniform float mediumExtinction;
    ${varyings}
    float hash(float x) { return fract(sin(mod(x,${drifting ? "8191." : "2089."})*12.9898)*43758.5453); }
    void main() {
      float slot=cornerAndSlot.z;
      seed=hash(slot+19.1);
      vec3 r=vec3(hash(slot+.37),hash(slot+82.2),hash(slot+106.4));
      vec3 pos, velocity=vec3(0.);
      vec2 radiusXY;
      float trail=0., spin=0.;
      uv=cornerAndSlot.xy;
      ${preset.motion}
      mat4 modelView=matrix_view*matrix_model;
      vec4 eye=modelView*vec4(pos,1.);
      vec2 corner=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*(uv*radiusXY);
      if (trail>0.) {
        vec2 v=(modelView*vec4(velocity,0.)).xy;
        vec2 axis=v/max(length(v),.0001);
        corner=vec2(-axis.y,axis.x)*uv.x*radiusXY.x-axis*(1.-uv.y)*.5*max(radiusXY.y,length(v)*trail);
      }
      float localY = pos.y + dot(corner,modelView[1].xy);
      floorWeight = 1.0;
      ${field.kind === 'ground-fog' || field.kind === 'dust' ? 'floorWeight=smoothstep(-.035,.19,localY/extent.y);' : ''}
      ${field.kind === 'distance-fog' ? 'floorWeight=smoothstep(-.01,.065,((matrix_model*vec4(pos,1.)).y + dot(corner,matrix_view[1].xy))/extent.y);' : ''}
      eye.xy+=corner;
      // A particle intersected by the near plane fades out before its center passes the eye.
      alpha*=smoothstep(.015,.48,-eye.z/max(radiusXY.x,radiusXY.y));
      ${drifting ? 'alpha*=smoothstep(.1,1.,-eye.z)*exp(-mediumExtinction*max(0.,-eye.z));' : ''}
      ${field.kind==='rain' || field.kind==='snow' ? 'alpha*=smoothstep(.27,.94,-eye.z);' : ''}
      gl_Position=matrix_projection*eye;
    }`;
  const fragment = varyings + noise + 'void main(){' + (preset.surface ?? cloudySurface) + '}';
  const pool = particleQuads(app,parent,field.kind+' particles',preset.count,vertex,fragment);
  pool.emitter.setLocalPosition(...field.offset);
  pool.material.setParameter('extent',field.size);
  pool.material.setParameter('mediumExtinction', attenuationDistance ? 1 / attenuationDistance : 0);
  pool.mesh.aabb = new BoundingBox(new Vec3(),new Vec3(...field.size));
  // Bounds enclose all shader-generated centers. Billboard sizes are in view
  // space, so expand by their maximum diagonal radius after the world transform.
  // Keep the mesh's original center for transparent sorting.
  const { kind, size: [width, height, depth] } = field;
  const centers = new BoundingBox();
  let radius: number;
  if (kind === 'cumulus') {
    // Group position plus the maximum cluster and piece offsets at 1.30 maturity.
    centers.halfExtents.set(.69 * width, .51 * height, .65 * depth);
    radius = .42 * height;
  } else if (kind === 'low-cloud') {
    centers.center.x = .075 * width;
    centers.halfExtents.set(.37 * width, .41 * height, .45 * depth);
    radius = 1.05 * height;
  } else if (kind === 'ground-fog') {
    centers.center.y = .34 * height;
    centers.halfExtents.set(.52 * width, .34 * height, .5 * depth);
    radius = Math.hypot(.13 * width, .51 * height);
  } else {
    return { setTime: pool.setTime, destroy: pool.destroy };
  }
  const bounds = new BoundingBox();
  const instance = pool.emitter.render!.meshInstances[0];
  instance.cull = true;
  instance.isVisibleFunc = (camera: Camera) => {
    bounds.setFromTransformedAabb(centers, pool.emitter.getWorldTransform());
    bounds.halfExtents.addScalar(radius + .001);
    return camera.frustum.containsAabb(bounds);
  };
  return {
    setTime(timeMs: number) {
      if (kind === 'cumulus') centers.center.x = .45 * timeMs / 1000;
      pool.setTime(timeMs);
    },
    destroy: pool.destroy
  };
}
