function sphere(key, attachTo, offset, color, size) {
  return { key, ...(attachTo && { attachTo }), offset, color,
    geometry: { kind: 'primitive', form: 'sphere', size } };
}

function limb(key, attachTo, offset, color, length, radius) {
  return { key, attachTo, offset, color, geometry: { kind: 'tube', path: [
    { at: [0, 0, 0], radius: radius * 0.66 },
    { at: [0, -length * 0.28, 0], radius },
    { at: [0, -length, 0], radius: radius * 0.72 }
  ] } };
}

function characterAnimation() {
  const dark = '#35434a';
  const blue = '#285468';
  const gold = '#dfb778';
  const parts = [
    sphere('hips', undefined, [0, 0.91, 0], dark, [0.4, 0.24, 0.3]),
    sphere('chest', 'hips', [0, 0.15, 0], blue, [0.49, 0.52, 0.34]),
    sphere('head', 'chest', [0, 0.18, 0], gold, [0.37, 0.38, 0.35]),
    sphere('visor', 'head', [0, -0.17, 0.145], dark, [0.29, 0.12, 0.095])
  ];
  for (const [side, sign] of [['left', 1], ['right', -1]]) {
    parts.push(
      limb(side + 'Arm', 'chest', [sign * 0.265, -0.075, 0], gold, 0.27, 0.081),
      limb(side + 'Forearm', side + 'Arm', [0, 0, 0], blue, 0.24, 0.066),
      sphere(side + 'Hand', side + 'Forearm', [0, -0.045, 0], gold, [0.125, 0.15, 0.12]),
      limb(side + 'Thigh', 'hips', [sign * 0.115, -0.17, 0], blue, 0.39, 0.1),
      limb(side + 'Shin', side + 'Thigh', [0, 0, 0], gold, 0.39, 0.081),
      sphere(side + 'Foot', side + 'Shin', [0, -0.01, 0.052], dark, [0.17, 0.14, 0.29])
    );
  }
  const channel = (part, intervalMs, axis, angles) => ({
    part,
    keys: angles.map((angle, index) => ({
      time: index * intervalMs,
      position: [...parts.find(candidate => candidate.key === part).offset],
      rotation: [0, 1, 2].map(component => component === axis ? angle : 0)
    }))
  });
  const actions = [
    { id: 'idle', name: '待机', durationMs: 2400, channels: [
      channel('chest', 1200, 0, [0, -3, 0]),
      channel('head', 1200, 1, [0, 7, 0])
    ] },
    { id: 'walk', name: '步行', durationMs: 1200, channels: [
      channel('leftThigh', 300, 0, [-25, 0, 25, 0, -25]),
      channel('rightThigh', 300, 0, [25, 0, -25, 0, 25]),
      channel('leftShin', 300, 0, [4, 5, 12, 44, 4]),
      channel('rightShin', 300, 0, [12, 44, 4, 5, 12]),
      channel('leftArm', 300, 0, [22, 0, -22, 0, 22]),
      channel('rightArm', 300, 0, [-22, 0, 22, 0, -22])
    ] },
    { id: 'wave', name: '挥手', durationMs: 1800, channels: [
      channel('rightArm', 450, 2, [0, -108, -108, -108, 0]),
      channel('rightForearm', 300, 2, [0, -62, -85, -48, -85, -62, 0])
    ] }
  ];
  return {
    schemaVersion: 1, projectId: 'character-demo', revision: 1, name: '走近并挥手', boxes: [],
    modeling: {
      renderer: 'playcanvas', lighting: 'studio', hour: 12, cloudCoverage: 0.2,
      objects: [{ objectId: 'performer', name: '角色', position: [0, 0, 0], rotation: [0, 180, 0], parts, actions }]
    },
    cinematography: {
      cameras: [{
        id: 'camera', name: '拍摄相机', aspect: 16 / 9,
        view: { target: [0, 0.95, -0.5], distance: 4.6, yaw: -155, pitch: 7, fov: 42 }
      }],
      shots: [{ id: 'push', cameraId: 'camera', motion: 'push', durationMs: 4200, keys: [] }],
      objects: [{
        id: 'performer',
        keys: [
          { time: 0, position: [0, 0, 0], rotation: [0, 180, 0] },
          { time: 2400, position: [0, 0, -1], rotation: [0, 180, 0] }
        ],
        clips: [
          { id: 'step-1', actionId: 'walk', startMs: 0, durationMs: 1200 },
          { id: 'step-2', actionId: 'walk', startMs: 1200, durationMs: 1200 },
          { id: 'greet', actionId: 'wave', startMs: 2400, durationMs: 1800 }
        ]
      }]
    }
  };
}

module.exports = { characterAnimation };
