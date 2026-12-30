// Sample a 30 fps timeline independently of the monitor's refresh rate.
function summarizePlayback(samples, elapsedMs, fromMs, toMs) {
  if (!(elapsedMs > 0 && toMs > fromMs)) throw Error('Invalid playback window');
  const count = Math.ceil((toMs - fromMs) * 30 / 1000);
  const seen = new Set();
  const drawn = [];
  for (const sample of samples) {
    if (sample.time < fromMs || sample.time > toMs) continue;
    const frame = Math.min(count - 1, Math.floor((sample.time - fromMs) * 30 / 1000));
    if (seen.has(frame)) continue;
    seen.add(frame);
    drawn.push(sample);
  }
  const frames = drawn.length;
  const fps = frames * 1000 / elapsedMs;
  if (frames < 2) return { frames, fps };
  const gaps = drawn.slice(1).map((sample, i) => sample.rendered - drawn[i].rendered).sort((a, b) => a - b);
  const seconds = Array.from({ length: Math.ceil((toMs - fromMs) / 1000) }, () => 0);
  for (const frame of drawn) seconds[Math.min(seconds.length - 1, Math.floor((frame.time - fromMs) / 1000))]++;
  return { frames, fps, p95Ms: gaps[Math.ceil(gaps.length * .95) - 1], maxMs: gaps.at(-1),
    overBudget: gaps.filter(ms => ms > 1000 / 30).length, framesPerSecond: seconds };
}

module.exports = { summarizePlayback };
