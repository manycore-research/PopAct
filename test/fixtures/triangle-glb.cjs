const { Document, NodeIO } = require('@gltf-transform/core');

async function createTriangleGlb() {
  const doc = new Document();
  // Offset, unequal bounds exercise both placement and scaling during import.
  const positions = doc.createAccessor().setType('VEC3').setBuffer(doc.createBuffer())
    .setArray(new Float32Array([1, 2, 3, 5, 2, 4, 1, 5, 6]));
  const mesh = doc.createMesh().addPrimitive(doc.createPrimitive().setAttribute('POSITION', positions));
  const scene = doc.createScene().addChild(doc.createNode().setMesh(mesh));
  doc.getRoot().setDefaultScene(scene);
  return Buffer.from(await new NodeIO().writeBinary(doc));
}

module.exports = { createTriangleGlb };
