import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import type { Drawing, EdgeFinder, Shape3D } from 'replicad';
import { scriptMesh } from '../shared/script-mesh';
import { loadCadKernel } from './cad-kernel';
import type { CadOperation, CadPlan } from './cad-script';
import { vector } from './scene-coordinates';

type Value = { kind: 'profile'; value: Drawing } | { kind: 'solid'; value: Shape3D };
type Mesh = ReturnType<typeof scriptMesh.parse>;
type Reply = { meshes: Mesh[] } | { error: string };

function solid(values: Value[], handle: number) {
  const entry = values[handle];
  if (entry?.kind !== 'solid') throw new Error('Expected an earlier solid at handle ' + handle);
  return entry.value;
}

async function evaluate(plans: CadPlan[]): Promise<Mesh[]> {
  const { cad, oc } = await loadCadKernel();
  return plans.map(({ operations, result }, planIndex) => {
    const values: Value[] = [];
    function evaluateSolid(step: Exclude<CadOperation, { op: 'rounded_rect' }>) {
      switch (step.op) {
        case 'box':
          if (step.min.some((value, axis) => value >= step.max[axis])) {
            throw new Error('Box maximum must exceed its minimum on every axis');
          }
          return cad.makeBox(step.min, step.max);
        case 'cylinder':
          return cad.makeCylinder(step.radius, step.length, step.origin, step.axis);
        case 'extrude': {
          const entry = values[step.source];
          if (entry?.kind !== 'profile') throw new Error('Extrude requires an earlier planar profile');
          return entry.value.sketchOnPlane('XY').extrude(step.height);
        }
        case 'translate':
          return solid(values, step.source).translate(step.offset);
        case 'cut':
        case 'fuse':
        case 'intersect':
          return solid(values, step.source)[step.op](solid(values, step.tool));
        case 'fillet':
        case 'chamfer': {
          const shape = solid(values, step.source);
          const { plane: [plane, offset], curve, expect } = step.edges;
          const normal = plane === 'XY' ? 'z' : plane === 'XZ' ? 'y' : 'x';
          function select(finder: EdgeFinder) {
            if (curve) finder.ofCurveType(curve === 'circle' ? 'CIRCLE' : 'LINE');
            return finder.when(({ element }) => {
              const points = [element.startPoint, element.endPoint, element.pointAt(.25),
                element.pointAt(.5), element.pointAt(.75)];
              try { return points.every(point => Math.abs(point[normal] - offset) < 1e-5); }
              finally { points.forEach(point => point.delete()); }
            });
          }
          const finder = select(new cad.EdgeFinder());
          try {
            const edges = finder.find(shape);
            const count = edges.length;
            edges.forEach(edge => edge.delete());
            if (count !== expect) {
              throw new Error('Expected ' + expect + ' edges but selected ' + count);
            }
          } finally { finder.delete(); }
          return step.op === 'fillet' ? shape.fillet(step.distance, select) : shape.chamfer(step.distance, select);
        }
      }
    }
    try {
      for (const [index, step] of operations.entries()) {
        try {
          if (step.op === 'rounded_rect') {
            if (2 * step.radius >= Math.min(step.width, step.depth)) {
              throw new Error('Rounded rectangle radius must be smaller than half its short side');
            }
            values.push({ kind: 'profile', value: cad.drawRoundedRectangle(step.width, step.depth, step.radius) });
          } else {
            const value = evaluateSolid(step);
            if (!cad.isShape3D(value)) {
              value.delete();
              throw new Error('Operation did not produce a 3D shape');
            }
            values.push({ kind: 'solid', value });
          }
        } catch (error) {
          throw new Error('CAD part ' + (planIndex + 1) + ', operation ' + (index + 1) + ' (' + step.op + '): ' + message(error));
        }
      }
      const shape = solid(values, result);
      const analyzer = new oc.BRepCheck_Analyzer(shape.wrapped, true, false, false);
      try {
        if (!analyzer.IsValid() || cad.measureVolume(shape) <= 0) {
          throw new Error('CAD operations did not produce a valid solid');
        }
      } finally { analyzer.delete(); }
      const mesh = shape.mesh({ tolerance: 0.05, angularTolerance: 0.15 });
      function convert(values: number[], scale: number) {
        const result: number[] = [];
        for (let i = 0; i < values.length; i += 3) {
          result.push(...vector([values[i] * scale, values[i + 1] * scale, values[i + 2] * scale], 'load'));
        }
        return result;
      }
      return scriptMesh.parse({ kind: 'script-mesh', positions: convert(mesh.vertices, .001),
        normals: convert(mesh.normals, 1), indices: mesh.triangles });
    } finally {
      for (const entry of values.reverse()) {
        if (entry.kind === 'solid') entry.value.delete();
      }
    }
  });
}

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export function buildCadParts(plans: CadPlan[]): Promise<Mesh[]> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: plans });
    const timeout = setTimeout(() => {
      void worker.terminate();
      reject(new Error('CAD geometry exceeded the 15 second limit'));
    }, 15_000);
    worker.once('message', (reply: Reply) => {
      clearTimeout(timeout);
      if ('error' in reply) reject(new Error(reply.error));
      else resolve(reply.meshes);
    });
    worker.once('error', error => {
      clearTimeout(timeout);
      reject(error);
    });
    worker.once('exit', code => {
      clearTimeout(timeout);
      reject(new Error('CAD worker exited without a result (' + code + ')'));
    });
  });
}

if (!isMainThread && require.main === module) {
  void evaluate(workerData).then(
    meshes => parentPort!.postMessage({ meshes } satisfies Reply),
    error => parentPort!.postMessage({ error: message(error) } satisfies Reply)
  );
}
