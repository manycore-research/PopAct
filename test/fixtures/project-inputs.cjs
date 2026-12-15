function cameraPath() {
  return {
    name: 'Courtyard approach',
    durationMs: 3000,
    keys: [
      { at: 0, view: { target: [0, 1, 0], yaw: 35, pitch: 20, distance: 8, fov: 45 } },
      { at: 0.5, view: { target: [0, 1, 0], yaw: 15, pitch: 12, distance: 6, fov: 45 } },
      { at: 1, view: { target: [0, 1, 0], yaw: -10, pitch: 8, distance: 4, fov: 40 } }
    ]
  };
}

function legacyIsland() {
  return {
    schemaVersion: 1, projectId: 'legacy-island', revision: 0, name: 'Lagoon', boxes: [],
    island: {
      hour: 17.45,
      cloudCoverage: 0.42,
      objects: [
        { objectId: 'chair', asset: 'beach-chair', name: 'Chair', position: [0, -0.15, -4], rotation: [0, 0, 0] }
      ]
    }
  };
}

function legacySpeaker() {
  return {
    schemaVersion: 1, projectId: 'product-demo', revision: 1, name: '桌面音箱',
    boxes: [
      { name: '箱体', position: [0, 0.81, 0], size: [1.1, 1.5, 0.7], color: '#d7a568' },
      { name: '前面板', position: [0, 0.81, 0.36], size: [0.99, 1.35, 0.05], color: '#303841' },
      { name: '底座', position: [0, 0.03, 0], size: [1.01, 0.06, 0.61], color: '#303841' }
    ]
  };
}

function speakerProject() {
  const { projectId, name, revision, boxes } = legacySpeaker();
  const objectIds = ['object/body', 'object/panel', 'object/base'];
  const objects = Object.fromEntries(boxes.map(({ name, position: [x, y, z], size: [width, height, depth], color }, index) => [
    objectIds[index], {
      type: 'MESH', name, location: [x, z === 0 ? 0 : -z, y], data: 'box', material: color, scale: [width, depth, height]
    }
  ]));
  const materials = Object.fromEntries(boxes.map(({ color }) => [color, { baseColor: color }]));
  return {
    schemaVersion: 2, projectId, name, revision, activeScene: 'main',
    scenes: { main: { collection: 'root', environment: { kind: 'boxes' } } },
    collections: { root: { objects: objectIds } },
    objects, meshes: { box: { kind: 'primitive', form: 'box' } }, materials, cameras: {}, actions: {}
  };
}

module.exports = { cameraPath, legacyIsland, legacySpeaker, speakerProject };
