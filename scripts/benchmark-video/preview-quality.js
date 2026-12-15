// Compare at the physical display size so a small backing canvas cannot serve as its own reference.
export function atDisplaySize(canvas, width, height) {
  const copy = document.createElement('canvas');
  copy.width = width;
  copy.height = height;
  const ctx = copy.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, width, height);
  return { canvas: copy, pixels: ctx.getImageData(0, 0, width, height).data };
}

function luminance(rgb, i) {
  return .2126 * rgb[i] + .7152 * rgb[i + 1] + .0722 * rgb[i + 2];
}

export function quality(reference, actual, width) {
  let error = 0, referenceEdges = 0, actualEdges = 0;
  for (let i = 0; i < reference.length; i += 4) {
    for (let c = 0; c < 3; c++) error += Math.abs(reference[i+c] - actual[i+c]);
    const ref = luminance(reference, i), value = luminance(actual, i);
    function edge(j) {
      const delta = Math.abs(ref - luminance(reference, j));
      if (delta < 16) return;
      referenceEdges += delta;
      actualEdges += Math.abs(value - luminance(actual, j));
    }
    if ((i / 4 + 1) % width !== 0) edge(i + 4);
    if (i + width * 4 < reference.length) edge(i + width * 4);
  }
  if (!referenceEdges) throw Error('Native reference has no measurable edges');
  return { rgbMae: error / (reference.length / 4 * 3), edgeContrastRatio: actualEdges / referenceEdges };
}

// Detail is magnified with nearest-neighbour sampling to expose the physical pixels.
export function comparisonImage(reference, actual, yaw) {
  const out = document.createElement('canvas');
  out.width = 800; out.height = 430;
  const ctx = out.getContext('2d');
  ctx.fillStyle = '#f6f7f9'; ctx.fillRect(0, 0, out.width, out.height);
  const { width, height } = reference;
  const w = 96, h = 52, x = Math.round(width * .40), y = Math.round(height * .23);
  for (const [index, source] of [reference, actual].entries()) {
    const left = 10 + index * 400;
    ctx.fillStyle = '#182028'; ctx.font = '16px system-ui';
    ctx.fillText((index ? 'Preview' : 'Native reference') + '  |  ' + yaw + '°', left, 22);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(source, left, 34, 384, 216);
    ctx.strokeStyle = '#e83d64';
    ctx.strokeRect(left + x / width * 384, 34 + y / height * 216, w / width * 384, h / height * 216);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(source, x, y, w, h, left, 260, w * 3, h * 3);
  }
  return out.toDataURL('image/png');
}
