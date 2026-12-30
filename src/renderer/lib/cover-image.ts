const webpPrefix = 'data:image/webp;base64,';
const maxBytes = 30 * 1024;

export function encodeCover(canvas: HTMLCanvasElement) {
  if (canvas.width < 2 || canvas.height < 2 || canvas.getContext('webgl2')?.isContextLost())
    throw new Error('Viewport is unavailable.');
  const thumbnail = document.createElement('canvas');
  const context = thumbnail.getContext('2d');
  if (!context) throw new Error('Could not create project cover.');
  // Preserve the framing and reduce the resolution further for unusually detailed scenes.
  for (const maxSide of [320, 240, 160, 80]) {
    const scale = Math.min(1, maxSide / Math.max(canvas.width, canvas.height));
    thumbnail.width = Math.max(1, Math.round(canvas.width * scale));
    thumbnail.height = Math.max(1, Math.round(canvas.height * scale));
    context.drawImage(canvas, 0, 0, thumbnail.width, thumbnail.height);
    const image = thumbnail.toDataURL('image/webp', 0.6);
    if (!image.startsWith(webpPrefix)) throw new Error('Could not encode WebP cover.');
    if (image.length - webpPrefix.length <= maxBytes * 4 / 3) return image;
  }
  throw new Error('Could not fit the cover within the thumbnail budget.');
}
