const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  galleryArrivalEnd, galleryArrivalFlyMs, galleryArrivalHoldMs, galleryArrivalPose, galleryArrivalStart,
} = require('../dist/node/shared/gallery-arrival');

const viewport = { width: 1000, height: 800 };

test('the arrival card fills most of the viewport and keeps the media aspect', () => {
  const wide = galleryArrivalStart(viewport, 2);
  assert.ok(Math.abs(wide.width / wide.height - 2) < 1e-9);
  assert.ok(wide.width <= viewport.width * 0.86);
  assert.ok(wide.height <= viewport.height * 0.78);
  assert.ok(Math.abs(wide.left + wide.width / 2 - viewport.width / 2) < 1e-9);
  const portrait = galleryArrivalStart(viewport, 0.5);
  assert.ok(Math.abs(portrait.width / portrait.height - 0.5) < 1e-9);
  assert.equal(portrait.height, viewport.height * 0.78);
  const square = galleryArrivalStart(viewport, 0);
  assert.equal(square.width, square.height);
});

test('the card holds, then lands exactly on the gallery button', () => {
  const start = galleryArrivalStart(viewport, 16 / 9);
  const end = galleryArrivalEnd({ left: 900, top: 12, width: 32, height: 32 });
  const held = galleryArrivalPose(start, end, galleryArrivalHoldMs);
  assert.deepEqual(held.rect, start);
  assert.equal(held.backdrop, 0.45);
  const early = galleryArrivalPose(start, end, galleryArrivalHoldMs + galleryArrivalFlyMs * 0.2);
  assert.ok(early.rect.width < start.width && early.rect.width > end.width);
  assert.ok(early.backdrop > 0 && early.backdrop < 0.45);
  const landed = galleryArrivalPose(start, end, galleryArrivalHoldMs + galleryArrivalFlyMs);
  assert.equal(landed.rect.left, end.left);
  assert.equal(landed.rect.top, end.top);
  assert.equal(landed.rect.width, end.width);
  assert.equal(landed.rect.height, end.height);
  assert.equal(landed.rect.radius, 16);
  assert.equal(landed.backdrop, 0);
});
