import Card from './Card.jsx';

export default function MetricCards({ label, metrics }) {
  return (
    <dl aria-label={label} className="grid min-w-0 gap-2.5 min-[360px]:grid-cols-2 sm:gap-3 xl:grid-cols-4">
      {metrics.map(([title, value, caption, Icon]) => (
        <Card compact key={title} className="min-w-0">
          <dt className="flex items-start gap-1.5 text-sm leading-snug font-medium text-secondary-foreground">
            {Icon && <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />}
            {title}
          </dt>
          <dd className="mt-2 text-xl font-semibold tracking-tight tabular-nums wrap-anywhere sm:text-2xl">{value}</dd>
          <dd className="mt-1 text-xs leading-relaxed text-secondary-foreground">{caption}</dd>
        </Card>
      ))}
    </dl>
  );
}
