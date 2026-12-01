export const FAST_PACE = 390;
export const SLOW_PACE = 420;

export function buildSplits(run) {
  const distancePerLap = run.distance / run.laps;
  let seed = 2166136261;
  for (const char of run.id) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619) >>> 0;

  const rows = Array.from({ length: run.laps }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const pace = FAST_PACE + (seed >>> 16) % (SLOW_PACE - FAST_PACE + 1);
    return { pace, distance: distancePerLap, seconds: Math.round(distancePerLap * pace / 1000) };
  });

  return {
    rows,
    averagePace: Math.round(rows.reduce((total, row) => total + row.pace, 0) / rows.length),
    seconds: rows.reduce((total, row) => total + row.seconds, 0),
  };
}
