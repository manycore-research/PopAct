const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');
const { Document, NodeIO } = require('@gltf-transform/core');
const { makeBox, makeCylinder, measureVolume, setOC } = require('replicad');
const initOpenCascade = require('replicad-opencascadejs');

const width = 200;
const height = 20;
const thickness = 4;
const slot = { left: -90, right: -8, bottom: -2, top: 2 };
const holeRadius = 2.5;
const bevel = 0.5;
const originalHoleX = 45;
const movedHoleX = 62;

function panelGlb(mesh) {
  const doc = new Document();
  const buffer = doc.createBuffer();
  const accessor = (type, array) => doc.createAccessor().setType(type).setArray(array).setBuffer(buffer);
  const positions = [];
  const normals = [];
  // Place the front face at Z = 0 and convert CAD millimetres to glTF metres.
  for (let i = 0; i < mesh.vertices.length; i += 3) {
    positions.push(mesh.vertices[i] / 1000, mesh.vertices[i + 1] / 1000, (mesh.vertices[i + 2] - thickness) / 1000);
    normals.push(mesh.normals[i], mesh.normals[i + 1], mesh.normals[i + 2]);
  }
  const material = doc.createMaterial('Silver front plate').setMetallicFactor(0.85).setRoughnessFactor(0.3);
  const primitive = doc.createPrimitive()
    .setAttribute('POSITION', accessor('VEC3', new Float32Array(positions)))
    .setAttribute('NORMAL', accessor('VEC3', new Float32Array(normals)))
    .setIndices(accessor('SCALAR', new Uint32Array(mesh.triangles)))
    .setMaterial(material);
  const panel = doc.createMesh('SMSL front panel').addPrimitive(primitive);
  doc.createScene().addChild(doc.createNode('SMSL front panel').setMesh(panel));
  return new NodeIO().writeBinary(doc);
}

function materialAt(panel, x, y, radius = 0.5) {
  const probe = makeCylinder(radius, thickness + 2, [x, y, -1]);
  try {
    const intersection = panel.intersect(probe);
    try {
      return measureVolume(intersection);
    } finally {
      intersection.delete();
    }
  } finally {
    probe.delete();
  }
}

async function buildPanel(oc, holeX) {
  const shapes = [];
  const keep = shape => {
    shapes.push(shape);
    return shape;
  };
  try {
    const blank = keep(makeBox([-width / 2, -height / 2, 0], [width / 2, height / 2, thickness]));
    const slotTool = keep(makeBox([slot.left, slot.bottom, -1], [slot.right, slot.top, thickness + 1]));
    const holeTool = keep(makeCylinder(holeRadius, thickness + 2, [holeX, 0, -1]));
    const slotted = keep(blank.cut(slotTool));
    const drilled = keep(slotted.cut(holeTool));
    const finished = keep(drilled.chamfer(bevel, edges => edges.inPlane('XY', thickness)));
    const analyzer = new oc.BRepCheck_Analyzer(finished.wrapped, true, false, false);
    try {
      if (!analyzer.IsValid(finished.wrapped)) throw new Error('OCCT returned an invalid panel solid');
    } finally {
      analyzer.delete();
    }
    const mesh = finished.mesh({ tolerance: 0.05, angularTolerance: 0.15 });
    const measurements = {
      holeX,
      stockVolume: measureVolume(blank),
      slottedVolume: measureVolume(slotted),
      drilledVolume: measureVolume(drilled),
      finishedVolume: measureVolume(finished),
      materialInSlot: materialAt(finished, (slot.left + slot.right) / 2, 0),
      materialAtOriginalHole: materialAt(finished, originalHoleX, 0),
      materialAtMovedHole: materialAt(finished, movedHoleX, 0),
      triangles: mesh.triangles.length / 3
    };
    return { measurements, glb: await panelGlb(mesh) };
  } finally {
    for (const shape of shapes.reverse()) shape.delete();
  }
}

async function runPanelExperiment(directory) {
  const oc = await initOpenCascade({ locateFile: () => require.resolve('replicad-opencascadejs/wasm') });
  setOC(oc);
  const original = await buildPanel(oc, originalHoleX);
  const rebuilt = await buildPanel(oc, movedHoleX);
  const repeated = await buildPanel(oc, movedHoleX);
  if (!Buffer.from(rebuilt.glb).equals(repeated.glb)) {
    throw new Error('Rebuilding the same hole position produced different GLB bytes');
  }
  await mkdir(directory, { recursive: true });
  await Promise.all([
    writeFile(join(directory, 'smsl-original.glb'), original.glb),
    writeFile(join(directory, 'smsl-rebuilt.glb'), rebuilt.glb)
  ]);
  return { original: original.measurements, rebuilt: rebuilt.measurements };
}

module.exports = { runPanelExperiment };

if (require.main === module) {
  runPanelExperiment(process.argv[2] ?? 'dist/experiments/smsl')
    .then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => {
      console.error(error);
      process.exitCode = 1;
    });
}
