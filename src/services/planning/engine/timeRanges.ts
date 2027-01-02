/** 半开区间 [startAt, endAt)，统一使用 Unix 毫秒。 */
export interface TimeRange {
  startAt: number;
  endAt: number;
}

export const MINUTE = 60_000;

export function overlaps(a: TimeRange, b: TimeRange): boolean {
  return a.startAt < b.endAt && b.startAt < a.endAt;
}

/** 合并重叠或相接的占用区间，保留输入不变。 */
export function mergeBusy(ranges: readonly TimeRange[]): TimeRange[] {
  const sorted = ranges.filter((range) => range.startAt < range.endAt)
    .map((range) => ({ ...range })).sort((a, b) => a.startAt - b.startAt);
  const merged: TimeRange[] = [];
  for (const range of sorted) {
    const last = merged[merged.length - 1];
    if (last && range.startAt <= last.endAt) last.endAt = Math.max(last.endAt, range.endAt);
    else merged.push(range);
  }
  return merged;
}

export function freeRanges(interval: TimeRange, busy: readonly TimeRange[]): TimeRange[] {
  const free: TimeRange[] = [];
  let cursor = interval.startAt;
  for (const range of mergeBusy(busy)) {
    if (range.endAt <= cursor) continue;
    if (range.startAt >= interval.endAt) break;
    if (range.startAt > cursor) free.push({ startAt: cursor, endAt: range.startAt });
    cursor = Math.max(cursor, range.endAt);
  }
  if (cursor < interval.endAt) free.push({ startAt: cursor, endAt: interval.endAt });
  return free;
}

/**
 * 在每个空闲区间按 15 分钟枚举，并补充首尾及偏好边界。
 * 对齐到分钟而不是把任务时长向上取整，避免精确预约被漏掉。
 */
export function candidateStarts(
  interval: TimeRange,
  durationMs: number,
  busy: readonly TimeRange[],
  anchors: readonly number[] = [],
): number[] {
  if (durationMs <= 0 || interval.startAt >= interval.endAt) return [];
  const result = new Set<number>();
  for (const gap of freeRanges(interval, busy)) {
    const first = Math.ceil(gap.startAt / MINUTE) * MINUTE;
    const last = Math.floor((gap.endAt - durationMs) / MINUTE) * MINUTE;
    if (last < first) continue;
    for (let start = first; start <= last; start += 15 * MINUTE) result.add(start);
    result.add(last);
    for (const anchor of anchors) {
      const clamped = Math.min(last, Math.max(first, Math.ceil(anchor / MINUTE) * MINUTE));
      result.add(clamped);
    }
  }
  return [...result].sort((a, b) => a - b);
}
