/** Reporting days and hours are India Standard Time (UTC+05:30, no daylight saving) on every device. */
const OFFSET_MS = 330 * 60_000;
export const istDate = (iso: string | number | Date): string =>
  new Date(new Date(iso).getTime() + OFFSET_MS).toISOString().slice(0, 10);
export const istHour = (iso: string): number => new Date(new Date(iso).getTime() + OFFSET_MS).getUTCHours();
export const istDateTime = (iso: string): string =>
  new Date(new Date(iso).getTime() + OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');
