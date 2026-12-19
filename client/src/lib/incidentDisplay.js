export function incidentDuration({ startedAt, endedAt }) {
  if (endedAt === null) return 'Ongoing';
  // Date.parse truncates the last three digits of the API's six-digit UTC fractions.
  const elapsed = Date.parse(endedAt) - Date.parse(startedAt) +
    (Number(endedAt.slice(-4, -1)) - Number(startedAt.slice(-4, -1))) / 1000;
  if (!Number.isFinite(elapsed) || elapsed < 0 || endedAt < startedAt) return '—';
  if (elapsed < 1000) return startedAt === endedAt ? '0s' : '<1s';
  const seconds = Math.floor(elapsed / 1000);
  const units = [
    [Math.floor(seconds / 86400), 'd'],
    [Math.floor(seconds / 3600) % 24, 'h'],
    [Math.floor(seconds / 60) % 60, 'm'],
    [seconds % 60, 's'],
  ];
  return units.filter(([amount]) => amount).map(([amount, unit]) => amount + unit).join(' ');
}
