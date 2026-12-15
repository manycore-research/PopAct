import { BLEND_NORMAL, Geometry, SEMANTIC_POSITION, ShaderMaterial } from 'playcanvas';

// Sweep a round shaft and two tapered tips through the quadrant between adjacent translation axes.
export function rotationArrow(radius: number, padding = 0) {
  const geometry = new Geometry();
  const positions: number[] = [], indices: number[] = [];
  const shaft = 0.016 + padding, head = 0.04 + padding;
  const profile = [[16, padding], [23, head], [23, shaft]];
  for (let angle = 25; angle < 67; angle += 2) profile.push([angle, shaft]);
  profile.push([67, shaft], [67, head], [74, padding]);
  const sides = 12;
  for (const [ring, [degrees, thickness]] of profile.entries()) {
    const angle = degrees * Math.PI / 180;
    for (let side = 0; side < sides; side++) {
      const cross = side * 2 * Math.PI / sides;
      const radial = radius + thickness * Math.cos(cross);
      positions.push(radial * Math.cos(angle), thickness * Math.sin(cross), radial * Math.sin(angle));
      if (!ring) continue;
      const a = (ring - 1) * sides + side;
      const b = (ring - 1) * sides + (side + 1) % sides;
      indices.push(a, b, a + sides, b, b + sides, a + sides);
    }
  }
  geometry.positions = positions;
  geometry.indices = indices;
  geometry.calculateNormals();
  return geometry;
}

// The ruler stays fixed while its opaque quarter-turn follows the dragged handle.
export function rotationDial() {
  const material = new ShaderMaterial({
    uniqueName: 'studio-rotation-dial',
    attributes: { vertex_position: SEMANTIC_POSITION },
    vertexGLSL: `
      attribute vec3 vertex_position;
      uniform mat4 matrix_model;
      uniform mat4 matrix_viewProjection;
      varying vec2 radial;
      void main() {
        radial = vertex_position.xz;
        gl_Position = matrix_viewProjection * matrix_model * vec4(vertex_position, 1.0);
      }`,
    fragmentGLSL: `
      #include "gammaPS"
      precision highp float;
      varying vec2 radial;
      uniform vec3 axisColor;
      uniform float turnAngle;
      const float turn = 6.28318530718;
      void main() {
        float angle = atan(radial.y, radial.x);
        bool highlighted = mod(angle - turnAngle, turn) <= turn * 0.25;
        float spacing = turn / 8.0;
        float tick = abs(mod(angle + spacing * 0.5, spacing) - spacing * 0.5);
        float edge = max(length(fwidth(radial)) / (2.0 * length(radial)), 0.0001);
        float mark = 1.0 - smoothstep(0.005 - edge, 0.005 + edge, tick);
        vec3 color = mix(axisColor, vec3(1.0), mark);
        gl_FragColor = vec4(gammaCorrectOutput(decodeGamma(color)), mix(highlighted ? 1.0 : 0.18, 1.0, mark));
      }`
  });
  material.blendType = BLEND_NORMAL;
  material.depthTest = false;
  material.depthWrite = false;
  return material;
}
