import { cadPanel, cadPanelRecipe, type CadPanelRecipe } from '../shared/cad-panel';
import type { AnyShape, ShapeMesh } from 'replicad';

import { loadCadKernel } from './cad-kernel';

function meshInMetres(mesh: ShapeMesh, thickness: number) {
  // The panel stands in local XY, with the front face at local Z = 0.
  return mesh.vertices.map((value, i) => (value - (i % 3 === 2 ? thickness : 0)) / 1000 || 0);
}

export async function buildCadPanel(input: CadPanelRecipe) {
  const recipe = cadPanelRecipe.parse(input);
  const { width, height, thickness, slot, hole, additionalSlots = [], additionalHoles = [], chamfer } = recipe;
  const { oc, cad } = await loadCadKernel();
  const shapes: AnyShape[] = [];
  function keep<T extends AnyShape>(shape: T) {
    shapes.push(shape);
    return shape;
  }
  try {
    const blank = keep(cad.makeBox([-width / 2, -height / 2, 0], [width / 2, height / 2, thickness]));
    let drilled = blank;
    for (const { left, right, bottom, top } of [slot, ...additionalSlots]) {
      const tool = keep(cad.makeBox([left, bottom, -1], [right, top, thickness + 1]));
      drilled = keep(drilled.cut(tool));
    }
    for (const { x, y, radius } of [hole, ...additionalHoles]) {
      const tool = keep(cad.makeCylinder(radius, thickness + 2, [x, y, -1]));
      drilled = keep(drilled.cut(tool));
    }
    const finished = keep(drilled.chamfer(chamfer, edges => edges.inPlane('XY', thickness)));
    const analyzer = new oc.BRepCheck_Analyzer(finished.wrapped, true, false, false);
    try {
      if (!analyzer.IsValid(finished.wrapped)) throw new Error('OCCT returned an invalid panel solid.');
    } finally {
      analyzer.delete();
    }
    const mesh = finished.mesh({ tolerance: 0.05, angularTolerance: 0.15 });
    return cadPanel.parse({
      kind: 'cad-panel', recipe, positions: meshInMetres(mesh, thickness),
      normals: mesh.normals.map(value => value || 0), indices: mesh.triangles
    });
  } finally {
    for (const shape of shapes.reverse()) shape.delete();
  }
}
