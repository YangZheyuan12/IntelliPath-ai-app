import type { IanaTimeZone, LocalDate } from '@/domain/contracts';

const MINUTE_MS = 60_000;

/** MVP 运行地区为中国；未知时区保守按 UTC，后续可替换为完整时区适配器。 */
function offsetMinutes(timeZone: IanaTimeZone): number {
  return timeZone === 'Asia/Shanghai' ? 8 * 60 : 0;
}

export function localDayStart(date: LocalDate, timeZone: IanaTimeZone): number {
  return Date.parse(`${date}T00:00:00Z`) - offsetMinutes(timeZone) * MINUTE_MS;
}

export function localMinuteToUnix(
  date: LocalDate,
  minute: number,
  timeZone: IanaTimeZone,
): number {
  return localDayStart(date, timeZone) + minute * MINUTE_MS;
}

export function unixToLocalMinute(
  timestamp: number,
  date: LocalDate,
  timeZone: IanaTimeZone,
): number {
  return Math.max(0, Math.min(1439, Math.floor((timestamp - localDayStart(date, timeZone)) / MINUTE_MS)));
}
