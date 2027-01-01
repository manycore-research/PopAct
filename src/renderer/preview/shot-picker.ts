import { hoverRGB, selectedRGB } from '../viewport-controls/selection-colors';
import { MeshInstance, Picker, type AppBase, type CameraComponent, type Layer } from 'playcanvas';
import type { ReferenceTarget, SceneReference } from '../agents/agent-references';

type ResolveMesh = (mesh: MeshInstance) => ReferenceTarget | undefined;
type Target = ReferenceTarget & Pick<SceneReference, 'parts'>;

// A paused shot only needs one visibility pass. Keep the frontmost mesh per
// pixel so hover can run without a GPU readback on every pointer movement.
export class ShotPicker extends Picker {
  private capture?: (pixels: Uint8Array, decode: (rgba: Uint8Array) => MeshInstance | undefined) => void;

  override decodePixels(pixels: Uint8Array, mapping: Map<number, MeshInstance>) {
    if (!this.capture) return super.decodePixels(pixels, mapping);
    this.capture(pixels, rgba => {
      const mesh = super.decodePixels(rgba, mapping)[0];
      return mesh instanceof MeshInstance ? mesh : undefined;
    });
    return [];
  }

  snapshot(app: AppBase, camera: CameraComponent, world: Layer, aspect: number, resolve: ResolveMesh, maxEdge = 960) {
    const width = Math.max(1, Math.round(maxEdge * Math.min(1, aspect)));
    const height = Math.max(1, Math.round(maxEdge * Math.min(1, 1 / aspect)));
    let frame: ShotMask | undefined;
    this.resize(width, height);
    this.prepare(camera, app.scene, [world]);
    this.capture = (pixels, decode) => {
      const ids = new Uint32Array(pixels.buffer, pixels.byteOffset, width * height);
      const keys = new Map<number, ReferenceTarget | undefined>();
      for (let i = 0; i < ids.length; i++) {
        if (keys.has(ids[i])) continue;
        const mesh = decode(pixels.subarray(i * 4, i * 4 + 4));
        keys.set(ids[i], mesh && resolve(mesh));
      }
      frame = new ShotMask(width, height, ids, keys);
    };
    try {
      this.getSelection(0, 0, width, height);
      return frame;
    } finally {
      this.capture = undefined;
    }
  }
}

export class ShotMask {
  constructor(readonly width: number, readonly height: number, private ids: Uint32Array,
    private keys: Map<number, ReferenceTarget | undefined>) {}

  hit(x: number, y: number) {
    const col = Math.min(this.width - 1, Math.floor(x * this.width));
    const row = Math.min(this.height - 1, Math.floor(y * this.height));
    return this.keys.get(this.ids[(this.height - 1 - row) * this.width + col]);
  }

  private bounds?: Map<number, { left: number; right: number; top: number; bottom: number }>;

  private matches(target: Target, hit: ReferenceTarget) {
    return target.kind === 'object' ? target.id === (hit.ownerId ?? hit.id) :
      target.ownerId === hit.ownerId && (target.id === hit.id || target.parts?.includes(hit.id));
  }

  visibleBounds(target: Target) {
    const { width, height, ids } = this;
    if (!this.bounds) {
      this.bounds = new Map();
      for (let i = 0; i < ids.length; i++) {
        const box = this.bounds.get(ids[i]);
        const x = i % width, y = height - 1 - Math.floor(i / width);
        if (!box) this.bounds.set(ids[i], { left: x, right: x, top: y, bottom: y });
        else {
          box.left = Math.min(box.left, x);
          box.right = Math.max(box.right, x);
          box.top = Math.min(box.top, y);
          box.bottom = Math.max(box.bottom, y);
        }
      }
    }
    let left = width, top = height, right = -1, bottom = -1;
    for (const [id, hit] of this.keys) {
      const box = this.bounds.get(id);
      if (!box || !hit || !this.matches(target, hit)) continue;
      left = Math.min(left, box.left);
      top = Math.min(top, box.top);
      right = Math.max(right, box.right);
      bottom = Math.max(bottom, box.bottom);
    }
    if (right < 0) return;
    return { left: left / width, right: (right + 1) / width, top: top / height, bottom: (bottom + 1) / height };
  }

  anchor(target: Target) {
    const box = this.visibleBounds(target);
    if (box) return { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  }

  paint(canvas: HTMLCanvasElement, selected: Target[], hover?: Target, saved: Target[] = [], referenced: Target[] = []) {
    // A part hover temporarily replaces the owner's outline, never the selection.
    const visible = selected.filter(t => !(hover?.ownerId && t.kind === 'object' && t.id === hover.ownerId) &&
      !referenced.some(ref => ref.id === t.id && ref.kind === t.kind && ref.ownerId === t.ownerId));
    const included = new Map<number, number>();
    for (const [id, hit] of this.keys) {
      if (!hit) continue;
      if (visible.some(t => this.matches(t, hit))) included.set(id, 3);
      else if (hover && this.matches(hover, hit)) included.set(id, 2);
      else if (saved.some(t => this.matches(t, hit))) included.set(id, 1);
    }
    const { width, height, ids } = this;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx || !included.size) return;
    const image = ctx.createImageData(width, height);
    const data = image.data;
    for (let r = 0; r < height; r++) {
      for (let c = 0; c < width; c++) {
        const i = r * width + c;
        const level = included.get(ids[i]);
        if (!level) continue;
        const edge = !c || c === width - 1 || included.get(ids[i - 1]) !== level || included.get(ids[i + 1]) !== level ||
          included.get(ids[i - width]) !== level || included.get(ids[i + width]) !== level;
        if (!edge && level !== 1) continue;
        const out = ((height - 1 - r) * width + c) * 4;
        const rgb = level === 2 ? hoverRGB : selectedRGB;
        data[out] = rgb[0];
        data[out + 1] = rgb[1];
        data[out + 2] = rgb[2];
        data[out + 3] = edge ? 255 : 37;
      }
    }
    ctx.putImageData(image, 0, 0);
  }

  selectedAt(x: number, y: number, selected: Target[]) {
    const hit = this.hit(x, y);
    return hit && selected.find(target => this.matches(target, hit));
  }

  referenceBoxes(referenced: Target[], width: number, height: number) {
    const frames = new Map<string, { target: Target; kind: 'box'; from: { x: number; y: number }; to: { x: number; y: number } }>();
    if (width < 6 || height < 6) return [];
    for (const target of referenced) {
      const key = JSON.stringify([target.kind, target.ownerId, target.id]);
      if (frames.has(key)) continue;
      const box = this.visibleBounds(target);
      if (!box) continue;
      frames.set(key, {
        target, kind: 'box',
        from: { x: Math.max(2 / width, box.left - 4 / width), y: Math.max(2 / height, box.top - 4 / height) },
        to: { x: Math.min(1 - 2 / width, box.right + 4 / width), y: Math.min(1 - 2 / height, box.bottom + 4 / height) }
      });
    }
    return [...frames.values()];
  }
}

// Share the original vertex/index buffers. Give each contiguous range its own
// pick ID for this pass only; normal rendering still uses the merged instance.
export function withPartPicks<T>(world: Layer, rangesFor: (mesh: MeshInstance) =>
  readonly { end: number; key: string }[] | undefined, read: (parts: Map<MeshInstance, string>) => T): T {
  const originals: MeshInstance[] = [];
  const parts = new Map<MeshInstance, string>();
  const temporary: MeshInstance[] = [];
  try {
    for (const source of world.meshInstances) {
      if (!source.pick || !source.visible || !source.mesh || !source.material) continue;
      const ranges = rangesFor(source);
      if (!ranges || ranges.length < 2) continue;
      originals.push(source);
      source.pick = false;
      let start = 0;
      for (const { end, key } of ranges) {
        if (end <= start) continue;
        const proxy = new MeshInstance(source.mesh, source.material, source.node);
        temporary.push(proxy);
        parts.set(proxy, key);
        const commands = proxy.setMultiDraw(null, 1)!;
        commands.add(0, end - start, 1, start);
        commands.update(1);
        commands.validUntilVersion = source.mesh.device.drawCommandsVersion;
        start = end;
      }
    }
    if (temporary.length) world.addMeshInstances(temporary, true);
    return read(parts);
  } finally {
    if (temporary.length) world.removeMeshInstances(temporary, true);
    for (const source of originals) source.pick = true;
    for (const proxy of temporary) proxy.destroy();
  }
}
