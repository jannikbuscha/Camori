import { Check, ChevronDown } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Floating, rectOf } from './Floating';
import type { AnchorRect } from '../../state/ui';

export interface SelectOption<V extends string | number> {
  value: V;
  label: string;
  icon?: ReactNode;
  group?: string;
  hint?: string;
}

interface SelectProps<V extends string | number> {
  value: V;
  options: SelectOption<V>[];
  onChange: (value: V) => void;
  className?: string;
  /** Render as plain text button (used inside the event editor). */
  variant?: 'field' | 'inline';
  ariaLabel?: string;
  disabled?: boolean;
  renderValue?: (option: SelectOption<V> | undefined) => ReactNode;
  menuClassName?: string;
}

export function Select<V extends string | number>({
  value,
  options,
  onChange,
  className,
  variant = 'field',
  ariaLabel,
  disabled,
  renderValue,
  menuClassName,
}: SelectProps<V>) {
  const btn = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<AnchorRect | null>(null);
  const current = options.find((o) => o.value === value);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!anchor) return;
    const el = listRef.current?.querySelector<HTMLElement>('.menu-item.checked');
    el?.scrollIntoView({ block: 'center' });
    el?.focus();
  }, [anchor]);

  let lastGroup: string | undefined;
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={`select select-${variant} ${className ?? ''}`}
        aria-haspopup="listbox"
        aria-expanded={!!anchor}
        aria-label={ariaLabel}
        disabled={disabled}
        onClick={() => setAnchor(anchor ? null : rectOf(btn.current!))}
      >
        <span className="select-value">
          {renderValue ? renderValue(current) : (
            <>
              {current?.icon}
              <span>{current?.label ?? String(value)}</span>
            </>
          )}
        </span>
        {variant === 'field' && <ChevronDown size={14} className="select-chevron" />}
      </button>
      {anchor && (
        <Floating
          anchor={anchor}
          onClose={() => setAnchor(null)}
          ignore={btn}
          className={`menu select-menu ${menuClassName ?? ''}`}
          style={{ minWidth: Math.max(anchor.width, 160) }}
          role="listbox"
        >
          <div ref={listRef} className="select-list">
            {options.map((o) => {
              const header = o.group && o.group !== lastGroup ? o.group : null;
              lastGroup = o.group;
              return (
                <div key={String(o.value)}>
                  {header && <div className="menu-header">{header}</div>}
                  <button
                    type="button"
                    role="option"
                    aria-selected={o.value === value}
                    className={`menu-item${o.value === value ? ' checked' : ''}`}
                    onClick={() => {
                      setAnchor(null);
                      onChange(o.value);
                    }}
                    onKeyDown={(e) => {
                      const items = Array.from(listRef.current?.querySelectorAll<HTMLElement>('.menu-item') ?? []);
                      const i = items.indexOf(e.currentTarget);
                      if (e.key === 'ArrowDown') {
                        e.preventDefault();
                        items[Math.min(items.length - 1, i + 1)]?.focus();
                      } else if (e.key === 'ArrowUp') {
                        e.preventDefault();
                        items[Math.max(0, i - 1)]?.focus();
                      }
                    }}
                  >
                    {o.icon && <span className="menu-icon">{o.icon}</span>}
                    <span className="menu-label">{o.label}</span>
                    {o.hint && <span className="menu-trailing muted">{o.hint}</span>}
                    {o.value === value && <Check size={14} className="menu-check" />}
                  </button>
                </div>
              );
            })}
          </div>
        </Floating>
      )}
    </>
  );
}
