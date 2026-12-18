import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatTick, formatLocalDateTime, timeZone } from '../../lib/dateTime.js';
import { formatCount, formatMetric } from '../../lib/dashboardDisplay.js';
import Card from '../common/Card.jsx';

const response = {
  title: 'Response time', key: 'averageResponseTimeMs', unit: ' ms', color: 'var(--ws-primary)', domain: [0, 'auto'],
  context: (bucket) => formatCount(bucket.responseSampleCount) + ' response samples',
};
const uptime = {
  title: 'Observed uptime', key: 'uptimePercentage', unit: '%', color: 'var(--ws-accent)', domain: [0, 100],
  context: (bucket) => [bucket.upChecks + ' UP', bucket.downChecks + ' DOWN', bucket.unknownChecks + ' UNKNOWN'].join(' \u00b7 '),
};

function ChartTooltip({ active, payload, metric }) {
  const bucket = payload?.[0]?.payload;
  if (!active || !bucket) return null;
  return (
    <div className="rounded-md border border-border bg-surface p-2.5 text-xs text-foreground">
      <p>{formatLocalDateTime(bucket.bucketStart)}</p>
      <p className="mt-1 font-semibold tabular-nums">{formatMetric(bucket[metric.key], metric.unit)}</p>
      <p className="mt-1 text-secondary-foreground">{metric.context(bucket)}</p>
    </div>
  );
}

const pageSize = 5;

function PerformanceTable({ metric, rows }) {
  const [offset, setOffset] = useState(0);
  const start = offset < rows.length ? offset : 0;
  const end = Math.min(start + pageSize, rows.length);
  return (
    <div className="flex h-[250px] flex-col">
      <div className="@container flex-1 overflow-auto">
        <table className="w-full wrap-anywhere text-left text-sm">
          <caption className="sr-only">{metric.title} buckets in local time</caption>
          <thead><tr><th scope="col" className="p-1">Bucket start</th><th scope="col" className="p-1">Value</th><th scope="col" className="p-1">Samples</th></tr></thead>
          <tbody className="divide-y divide-border">
            {rows.slice(start, end).map((bucket) => (
              <tr key={bucket.bucketStart}>
                <td className="p-1"><time dateTime={bucket.bucketStart}>{formatLocalDateTime(bucket.bucketStart)}</time></td>
                <td className="p-1 tabular-nums">{formatMetric(bucket[metric.key], metric.unit)}</td>
                <td className="p-1 @min-[26rem]:whitespace-nowrap">{metric.context(bucket)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > pageSize && (
        <div className="flex items-center justify-between gap-1 border-t border-border text-sm">
          <button type="button" className="min-h-11 px-2 font-medium text-primary disabled:text-secondary-foreground disabled:opacity-60"
            disabled={!start} onClick={() => setOffset(start - pageSize)}>Newer</button>
          <span aria-live="polite" className="text-xs tabular-nums text-secondary-foreground">{start + 1}–{end} of {rows.length}</span>
          <button type="button" className="min-h-11 px-2 font-medium text-primary disabled:text-secondary-foreground disabled:opacity-60"
            disabled={end === rows.length} onClick={() => setOffset(end)}>Older</button>
        </div>
      )}
    </div>
  );
}

function PerformanceChart({ metric, series, interval }) {
  const [showTable, setShowTable] = useState(false);
  const rows = series.filter((bucket) => bucket[metric.key] != null).reverse();
  const hasSamples = rows.length > 0;
  return (
    <Card compact className="min-w-0">
      <h3 className="text-base font-semibold">{metric.title}</h3>
      {hasSamples ? (
        <figure className="mt-3 min-w-0" aria-label={metric.title + ' over time (' + timeZone + ')'}>
          {showTable ? <PerformanceTable metric={metric} rows={rows} /> : (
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
          )}
          <figcaption className="text-xs text-secondary-foreground">{interval} intervals in local time ({timeZone}). Gaps indicate unavailable samples.</figcaption>
        </figure>
      ) : <p className="mt-3 text-sm text-secondary-foreground">No {metric.title.toLowerCase()} samples in this range.</p>}
      {hasSamples && (
        <div className="mt-3 border-t border-border">
          <button type="button" onClick={() => setShowTable(!showTable)}
            className="min-h-11 cursor-pointer py-3 text-sm font-medium text-primary">
            <span aria-hidden="true" className="mr-1">{showTable ? '▼' : '▶'}</span>
            View {metric.title.toLowerCase()} {showTable ? 'chart' : 'data'}
          </button>
        </div>
      )}
    </Card>
  );
}

export default function PerformanceCharts({ series, interval }) {
  return (
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-2">
      <PerformanceChart metric={response} series={series} interval={interval} />
      <PerformanceChart metric={uptime} series={series} interval={interval} />
    </div>
  );
}
