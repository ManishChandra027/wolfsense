// Use the browser's locale and zone by default. Keep API instants and bucket boundaries intact.
export function createDateFormatters(locale, zone) {
  const clock = { hour: '2-digit', minute: '2-digit' };
  const date = { month: 'short', day: 'numeric' };
  const timestamp = { ...date, year: 'numeric', ...clock };

  function formatter(options) {
    const format = new Intl.DateTimeFormat(locale, { ...options, timeZone: zone });
    return (value) => {
      if (typeof value !== 'string' && typeof value !== 'number' && !(value instanceof Date)) return '—';
      const instant = new Date(value);
      return Number.isFinite(instant.getTime()) ? format.format(instant) : '—';
    };
  }

  const hour = formatter({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const day = formatter(date);
  return {
    timeZone: new Intl.DateTimeFormat(locale, { timeZone: zone }).resolvedOptions().timeZone,
    formatLocalTime: formatter(clock),
    formatLocalDateTime: formatter(timestamp),
    formatLocalWithSeconds: formatter({ ...timestamp, second: '2-digit' }),
    formatTick: (value, interval) => (interval === '1m' || interval === '15m' ? hour : day)(value),
  };
}

export const { timeZone, formatLocalTime, formatLocalDateTime, formatLocalWithSeconds, formatTick } =
  createDateFormatters();
