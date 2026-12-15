export type ShotScreenRect = { left: number; top: number; width: number; height: number };
interface ScreenPoint {
  x: number;
  y: number;
}
export interface ScreenSegment {
  id: string;
  from: ScreenPoint;
  to: ScreenPoint;
}
export interface ModeStation extends ScreenPoint {
  id: string;
  first?: boolean;
}
export interface ShotModePlacement {
  center: ScreenPoint;
  anchorId: string;
  offset: ScreenPoint;
}
const GAP = 8;
const STATION_CLEARANCE = 24;
const REENTRY_INSET = 16;
const EDGE_STEP = 32;
const SEGMENT_CELL = 48;
const SEGMENT_LIMIT = 12;
const EDGE_ANCHOR = 'edge';
const STATION_DIRECTIONS = [
  { x: 0, y: -1 },
  { x: 0, y: 1 },
  { x: 1, y: 0 },
  { x: -1, y: 0 },
];
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const distance = (a: ScreenPoint, b: ScreenPoint) => Math.hypot(a.x - b.x, a.y - b.y);

function clipAxis(start: number, end: number, min: number, max: number, interval: number[]) {
  const delta = end - start;
  if (Math.abs(delta) < 1e-8) return start >= min && start <= max;
  const a = (min - start) / delta;
  const b = (max - start) / delta;
  interval[0] = Math.max(interval[0], Math.min(a, b));
  interval[1] = Math.min(interval[1], Math.max(a, b));
  return interval[0] <= interval[1];
}

function clipToRect({ from, to }: ScreenSegment, rect: ShotScreenRect) {
  const interval = [0, 1];
  if (
    clipAxis(from.x, to.x, rect.left, rect.left + rect.width, interval) &&
    clipAxis(from.y, to.y, rect.top, rect.top + rect.height, interval)
  )
    return interval;
}

export function visibleSegment(id: string, from: ScreenPoint, to: ScreenPoint, width: number, height: number) {
  const segment = { id, from, to };
  const interval = clipToRect(segment, { left: 0, top: 0, width, height });
  if (!interval || distance(from, to) * (interval[1] - interval[0]) < 1e-6) return;
  const at = (t: number) => ({ x: from.x + t * (to.x - from.x), y: from.y + t * (to.y - from.y) });
  return { id, from: at(interval[0]), to: at(interval[1]) };
}

function segmentAnchor(segment: ScreenSegment, viewport: ShotScreenRect) {
  const inner = {
    left: viewport.left + REENTRY_INSET,
    top: viewport.top + REENTRY_INSET,
    width: viewport.width - REENTRY_INSET * 2,
    height: viewport.height - REENTRY_INSET * 2,
  };
  const interval = inner.width > 0 && inner.height > 0 ? clipToRect(segment, inner) : undefined;
  const t = interval ? (interval[0] + interval[1]) / 2 : 0.5;
  const dx = segment.to.x - segment.from.x;
  const dy = segment.to.y - segment.from.y;
  return { x: segment.from.x + dx * t, y: segment.from.y + dy * t };
}

function closestEdgeCenter(
  near: ScreenPoint,
  { left, right, top, bottom }: { left: number; right: number; top: number; bottom: number },
  clear: (center: ScreenPoint) => boolean,
  previous?: ScreenPoint
) {
  let best = previous;
  let bestScore = previous ? distance(previous, near) - GAP : Infinity;
  const tryEdge = (center: ScreenPoint) => {
    const score = distance(center, near);
    if (score < bestScore && clear(center)) {
      best = center;
      bestScore = score;
    }
  };
  const nearX = clamp(near.x, left, right);
  const nearY = clamp(near.y, top, bottom);
  for (const y of [top, bottom]) {
    tryEdge({ x: nearX, y });
    for (let x = left; x < right; x += EDGE_STEP) tryEdge({ x, y });
    tryEdge({ x: right, y });
  }
  for (const x of [left, right]) {
    tryEdge({ x, y: nearY });
    for (let y = top + EDGE_STEP; y < bottom; y += EDGE_STEP) tryEdge({ x, y });
  }
  return best;
}

/** Keep the label near visible geometry, even when the group's start is outside the viewport. */
export function layoutShotMode({
  stations,
  startDirection,
  size,
  viewport,
  obstacles,
  segments,
  previous,
}: {
  stations: readonly ModeStation[];
  startDirection?: ScreenPoint;
  size: { width: number; height: number };
  viewport: ShotScreenRect;
  obstacles: readonly ShotScreenRect[];
  segments: readonly ScreenSegment[];
  previous?: ShotModePlacement;
}): ShotModePlacement | undefined {
  const halfWidth = size.width / 2;
  const halfHeight = size.height / 2;
  const left = viewport.left + GAP + halfWidth;
  const right = viewport.left + viewport.width - GAP - halfWidth;
  const top = viewport.top + GAP + halfHeight;
  const bottom = viewport.top + viewport.height - GAP - halfHeight;
  if (!size.width || !size.height || left > right || top > bottom) return;
  const edgeClearance = (point: ScreenPoint) =>
    Math.min(
      point.x - viewport.left,
      viewport.left + viewport.width - point.x,
      point.y - viewport.top,
      viewport.top + viewport.height - point.y
    );
  const visibleStations = stations.filter((station) => edgeClearance(station) >= 0);
  if (!visibleStations.length && !segments.length) return;

  const clear = (center: ScreenPoint) => {
    if (center.x < left || center.x > right || center.y < top || center.y > bottom)
      return false;
    const rect = {
      left: center.x - halfWidth - GAP,
      top: center.y - halfHeight - GAP,
      width: size.width + GAP * 2,
      height: size.height + GAP * 2,
    };
    return (
      !obstacles.some(
        (box) =>
          rect.left < box.left + box.width &&
          rect.left + rect.width > box.left &&
          rect.top < box.top + box.height &&
          rect.top + rect.height > box.top
      ) && !segments.some((segment) => clipToRect(segment, rect))
    );
  };
  const placement = (anchorId: string, anchor: ScreenPoint, center: ScreenPoint) => ({
    center,
    anchorId,
    offset: { x: center.x - anchor.x, y: center.y - anchor.y },
  });
  const retain = (anchor: ScreenPoint) => {
    if (!previous) return;
    const center = { x: anchor.x + previous.offset.x, y: anchor.y + previous.offset.y };
    if (clear(center)) return { ...previous, center };
  };
  const beside = (
    anchorId: string,
    anchor: ScreenPoint,
    directions: readonly ScreenPoint[],
    clearance: number
  ) => {
    for (const direction of directions) {
      const length = Math.hypot(direction.x, direction.y);
      if (length < 1e-6) continue;
      const x = direction.x / length;
      const y = direction.y / length;
      const extent = halfWidth * Math.abs(x) + halfHeight * Math.abs(y);
      for (const outward of [0, 24, 48]) {
        const shift = extent + clearance + outward;
        for (const sideways of [0, 24, -24, 48, -48]) {
          const center = {
            x: clamp(anchor.x + x * shift - y * sideways, left, right),
            y: clamp(anchor.y + y * shift + x * sideways, top, bottom),
          };
          if (clear(center)) return placement(anchorId, anchor, center);
        }
      }
    }
  };

  const previousStation = visibleStations.find((station) => station.id === previous?.anchorId);
  const previousSegment = segments.find((segment) => segment.id === previous?.anchorId);
  const edgeOrigin = { x: viewport.left, y: viewport.top };
  const retainedStation = previousStation && retain(previousStation);
  const retainedSegment = previousSegment && retain(segmentAnchor(previousSegment, viewport));
  const retainedEdge = previous?.anchorId === EDGE_ANCHOR ? retain(edgeOrigin) : undefined;

  const placeAtStation = () => {
    const retained = retainedStation ?? retainedSegment ?? retainedEdge;
    for (const station of visibleStations) {
      if (retainedStation && station === previousStation) return retainedStation;
      // An earlier station must come farther into view before replacing a valid placement.
      if (retained && edgeClearance(station) < REENTRY_INSET) continue;
      const directions =
        station.first && startDirection
          ? [startDirection, ...STATION_DIRECTIONS]
          : STATION_DIRECTIONS;
      const next = beside(station.id, station, directions, STATION_CLEARANCE);
      if (next) return next;
    }
  };
  const anchored = placeAtStation() ?? retainedSegment;
  if (anchored) return anchored;

  const segmentCandidates = segments.map((segment) => ({
    segment,
    anchor: segmentAnchor(segment, viewport),
  }));
  segmentCandidates.sort((a, b) => edgeClearance(b.anchor) - edgeClearance(a.anchor));
  const cells = new Set<string>();
  for (const { segment, anchor } of segmentCandidates) {
    const cell = `${Math.floor(anchor.x / SEGMENT_CELL)}:${Math.floor(
      anchor.y / SEGMENT_CELL
    )}`;
    if (cells.has(cell)) continue;
    cells.add(cell);
    const dx = segment.to.x - segment.from.x;
    const dy = segment.to.y - segment.from.y;
    const next = beside(
      segment.id,
      anchor,
      [
        { x: -dy, y: dx },
        { x: dy, y: -dx },
      ],
      GAP + 4
    );
    if (next) return next;
    if (cells.size >= SEGMENT_LIMIT) break;
  }

  const near = visibleStations[0] ?? segmentCandidates[0].anchor;
  const center = closestEdgeCenter(
    near,
    { left, right, top, bottom },
    clear,
    retainedEdge?.center
  );
  if (center) return placement(EDGE_ANCHOR, edgeOrigin, center);
}
