import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatCount, formatMetric, formatTick, formatUtc } from '../../lib/dashboardDisplay.js';
import Card from '../common/Card.jsx';

const response = {
  title: 'Response time', key: 'averageResponseTimeMs', unit: ' ms', color: 'var(--ws-primary)', domain: [0, 'auto'],
  context: (bucket) => formatCount(bucket.responseSampleCount) + ' response samples',
};
const uptime = {
  title: 'Observed uptime', key: 'uptimePercentage', unit: '%', color: 'var(--ws-accent)', domain: [0, 100],
  context: (bucket) => bucket.upChecks + ' UP · ' + bucket.downChecks + ' DOWN · ' + bucket.unknownChecks + ' UNKNOWN',
};

function ChartTooltip({ active, payload, metric }) {
  const bucket = payload?.[0]?.payload;
  if (!active || !bucket) return null;
  return (
    <div className="rounded-md border border-border bg-surface p-2.5 text-xs text-foreground">
      <p>{formatUtc(bucket.bucketStart)}</p>
      <p className="mt-1 font-semibold tabular-nums">{formatMetric(bucket[metric.key], metric.unit)}</p>
      <p className="mt-1 text-secondary-foreground">{metric.context(bucket)}</p>
    </div>
  );
}

function PerformanceChart({ metric, series, interval }) {
  const hasSamples = series.some((bucket) => bucket[metric.key] !== null);
  return (
    <Card compact className="min-w-0">
      <h3 className="text-base font-semibold">{metric.title}</h3>
      {hasSamples ? (
        <figure className="mt-3 min-w-0" aria-label={metric.title + ' over time in UTC'}>
          <ResponsiveContainer width="100%" height={250} minWidth={0} initialDimension={{ width: 270, height: 250 }}>
            <LineChart data={series} margin={{ top: 12, right: 16, bottom: 4, left: 0 }}>
              <CartesianGrid vertical={false} stroke="var(--ws-border)" />
              <XAxis dataKey="bucketStart" tickFormatter={(value) => formatTick(value, interval)}
                stroke="var(--ws-secondary-foreground)" tick={{ fontSize: 11 }} minTickGap={24} />
              <YAxis domain={metric.domain} tickFormatter={(value) => value + metric.unit}
                width={64} stroke="var(--ws-secondary-foreground)" tick={{ fontSize: 11 }} />
              <Tooltip filterNull={false} content={<ChartTooltip metric={metric} />} />
              <Line type="linear" dataKey={metric.key} name={metric.title} stroke={metric.color}
                strokeWidth={2} dot={{ r: 3, fill: metric.color }} connectNulls={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
          <figcaption className="text-xs text-secondary-foreground">UTC buckets. Gaps indicate unavailable samples.</figcaption>
        </figure>
      ) : <p className="mt-3 text-sm text-secondary-foreground">No {metric.title.toLowerCase()} samples in this range.</p>}
      {series.length > 0 && (
        <details className="mt-3 border-t border-border">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium text-primary">View {metric.title.toLowerCase()} data</summary>
          <table className="mt-2 w-full table-fixed text-left text-xs">
            <caption className="sr-only">{metric.title} buckets in UTC</caption>
            <thead><tr><th scope="col" className="p-1">Bucket start</th><th scope="col" className="p-1">Value</th><th scope="col" className="p-1">Samples</th></tr></thead>
            <tbody className="divide-y divide-border">
              {series.map((bucket) => (
                <tr key={bucket.bucketStart}>
                  <td className="p-1"><time dateTime={bucket.bucketStart}>{formatUtc(bucket.bucketStart)}</time></td>
                  <td className="p-1 tabular-nums">{formatMetric(bucket[metric.key], metric.unit)}</td>
                  <td className="p-1">{metric.context(bucket)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </Card>
  );
}

export default function PerformanceCharts({ series, interval }) {
  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-2">
      <PerformanceChart metric={response} series={series} interval={interval} />
      <PerformanceChart metric={uptime} series={series} interval={interval} />
    </div>
  );
}
