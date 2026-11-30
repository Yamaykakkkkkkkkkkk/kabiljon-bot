// Economy constants and pure money helpers.

export const START_GOLD = 150;
export const DAILY_BASE = 120;
export const PACK_PRICE = 350;
export const MAX_JOKES_PER_DAY = 25;
export const MAX_GOLD_PER_DAY = 1200;
export const JOKE_COOLDOWN_MS = 20_000;
export const MAX_JOKE_LENGTH = 1000;
export const HISTORY_DEPTH = 10;
export const TOP_SIZE = 10;

const DAY_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Moscow',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function dayKey(now: number = Date.now()): string {
  return DAY_FORMATTER.format(new Date(now));
}

export function previousDayKey(now: number = Date.now()): string {
  return dayKey(now - 86_400_000);
}

export function goldFor(score: number, streak: number): number {
  const base = (Math.max(0, Math.min(100, score)) / 100) ** 2 * 240;
  const streakMultiplier = 1 + 0.1 * Math.min(Math.max(streak, 0), 5);
  return Math.round(base * streakMultiplier);
}

export function dailyGold(streak: number): number {
  return DAILY_BASE + Math.min(Math.max(streak, 1), 10) * 10;
}
