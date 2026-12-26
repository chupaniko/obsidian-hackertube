export function createPlaybackProgress(onWatched) {
  const ranges = [];
  let previous;
  let counted = false;

  return {
    reset() {
      previous = undefined;
    },

    sample(time, duration, now, rate = 1) {
      if (counted || !Number.isFinite(time) || time < 0 ||
          !Number.isFinite(duration) || duration <= 0 || !Number.isFinite(now)) return;
      const from = previous;
      const to = Math.min(time, duration);
      previous = { time: to, now };
      if (!from) return;

      const elapsed = (now - from.now) / 1000;
      const delta = to - from.time;
      if (elapsed < 0 || elapsed >= 2.5 || delta <= 0 || delta > elapsed * rate + 0.3) return;

      let start = from.time;
      let end = to;
      let i = ranges.findIndex(([, stop]) => stop >= start);
      if (i < 0) i = ranges.length;
      let j = i;
      while (j < ranges.length && ranges[j][0] <= end) {
        start = Math.min(start, ranges[j][0]);
        end = Math.max(end, ranges[j][1]);
        j++;
      }
      ranges.splice(i, j - i, [start, end]);
      const covered = ranges.reduce((sum, [a, b]) => sum + b - a, 0);
      if (covered >= duration * 0.8) {
        counted = true;
        onWatched();
      }
    },
  };
}
