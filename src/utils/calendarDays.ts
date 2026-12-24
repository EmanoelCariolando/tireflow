const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });

/** Calendar days between two moments as the store sees them, regardless of the time of day. */
export function calendarDaysBetween(from: Date, to: Date): number {
  return Math.round((Date.parse(day.format(to)) - Date.parse(day.format(from))) / 86_400_000);
}
