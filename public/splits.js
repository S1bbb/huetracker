export const FAST_PACE = 390;
export const SLOW_PACE = 420;
const MAX_LAP_DISTANCE_VARIATION = .03;

export function buildSplits(run) {
  const distancePerLap = run.distance / run.laps;
  let seed = 2166136261;
  for (const char of run.id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0;
  const variation = MAX_LAP_DISTANCE_VARIATION * (0.5 + 0.5 * (seed >>> 16) / 0xffff);

  const laps = Array.from({ length: run.laps }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const pace = FAST_PACE + (seed >>> 16) % (SLOW_PACE - FAST_PACE + 1);
    return { pace, distanceSample: seed & 0xffff };
  });
  const meanSample = laps.reduce((total, lap) => total + lap.distanceSample, 0) / laps.length;
  const offsets = laps.map((lap) => lap.distanceSample - meanSample);
  const maxOffset = Math.max(...offsets.map(Math.abs)) || 1;
  const rows = laps.map(({ pace }, index) => {
    const distance = distancePerLap * (1 + variation * offsets[index] / maxOffset);
    return { pace, distance, seconds: Math.round(distance * pace / 1000) };
  });

  return {
    rows,
    averagePace: Math.round(rows.reduce((total, row) => total + row.pace * row.distance, 0) / run.distance),
    seconds: rows.reduce((total, row) => total + row.seconds, 0),
  };
}
