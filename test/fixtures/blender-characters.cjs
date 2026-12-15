const { characterAnimation } = require('./character-animation.cjs');

function characterScene() {
  const scene = characterAnimation();
  const first = scene.modeling.objects[0];
  first.name = 'Performer';
  const second = structuredClone(first);
  second.objectId = 'performer/~second';
  second.position = [2, 0.2, -0.7];
  second.rotation = [12, 38, -7];
  second.scale = [1.2, 0.8, 1.1];
  const longKey = 'right/forearm~' + 'joint'.repeat(12);
  for (const part of second.parts) {
    if (part.key === 'rightForearm') part.key = longKey;
    if (part.attachTo === 'rightForearm') part.attachTo = longKey;
  }
  for (const action of second.actions) {
    for (const channel of action.channels) {
      if (channel.part === 'rightForearm') channel.part = longKey;
    }
  }
  // Moving hips exercise extraction into the root without double translation.
  const hips = second.parts.find(part => part.key === 'hips');
  second.actions.find(action => action.id === 'walk').channels.push({ part: 'hips', keys: [
    { time: 0, position: hips.offset, rotation: [0, 0, 0] },
    { time: 600, position: [0.2, 0.96, -0.4], rotation: [0, 10, 0] },
    { time: 1200, position: [0.4, 0.91, -0.8], rotation: [0, 0, 0] }
  ] });
  scene.modeling.objects.push(second);
  scene.cinematography.cameras[0].view = {
    target: [0.8, 1, -0.5], distance: 7, yaw: -165, pitch: 8, fov: 42
  };
  scene.cinematography.shots[0].motion = 'hold';
  scene.cinematography.objects.push({ id: second.objectId, keys: [], clips: [
    { id: 'trimmed-walk', actionId: 'walk', startMs: 15, durationMs: 400,
      playbackRate: 1.5, sourceWindow: { start: 0.25, end: 0.75 } },
    { id: 'fast-wave', actionId: 'wave', startMs: 733, durationMs: 900, playbackRate: 2 }
  ] });
  const head = second.parts.find(part => part.key === 'head');
  scene.cinematography.objects.push({ id: second.objectId, part: 'head', keys: [
    { time: 0, position: head.offset, rotation: [0, 0, 0] },
    { time: 15, position: [0.02, 0.2, -0.03], rotation: [10, 35, -5] },
    { time: 1000, position: head.offset, rotation: [-5, -20, 3] }
  ] });
  const arm = second.parts.find(part => part.key === 'leftArm');
  scene.cinematography.objects.push({ id: second.objectId, part: 'leftArm', keys: [
    { time: 0, position: arm.offset, rotation: [7, 8, 9] }
  ] });
  // A hidden override must not mute the visible action's corresponding joint.
  scene.cinematography.objects.push({ id: second.objectId, part: 'rightArm', hidden: true, keys: [
    { time: 0, position: [9, 9, 9], rotation: [80, 80, 80] }
  ] });
  return scene;
}

module.exports = { characterScene };
