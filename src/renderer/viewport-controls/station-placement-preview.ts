import { curvePoint, curveTimeProgress, tuple, Vec3 } from '../../shared/spatial-math';
import type { Vector3 } from '../../shared/project';
import { stationShotDurationMs } from '../../shared/station-shot';

// Adding a station changes the tangent of the preceding segment as well.
export function placementTail(points: Vector3[], candidate?: Vector3, times?: number[]) {
  if (!points.length) return [];
  const knots = points.slice(-3).map((point, i) => ({
    position: new Vec3(...point), at: times?.at(i - Math.min(points.length, 3)) ?? i * stationShotDurationMs
  }));
  const lastConfirmed = knots.length - 1;
  if (candidate && !knots[lastConfirmed].position.equalsApprox(new Vec3(...candidate), 1e-6)) {
    knots.push({ position: new Vec3(...candidate), at: knots[lastConfirmed].at + stationShotDurationMs });
  }
  const rates = knots.slice(1).map((knot, i) =>
    Math.sqrt(knot.position.distance(knots[i].position)) / Math.max(1, knot.at - knots[i].at));
  const start = Math.max(0, lastConfirmed - 1);
  const tail = [tuple(knots[start].position)];
  for (let i = start; i < knots.length - 1; i++) {
    for (let step = 1; step <= 24; step++) {
      const u = curveTimeProgress(step / 24, rates[i], rates[i - 1], rates[i + 1]);
      tail.push(tuple(curvePoint(knots[i - 1]?.position, knots[i].position, knots[i + 1].position, knots[i + 2]?.position, u)));
    }
  }
  return tail;
}
