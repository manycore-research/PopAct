export interface VideoPixels {
  id: number;
  pixels: Uint8ClampedArray<ArrayBuffer>;
  width: number;
  height: number;
  aspect?: number;
  transparent?: boolean;
}

// Chromium samples a WebGL canvas differently from an ImageData upload at fractional
// edges. Preserve the shooting viewport's drawImage path when fitting a different aspect.
function webglImage() {
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false });
  if (!gl) throw new Error('Could not create the video composition context.');
  const source = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, source);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, gl.createFramebuffer());
  gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, source, 0);
  let textureWidth = 0, textureHeight = 0;
  return (pixels: Uint8ClampedArray<ArrayBuffer>, width: number, height: number) => {
    if (gl.isContextLost()) throw new Error('Video composition context was lost.');
    if (textureWidth !== width || textureHeight !== height) {
      canvas.width = width;
      canvas.height = height;
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      if (gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Incomplete video composition framebuffer.');
      textureWidth = width;
      textureHeight = height;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    }
    gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    return canvas;
  };
}

function drawingSurface(width: number, height: number, cpu: boolean, current?: OffscreenCanvasRenderingContext2D, alpha = false) {
  if (current?.canvas.width === width && current.canvas.height === height) return current;
  const ctx = new OffscreenCanvas(width, height).getContext('2d', { alpha, willReadFrequently: cpu });
  if (!ctx) throw new Error('Could not create the PNG encoding canvas.');
  return ctx;
}

let image: OffscreenCanvasRenderingContext2D | undefined;
let particleImage: OffscreenCanvasRenderingContext2D | undefined;
let composition: OffscreenCanvasRenderingContext2D | undefined;
let upload: ReturnType<typeof webglImage> | undefined;

function drawFrame({ pixels, width, height, aspect, transparent }: VideoPixels) {
  if (aspect && Math.abs(width - height * aspect) > 2) {
    composition = drawingSurface(width, height, false, composition);
    upload ??= webglImage();
    const w = Math.min(width, height * aspect), h = w / aspect;
    composition.fillStyle = 'black';
    composition.fillRect(0, 0, width, height);
    composition.drawImage(upload(pixels, width, height), (width - w) / 2, (height - h) / 2, w, h);
    return composition.canvas;
  }
  let output;
  if (transparent) {
    // Source-over on a transparent framebuffer produces premultiplied RGB.
    for (let i = 0; i < pixels.length; i += 4) {
      const alpha = pixels[i + 3];
      if (alpha === 0 || alpha === 255) continue;
      for (let channel = i; channel < i + 3; channel++) pixels[channel] *= 255 / alpha;
    }
    particleImage = drawingSurface(width, height, true, particleImage, true);
    output = particleImage;
  } else {
    image = drawingSurface(width, height, true, image);
    output = image;
  }
  // WebGL returns the bottom row first. Flip the transferred buffer in place.
  const stride = width * 4, scratch = new Uint8ClampedArray(stride);
  for (let top = 0, bottom = pixels.length - stride; top < bottom; top += stride, bottom -= stride) {
    scratch.set(pixels.subarray(top, top + stride));
    pixels.copyWithin(top, bottom, bottom + stride);
    pixels.set(scratch, bottom);
  }
  output.putImageData(new ImageData(pixels, width, height), 0, 0);
  return output.canvas;
}

self.onmessage = async ({ data }: MessageEvent<VideoPixels>) => {
  const { id } = data;
  try {
    const blob = await drawFrame(data).convertToBlob({ type: 'image/png' });
    const png = await blob.arrayBuffer();
    self.postMessage({ id, png }, { transfer: [png] });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  }
};
