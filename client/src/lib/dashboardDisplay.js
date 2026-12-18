const number = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
export const formatCount = (value) => number.format(value);
export const formatMetric = (value, unit) => value === null ? '—' : number.format(value) + unit;
