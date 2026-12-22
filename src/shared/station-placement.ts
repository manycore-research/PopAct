// LuxReal station placement in the client's Y-up world coordinates.
interface Vector {
  x: number;
  y: number;
  z: number;
}
const dot = (a: Vector, b: Vector) => a.x * b.x + a.y * b.y + a.z * b.z;

const MIN_VERTICAL_COMPONENT = Math.sin((0.25 * Math.PI) / 180);
const MAX_PLACEMENT_DISTANCE = 100;
const BOUNDARY_SEARCH_STEPS = 22;

interface PlacementClipRange {
  near: number;
  far: number;
  forward: Vector;
}

interface PlacementBoundaryOptions {
  height: number;
  clip?: PlacementClipRange;
}

function rowsWithinRange(bottom: number, top: number, min: number, max: number) {
  if (bottom === top) return bottom >= min && bottom <= max ? ([0, 1] as const) : undefined;
  const minRow = (min - bottom) / (top - bottom);
  const maxRow = (max - bottom) / (top - bottom);
  const first = Math.max(0, Math.min(minRow, maxRow));
  const last = Math.min(1, Math.max(minRow, maxRow));
  return first <= last ? ([first, last] as const) : undefined;
}

/** Intersect the editor ray with the last confirmed station's horizontal plane. */
export function shotPlacementPoint(origin: Vector, direction: Vector, height: number) {
  const directionLength = Math.hypot(direction.x, direction.z, direction.y);
  if (Math.abs(direction.y) < directionLength * MIN_VERTICAL_COMPONENT) return;

  const parameter = (height - origin.y) / direction.y;
  const distance = parameter * directionLength;
  if (!(distance > 0 && distance <= MAX_PLACEMENT_DISTANCE)) return;

  const point = {
    x: origin.x + direction.x * parameter,
    z: origin.z + direction.z * parameter,
    y: height
  };
  return Object.values(point).every(Number.isFinite) ? point : undefined;
}

/** Perspective rays share an origin. Unnormalized directions vary linearly up the column. */
export function perspectivePlacementBoundaryPoint(
  origin: Vector,
  bottom: Vector,
  top: Vector,
  pointerRow: number,
  { height, clip }: PlacementBoundaryOptions
) {
  let first = 0;
  let last = 1;
  if (clip) {
    // At a fixed unprojection depth, view depth is proportional to the
    // intersection parameter. Convert the clip planes into bounds on ray Y.
    const heightDelta = height - origin.y;
    const sign = Math.sign(heightDelta);
    const depth = Math.abs(heightDelta) * dot(bottom, clip.forward);
    const visible = rowsWithinRange(sign * bottom.y, sign * top.y, depth / clip.far, depth / clip.near);
    if (!visible) return;
    [first, last] = visible;
  }
  const delta = { x: top.x - bottom.x, y: top.y - bottom.y, z: top.z - bottom.z };
  const pointAt = (row: number) =>
    shotPlacementPoint(
      origin,
      { x: bottom.x + delta.x * row, y: bottom.y + delta.y * row, z: bottom.z + delta.z * row },
      height
    );
  let inside = first;
  let point = pointAt(inside);
  if (!point) {
    inside = last;
    point = pointAt(inside);
  }
  if (!point) {
    // A valid band can lie wholly inside the viewport. Its steepest ray is a
    // stationary point of the normalized vertical component along the column.
    const baseDotDelta = dot(bottom, delta);
    inside =
      (bottom.y * baseDotDelta - delta.y * dot(bottom, bottom)) /
      (delta.y * baseDotDelta - bottom.y * dot(delta, delta));
    if (!(inside > first && inside < last)) return;
    point = pointAt(inside);
    if (!point) return;
  }

  // Valid rays form one interval. Use a fixed endpoint on the pointer side so
  // pushing farther up or down returns the same world position at this X.
  let outside = pointerRow < inside ? first : last;
  const edge = pointAt(outside);
  if (edge) return edge;
  for (let step = 0; step < BOUNDARY_SEARCH_STEPS; step++) {
    const middle = (inside + outside) / 2;
    const candidate = pointAt(middle);
    if (candidate) {
      inside = middle;
      point = candidate;
    } else outside = middle;
  }
  return point;
}
