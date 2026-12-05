import { Monitor, Moon, Sun } from 'lucide-react';
import { useId } from 'react';
import { useTheme } from '../../hooks/useTheme.js';

const options = [
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
  { value: 'system', label: 'System', Icon: Monitor },
];

export default function ThemeSwitcher({ compact = false }) {
  const name = useId();
  const { preference, setPreference } = useTheme();

  return (
    <fieldset className="inline-flex min-w-0 max-w-full flex-wrap gap-1 rounded-lg border border-border bg-surface p-1">
      <legend className="sr-only">Color theme</legend>
      {options.map(({ value, label, Icon }) => (
        <label key={value}>
          <input
            type="radio"
            name={name}
            value={value}
            checked={preference === value}
            onChange={() => setPreference(value)}
            className="peer sr-only"
          />
          <span className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-md px-2.5 text-xs font-medium text-secondary-foreground hover:bg-control-hover active:bg-control-active peer-checked:bg-primary peer-checked:text-primary-foreground peer-checked:hover:bg-primary-hover peer-checked:active:bg-primary-active peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus">
            <Icon aria-hidden="true" size={15} />
            <span className={compact ? 'sr-only sm:not-sr-only' : undefined}>{label}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
