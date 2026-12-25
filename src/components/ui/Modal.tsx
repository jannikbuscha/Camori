import { X } from 'lucide-react';
import { useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLayer } from './Floating';

export function Modal({
  onClose,
  children,
  className,
  ariaLabel,
  showClose = true,
  closeLabel = 'Schließen',
}: {
  onClose: () => void;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
  showClose?: boolean;
  closeLabel?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayer(ref, onClose);
  return createPortal(
    <div className="modal-backdrop">
      <div ref={ref} className={`modal ${className ?? ''}`} role="dialog" aria-modal="true" aria-label={ariaLabel}>
        {showClose && (
          <button type="button" className="icon-btn modal-close" aria-label={closeLabel} onClick={onClose}>
            <X size={16} />
          </button>
        )}
        {children}
      </div>
    </div>,
    document.body,
  );
}
