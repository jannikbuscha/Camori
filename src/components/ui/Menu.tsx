import type { ReactNode } from 'react';

export function MenuItem({
  children,
  onClick,
  icon,
  danger,
  trailing,
  checked,
  disabled,
}: {
  children: ReactNode;
  onClick?: () => void;
  icon?: ReactNode;
  danger?: boolean;
  trailing?: ReactNode;
  checked?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={`menu-item${danger ? ' danger' : ''}${checked ? ' checked' : ''}`}
      onClick={onClick}
      disabled={disabled}
    >
      {icon && <span className="menu-icon">{icon}</span>}
      <span className="menu-label">{children}</span>
      {trailing && <span className="menu-trailing">{trailing}</span>}
    </button>
  );
}

export function MenuSeparator() {
  return <div className="menu-sep" role="separator" />;
}

export function MenuHeader({ children }: { children: ReactNode }) {
  return <div className="menu-header">{children}</div>;
}
