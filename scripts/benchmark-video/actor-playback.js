// Observe the actual articulated scene, including joints absent from the sampled frame.
import { objectFrames } from 'bench-renderer/../shared/object-animation';
import { Quat } from 'playcanvas';

export function actorProbe(app, models) {
  const actors = models.map(model => {
    const root = app.root.findByName(model.name);
    const nodes = [root, ...model.parts.map(part => root.findByName(part.key))];
    return nodes.map((node, i) => {
      if (!node) throw Error('Missing benchmark joint on ' + model.objectId);
      return { node, id: model.objectId, part: i ? model.parts[i - 1].key : '',
        position: node.getLocalPosition().clone(), rotation: node.getLocalRotation().clone() };
    });
  }).flat();
  const writes = { position: 0, rotation: 0 };
  const expectedRotation = new Quat();
  return {
    writes,
    countWrites() {
      const methods = ['setLocalPosition', 'setLocalRotation', 'setLocalEulerAngles'];
      for (const { node } of actors) for (const method of methods) {
        const apply = node[method];
        node[method] = function (...args) {
          writes[method === 'setLocalPosition' ? 'position' : 'rotation']++;
          return apply.call(this, ...args);
        };
      }
      return () => { for (const { node } of actors) for (const method of methods) delete node[method]; };
    },
    snapshot(frames) {
      const active = new Map(frames.map(frame => [frame.id + '/' + (frame.part ?? ''), frame]));
      return actors.map(({ node, id, part, position, rotation }) => {
        const key = id + '/' + part, frame = active.get(key);
        const p = node.getLocalPosition(), q = node.getLocalRotation();
        const [x, y, z] = frame?.position ?? [position.x, position.y, position.z];
        const expected = frame ? expectedRotation.setFromEulerAngles(...frame.rotation) : rotation;
        if (p.x !== x || p.y !== y || p.z !== z || !q.equals(expected)) throw Error('Unexpected local pose for ' + key);
        return [key, p.x, p.y, p.z, q.x, q.y, q.z, q.w, ...node.getWorldTransform().data];
      });
    }
  };
}

// Batch the same samples through the viewport animation entry point to resolve sub-millisecond costs.
// Scene traversal, sampling, preview rendering and pixel readback are outside this microbenchmark.
export function measureActorUpdates(port, samples, wall) {
  const averages = [];
  for (let batch = 0; batch < 22; batch++) {
    const start = wall();
    for (const sample of samples) port.animate(sample);
    if (batch >= 2) averages.push((wall() - start) / samples.length);
  }
  return averages;
}

// Use the playback timestamps and the production sampler without applying transforms or drawing.
export function measureActorSampling(project, times, playbackFrames, wall) {
  const sample = time => objectFrames(project.cinematography.objects, time, project.modeling.objects);
  for (let i = times.length - 1; i >= 0; i--) {
    if (JSON.stringify(sample(times[i])) !== JSON.stringify(playbackFrames[i]))
      throw Error('Reverse seek differs from playback at ' + times[i]);
  }
  const averages = [];
  const repetitions = 8;
  const expectedCount = playbackFrames.reduce((count, frames) => count + frames.length, 0) * repetitions;
  for (let batch = 0; batch < 22; batch++) {
    let count = 0;
    const start = wall();
    for (let repeat = 0; repeat < repetitions; repeat++)
      for (const time of times) count += sample(time).length;
    const elapsed = wall() - start;
    if (count !== expectedCount) throw Error('Missing actor samples');
    if (batch >= 2) averages.push(elapsed / (times.length * repetitions));
  }
  return averages;
}
