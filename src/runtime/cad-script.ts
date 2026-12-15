import { z } from 'zod';
import { modelPart, point3 } from '../shared/modeling';

const coordinate = z.number().min(-10_000).max(10_000);
const mmPoint = z.tuple([coordinate, coordinate, coordinate]);
const dimension = z.number().positive().max(10_000);
const handle = z.number().int().min(0).max(63);
const edgeFilter = z.strictObject({
  plane: z.tuple([z.enum(['XY', 'XZ', 'YZ']), coordinate]),
  curve: z.enum(['line', 'circle']).nullable(),
  expect: z.number().int().min(1).max(256)
});
const operations = z.array(z.discriminatedUnion('op', [
  z.strictObject({ op: z.literal('rounded_rect'), width: dimension, depth: dimension, radius: dimension }),
  z.strictObject({ op: z.literal('extrude'), source: handle, height: dimension }),
  z.strictObject({ op: z.literal('box'), min: mmPoint, max: mmPoint }),
  z.strictObject({ op: z.literal('cylinder'), radius: dimension, length: dimension, origin: mmPoint,
    axis: z.union([z.enum(['X', 'Y', 'Z']), mmPoint.refine(axis => axis.some(value => value !== 0))]) }),
  z.strictObject({ op: z.literal('translate'), source: handle, offset: mmPoint }),
  z.strictObject({ op: z.enum(['cut', 'fuse', 'intersect']), source: handle, tool: handle }),
  z.strictObject({ op: z.enum(['fillet', 'chamfer']), source: handle, distance: dimension, edges: edgeFilter })
])).min(1).max(64);

export const cadPublish = z.strictObject({
  operations, result: handle,
  target: z.discriminatedUnion('mode', [
    z.strictObject({
      mode: z.literal('create'), resourceKey: z.string().min(1).max(128), name: z.string().min(1).max(100),
      position: point3, color: modelPart.shape.color
    }),
    z.strictObject({ mode: z.literal('replace'), objectId: z.string().min(1).max(128) })
  ]),
  partKey: modelPart.shape.key
});

export type CadOperation = z.infer<typeof operations>[number];
export type CadPlan = Pick<z.infer<typeof cadPublish>, 'operations' | 'result'>;

export const cadPython = `
class CadShape:
    def __init__(self, cad, handle):
        self.cad = cad
        self.handle = handle

    def extrude(self, height):
        return self.cad._add("extrude", source=self.handle, height=height)

    def translate(self, x=0, y=0, z=0):
        return self.cad._add("translate", source=self.handle, offset=[x, y, z])

    def _boolean(self, op, tool):
        return self.cad._add(op, source=self.handle, tool=self.cad._handle(tool))

    def cut(self, tool):
        return self._boolean("cut", tool)

    def fuse(self, tool):
        return self._boolean("fuse", tool)

    def intersect(self, tool):
        return self._boolean("intersect", tool)

    def edges(self, plane, expect, curve=None):
        return dict(source=self.handle, plane=list(plane), expect=expect, curve=curve)

    def _finish(self, op, distance, edges):
        if edges["source"] != self.handle:
            raise ValueError("Select edges on the shape you want to finish")
        selector = dict(plane=edges["plane"], expect=edges["expect"], curve=edges["curve"])
        return self.cad._add(op, source=self.handle, distance=distance, edges=selector)

    def fillet(self, radius, edges):
        return self._finish("fillet", radius, edges)

    def chamfer(self, distance, edges):
        return self._finish("chamfer", distance, edges)

class Cad:
    def __init__(self, units):
        if units != "mm":
            raise ValueError("CAD currently accepts millimetres")
        self.operations = []

    def _add(self, op, **fields):
        if len(self.operations) >= 64:
            raise ValueError("Maximum 64 CAD operations per plan")
        handle = len(self.operations)
        self.operations.append(dict(op=op, **fields))
        return CadShape(self, handle)

    def _handle(self, shape):
        if shape.cad is not self:
            raise ValueError("CAD shapes must use the same session")
        return shape.handle

    def rounded_rect(self, width, depth, radius):
        return self._add("rounded_rect", width=width, depth=depth, radius=radius)

    def box(self, min, max):
        return self._add("box", min=list(min), max=list(max))

    def cylinder(self, radius, length, origin=(0, 0, 0), axis="Z"):
        return self._add("cylinder", radius=radius, length=length, origin=list(origin),
                         axis=axis if isinstance(axis, str) else list(axis))

    def publish(self, shape, part_key, object_key=None, name=None, position=(0, 0, 0),
                color="#b9bec4", object_id=None):
        if object_id is not None:
            if object_key is not None or name is not None:
                raise ValueError("Supply only object_id and part_key when rebuilding a CAD part")
            target = dict(mode="replace", objectId=object_id)
        else:
            target = dict(mode="create", resourceKey=object_key, name=name, position=list(position), color=color)
        end = self._handle(shape)
        return publish_cad(json.dumps(dict(operations=self.operations[:end + 1], result=end,
                                           target=target, partKey=part_key)))
`;
