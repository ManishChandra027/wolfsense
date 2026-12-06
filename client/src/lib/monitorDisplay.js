import { intervals } from '../validations/monitor.validation.js';

export const intervalLabel = (seconds) => intervals.find(([value]) => value === seconds)?.[1] ?? `${seconds} seconds`;
export const monitorDate = (value) => new Date(value).toLocaleString();
