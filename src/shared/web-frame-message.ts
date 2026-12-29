import type { WebFrame } from './web-scene-protocol';

type WebObject = WebFrame['objects'][number];

export type WebFrameMessage = { frame: WebFrame } | {
  frame: Omit<WebFrame, 'objects'>;
  objectUpdates: [index: number, fields: Partial<WebObject>][];
};

function sameField(a: WebObject[keyof WebObject], b: WebObject[keyof WebObject]) {
  return Object.is(a, b) || (Array.isArray(a) && Array.isArray(b) &&
    a.length === b.length && a.every((value, index) => Object.is(value, b[index])));
}

export function webFrameMessage(frame: WebFrame, previous?: WebFrame): WebFrameMessage {
  if (!previous || frame.revision !== previous.revision || frame.objects.length !== previous.objects.length) return { frame };
  const objectUpdates: [number, Partial<WebObject>][] = [];
  for (let index = 0; index < frame.objects.length; index++) {
    const object = frame.objects[index];
    const before = previous.objects[index];
    if (object === before) continue;
    if (object.objectId !== before.objectId) return { frame };
    const keys = Object.keys(object) as (keyof WebObject)[];
    if (keys.length !== Object.keys(before).length) return { frame };
    let fields: Partial<WebObject> | undefined;
    for (const key of keys) {
      if (!Object.hasOwn(before, key)) return { frame };
      if (!sameField(object[key], before[key])) Object.assign(fields ??= {}, { [key]: object[key] });
    }
    if (fields) objectUpdates.push([index, fields]);
  }
  const { objects: _objects, ...sample } = frame;
  return { frame: sample, objectUpdates };
}

export function sameWebFrame(frame: WebFrame, previous?: WebFrame) {
  if (!previous || frame.timeMs !== previous.timeMs) return false;
  const update = webFrameMessage(frame, previous);
  if (!('objectUpdates' in update) || update.objectUpdates.length) return false;
  const { objects: _objects, ...sample } = previous;
  return JSON.stringify(update.frame) === JSON.stringify(sample);
}
