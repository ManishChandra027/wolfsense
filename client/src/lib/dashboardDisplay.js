const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const utc = new Intl.DateTimeFormat(undefined, {
  timeZone: 'UTC', year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
});
const utcWithSeconds = new Intl.DateTimeFormat(undefined, { ...utc.resolvedOptions(), second: '2-digit' });
const day = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', month: 'short', day: 'numeric' });
const hour = new Intl.DateTimeFormat(undefined, { timeZone: 'UTC', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export const formatCount = (value) => number.format(value);
export const formatMetric = (value, unit) => value === null ? '—' : number.format(value) + unit;
export const formatUtc = (value) => utc.format(new Date(value)) + ' UTC';
export const formatUtcWithSeconds = (value) => utcWithSeconds.format(new Date(value)) + ' UTC';
export const formatTick = (value, interval) => (interval === '1h' ? hour : day).format(new Date(value));
