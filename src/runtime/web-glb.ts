import { Document, NodeIO, type Node, type vec4 } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { Quat } from '../shared/spatial-math';
import type { StudioProject, Vector3 } from '../shared/project';
import { objectPose } from '../shared/object-animation';
import { webAssets } from './web-resources';
import { instanceCopier } from './export-placed-assets';

function rotation(angles: Vector3): vec4 {
  const q = new Quat().setFromEulerAngles(...angles);
  return [q.x, q.y, q.z, q.w];
}

export async function webGlbDocument(project: StudioProject, sampleTime?: number, bake = true) {
  const manifest = project.webScene!;
  const assets = webAssets(project);
  const doc = new Document();
  const buffer = doc.createBuffer();
  const scene = doc.createScene(project.name);
  doc.getRoot().setDefaultScene(scene);
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  const copies = new Map<string, (node: Node) => void>();
  for (const [id, bytes] of assets) {
    const source = await io.binaryToJSON(bytes);
    if ([...(source.json.buffers ?? []), ...(source.json.images ?? [])].some(item => item.uri && !item.uri.startsWith('data:')))
      throw new Error('Web GLB requires embedded dependencies.');
    copies.set(id, instanceCopier(doc, await io.readJSON(source)));
  }
  let frames = 0;
  for (const object of manifest.objects) {
    if (!object.visible || !object.assetId) continue;
    const track = project.cinematography?.objects?.find(t => t.id === object.objectId);
    const pose = track && sampleTime !== undefined ? objectPose(track, sampleTime) : undefined;
    const node = doc.createNode(object.name).setExtras({ objectId: object.objectId })
      .setTranslation(pose?.position ?? object.position).setRotation(rotation(pose?.rotation ?? object.rotation))
      .setScale(pose?.scale ?? object.scale);
    scene.addChild(node);
    copies.get(object.assetId)!(node);
    if (!bake || !track || sampleTime !== undefined || !objectPose(track, 0)) continue;
    const end = Math.min(manifest.durationMs, track.segments?.at(-1)
      ? track.segments.at(-1)!.startMs + track.segments.at(-1)!.durationMs : track.keys.at(-1)?.time ?? 0);
    const count = Math.ceil(end * 30 / 1000) + 1;
    frames += count;
    if (frames > 2000000) throw new Error('Web animation too large to bake.');
    const times = Array.from({ length: count }, (_, i) => Math.min(i / 30, end / 1000));
    const samples = times.map(t => objectPose(track, t * 1000)!);
    const input = doc.createAccessor().setBuffer(buffer).setType('SCALAR').setArray(new Float32Array(times));
    const animation = doc.getRoot().listAnimations()[0] ?? doc.createAnimation('Timeline');
    for (const path of ['translation', 'rotation', 'scale'] as const) {
      const values = samples.flatMap(p => path === 'rotation' ? rotation(p.rotation)
        : path === 'translation' ? p.position : p.scale ?? object.scale);
      const output = doc.createAccessor().setBuffer(buffer).setType(path === 'rotation' ? 'VEC4' : 'VEC3')
        .setArray(new Float32Array(values));
      const sampler = doc.createAnimationSampler().setInput(input).setOutput(output);
      animation.addSampler(sampler).addChannel(doc.createAnimationChannel()
        .setTargetNode(node).setTargetPath(path).setSampler(sampler));
    }
  }
  if (!scene.listChildren().length) throw new Error('No visible bound GLB assets to export.');
  return { io, doc };
}
