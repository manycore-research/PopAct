const { subscribeScene } = require('../../dist/node/shared/scene-subscription');
const subscription = subscribeScene(window.studio, scene => {
  if (scene) window.benchmarkAck({
    count: scene.modeling.objects.length,
    selection: scene.selectedObjectId,
    view: scene.requestedView?.preset
  });
}, () => window.benchmarkAck({ error: 'Scene recovery failed' }));
subscription.ready.then(() => window.benchmarkAck({ ready: true }));
