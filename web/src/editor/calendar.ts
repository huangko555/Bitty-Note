import { getLanguage, t } from "../i18n";

// Dates in a note are calendar days, never timestamps. Use UTC only for
// arithmetic on these calendar components, so DST cannot change the day count.
export function isDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function inBackticks(text: string, offset: number, typing = false): boolean {
  if (!text.includes("`")) return false;
  const runs = Array.from(text.matchAll(/\\[\\`]|`+/g)).filter(run => run[0][0] === "`");
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i]!;
    if (open.index > offset) return false;
    let end = i + 1;
    while (end < runs.length && runs[end]![0] !== open[0]) end++;
    // Reserve an unfinished example while typing, but don't let a stray
    // delimiter hide all subsequent reminders in a saved document.
    if (end === runs.length) {
      if (typing) return true;
      continue;
    }
    if (offset < runs[end]!.index + open[0].length) return true;
    i = end;
  }
  return false;
}

export function localDay(now = new Date()): string {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/** Follow local midnight, including clock changes and a suspended WebView. */
export function watchLocalDay(onChange: (day: string) => void): () => void {
  let day = localDay();
  let timer: number | undefined;
  function check() {
    window.clearTimeout(timer);
    const now = new Date();
    const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    timer = window.setTimeout(check, Math.min(60_000, midnight.getTime() - now.getTime()));
    const current = localDay(now);
    if (current !== day) {
      day = current;
      onChange(current);
    }
  }
  window.addEventListener("focus", check);
  document.addEventListener("visibilitychange", check);
  check();
  return () => {
    window.clearTimeout(timer);
    window.removeEventListener("focus", check);
    document.removeEventListener("visibilitychange", check);
  };
}

export function daysUntil(date: string, today: string): number {
  return (Date.parse(date) - Date.parse(today)) / 86_400_000;
}

export function addDays(date: string, days: number): string {
  const result = new Date(date);
  result.setUTCDate(result.getUTCDate() + days);
  return result.toISOString().slice(0, 10);
}

export function moveMonth(date: string, offset: number): string {
  const result = new Date(date);
  const day = result.getUTCDate();
  result.setUTCMonth(result.getUTCMonth() + offset + 1, 0);
  result.setUTCDate(Math.min(day, result.getUTCDate()));
  return result.toISOString().slice(0, 10);
}

export function monthLabel(date: string): string {
  return new Date(date).toLocaleDateString(getLanguage(), { month: "long", year: "numeric", timeZone: "UTC" });
}

const englishFull = new Intl.DateTimeFormat("en-US", {
  month: "short", day: "numeric", year: "numeric", weekday: "short", timeZone: "UTC",
});

export function relativeDateLabel(days: number, inactive: boolean): string {
  if (days < 0) {
    if (inactive) return t(days === -1 ? "dateOneDayAgo" : "datePast", { count: -days });
    return t(days === -1 ? "dateOneDayOverdue" : "dateOverdue", { count: -days });
  }
  if (days === 0) return t("dateToday");
  if (days === 1) return t("dateTomorrow");
  if (days === 2) return t("dateDayAfterTomorrow");
  return t("dateUpcoming", { count: days });
}

export function fullDateLabel(date: string): string {
  const day = new Date(date);
  if (getLanguage() === "zh-CN") {
    return `${day.getUTCFullYear()}年${day.getUTCMonth() + 1}月${day.getUTCDate()}日 周${"日一二三四五六"[day.getUTCDay()]}`;
  }
  return englishFull.format(day);
}
