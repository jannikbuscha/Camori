import { Info } from 'lucide-react';
import type { ReactNode } from 'react';

export function Toggle({
  checked,
  onChange,
  label,
  info,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: ReactNode;
  info?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className="toggle-row"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle" aria-checked={checked} />
      <span className="toggle-label">
        {label}
        {info && <InfoTip text={info} />}
      </span>
    </button>
  );
}

export function InfoTip({ text }: { text: string }) {
  return (
    <span className="info-dot" title={text} aria-label={text}>
      <Info size={13} />
    </span>
  );
}
