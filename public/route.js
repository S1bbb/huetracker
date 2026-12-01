const EARTH_RADIUS = 6371008.8;
export const MAX_LAT = 85.05112878;
export const MAX_LAPS = 30;
export const MAX_POINTS = 80;
const toRadians = (degrees) => degrees * Math.PI / 180;

export function project([lat, lon]) {
  const sin = Math.sin(toRadians(Math.max(-MAX_LAT, Math.min(MAX_LAT, lat))));
  return [(lon + 180) / 360, 0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)];
}

export function unproject([x, y]) {
  return [Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180 / Math.PI, x * 360 - 180];
}

function distanceBetween([latA, lonA], [latB, lonB]) {
  const dLat = toRadians(latB - latA);
  const dLon = toRadians(lonB - lonA);
  const halfChord = Math.sin(dLat / 2) ** 2 + Math.cos(toRadians(latA)) * Math.cos(toRadians(latB)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(halfChord)));
}

export function metersPerWorldUnit(lat) {
  return 2 * Math.PI * EARTH_RADIUS * Math.cos(toRadians(lat));
}

const lerp = (a, b, t) => a + (b - a) * t;
const interpolate = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
const smoothstep = (t) => t * t * (3 - 2 * t);
const clamp01 = (t) => Math.max(0, Math.min(1, t));

// Keep the first point as the start line and round the other corners slightly.
export function routeLine(points) {
  if (points.length < 3) return points;
  const line = [points[0]];
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const point = points[index];
    const next = points[(index + 1) % points.length];
    const enter = interpolate(point, previous, 0.13);
    const leave = interpolate(point, next, 0.13);
    line.push(enter);
    for (const t of [0.25, 0.5, 0.75]) {
      line.push(interpolate(interpolate(enter, point, t), interpolate(point, leave, t), t));
    }
    line.push(leave);
  }
  return [...line, line[0]];
}

export function routeDistance(points) {
  const line = routeLine(points);
  return line.slice(1).reduce((total, point, index) => total + distanceBetween(point, line[index]), 0);
}

export function validRoute(points) {
  if (points.length < 3 || routeDistance(points) < 12) return false;
  const flat = points.map(project);
  const [originX, originY] = flat[0];
  const twiceArea = flat.reduce((area, [x, y], index) => {
    const [nextX, nextY] = flat[(index + 1) % flat.length];
    return area + (x - originX) * (nextY - originY) - (nextX - originX) * (y - originY);
  }, 0);
  return Math.abs(twiceArea) * metersPerWorldUnit(points[0][0]) ** 2 >= 6;
}

export function buildLapTrack(points, count) {
  const centerline = routeLine(points).map(project);
  const latitude = points.reduce((sum, point) => sum + point[0], 0) / points.length;
  const worldMeters = metersPerWorldUnit(latitude);
  const lengths = [0];
  for (let index = 1; index < centerline.length; index += 1) {
    const [a, b] = [centerline[index - 1], centerline[index]];
    lengths.push(lengths[index - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]));
  }
  const total = lengths.at(-1);
  const samples = Math.max(120, Math.min(720, Math.ceil(total * worldMeters / 2.5)));
  const laneGap = Math.min(2.4, 17 / Math.max(count - 1, 1), total * worldMeters * .06 / Math.max(count - 1, 1));
  const center = Array.from({ length: samples + 1 }, (_, step) => sample(step / samples));
  const laps = [];
  for (let lap = 0; lap < count; lap += 1) {
    const line = center.map((point, step) => {
      if (step === 0 && lap > 0) return laps[lap - 1].at(-1);
      const p = step / samples;
      const before = center[(step + samples - 1) % samples];
      const after = center[(step + 1) % samples];
      const dx = after[0] - before[0];
      const dy = after[1] - before[1];
      const magnitude = Math.hypot(dx, dy) || 1;
      const lane = lap - (count - 1) / 2;
      const blend = lap < count - 1 ? smoothstep(clamp01((p - 0.84) / 0.16)) : 0;
      const progress = lap + p;
      const wave = Math.sin(progress * Math.PI * 7.3) * .47 + Math.sin(progress * Math.PI * 16.1) * .20;
      const offset = (lane + blend + wave) * laneGap / worldMeters;
      return [point[0] - dy / magnitude * offset, point[1] + dx / magnitude * offset];
    });
    laps.push(line);
  }
  return { laps, line: laps.flatMap((lap, index) => index ? lap.slice(1) : lap) };

  function sample(fraction) {
    const target = fraction * total;
    let index = 1;
    while (index < lengths.length - 1 && lengths[index] < target) index += 1;
    const span = lengths[index] - lengths[index - 1];
    return interpolate(centerline[index - 1], centerline[index], span ? (target - lengths[index - 1]) / span : 0);
  }
}
