import type { StudioProject } from './project';

export const deliveryFormats = ['o3studio', 'html', 'zip', 'glb', 'blend', 'mp4', 'mov', 'png'] as const;
export type DeliveryFormat = typeof deliveryFormats[number];
type Grade = 'full' | 'converted' | 'partial' | 'missing' | 'unknown';
type Reason = 'archive' | 'player' | 'raster' | 'asset' | 'procedural' | 'motion' | 'action' | 'properties'
  | 'camera' | 'effect' | 'unverified' | 'preview' | 'noAssets';
interface Finding {
  reason: Reason;
  visual: Grade;
  editable: Grade;
  name?: string;
  objectId?: string;
}

export function checkDelivery(project: StudioProject, format: DeliveryFormat, objectId?: string) {
  const scene = project.webScene!;
  const findings: Finding[] = [];
  let blocked = false;
  function add(reason: Reason, visual: Grade, editable: Grade, name?: string, id?: string) {
    findings.push({ reason, visual, editable, name, objectId: id });
  }
  if (format === 'o3studio') add('archive', 'full', 'full');
  else if (format === 'html' || format === 'zip') add('player', 'full', 'missing');
  else if (format !== 'glb' && format !== 'blend') {
    blocked = scene.mode === 'preview';
    if (blocked) add('preview', 'missing', 'missing');
    else add('raster', 'converted', 'missing');
  } else {
    const visible = scene.objects.filter(o => o.visible && (!objectId || o.objectId === objectId));
    const tracks = new Map(project.cinematography?.objects?.map(t => [t.id, t]));
    for (const o of visible) {
      const id = o.objectId;
      if (!o.assetId) {
        add('procedural', 'missing', 'missing', o.name, id);
        continue;
      }
      add('asset', 'converted', 'converted', o.name, id);
      const track = tracks.get(id);
      if (track && (track.keys.length || track.segments?.length))
        add('motion', 'converted', 'partial', o.name, id);
      for (const action of o.actions) {
        const used = track?.clips?.some(clip => clip.actionId === action.id);
        add('action', used ? 'missing' : 'unknown', 'missing', o.name + ' / ' + action.name, id);
      }
      if (o.properties.length) add('properties', 'partial', 'missing', o.name, id);
    }
    if (!objectId) {
      const camera = format === 'blend' && scene.camera === 'studio' && project.cinematography?.cameras.length;
      add('camera', camera ? 'converted' : 'missing', camera ? 'partial' : 'missing');
      for (const effect of scene.effects) add('effect', 'missing', 'missing', effect);
      add('unverified', 'unknown', 'unknown');
    }
    blocked = !visible.some(o => o.assetId);
    if (blocked) add('noAssets', 'missing', 'missing');
  }
  return {
    format, projectId: project.projectId, revision: project.revision, sourceHash: scene.sourceHash,
    findings, blocked, visualVerified: false, alternative: 'o3studio',
    needsConfirmation: !blocked && findings.some(f => f.visual !== 'full' || f.editable !== 'full')
  };
}
