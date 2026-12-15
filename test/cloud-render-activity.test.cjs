const assert = require('node:assert/strict');
const { test } = require('node:test');
const { cloudRenderActivity } = require('../dist/node/shared/cloud-render-activity');

const seen = 1_000;

test('cover counts unopened cloud renders and live render jobs separately', () => {
  const activity = cloudRenderActivity([
    { requestId: 'video-ready', state: 'ready', completedAt: 1_500 },
    { requestId: 'video-seen', state: 'ready', completedAt: 1_000 },
    { requestId: 'video-rendering', state: 'rendering' },
    { requestId: 'video-preparing', state: 'preparing' },
    { requestId: 'video-paused', state: 'pollPaused' },
    { requestId: 'video-failed', state: 'failed', completedAt: 2_000 },
  ], [
    { source: 'cloud', state: 'ready', completedAt: 1_800 },
    { source: 'cloud', state: 'ready', completedAt: 900 },
    { source: 'local', state: 'ready', completedAt: 3_000 },
    { source: 'cloud', state: 'uploading', completedAt: 0 },
    { source: 'cloud', state: 'rendering', completedAt: 0 },
    { source: 'cloud', state: 'failed', completedAt: 2_500 },
    { source: 'cloud', state: 'savePending', completedAt: 0 },
  ], [
    { id: 'video-rendering', state: 'rendering' },
    { id: 'offline-ready', state: 'ready', completedAt: 1_200 },
  ], seen);

  assert.deepEqual(activity, {
    renderingVideos: 2,
    renderingImages: 2,
    unseenVideos: 2,
    unseenImages: 1,
    latestCompletion: 1_800,
  });
});

test('a zero completion time does not count as an unopened render', () => {
  const activity = cloudRenderActivity([
    { requestId: 'video', state: 'ready', completedAt: 0 },
  ], [
    { source: 'cloud', state: 'ready', completedAt: 0 },
  ], [], 0);
  assert.equal(activity.unseenVideos, 0);
  assert.equal(activity.unseenImages, 0);
  assert.equal(activity.latestCompletion, 0);
});
