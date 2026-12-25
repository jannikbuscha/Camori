import { useShallow } from 'zustand/react/shallow';
import { X } from 'lucide-react';
import { useT } from '../lib/hooks';
import { useUi } from '../state/ui';
import { Modal } from './ui/Modal';

export function ScopeDialog() {
  const t = useT();
  const { prompt, resolve } = useUi(useShallow((s) => ({ prompt: s.scopePrompt, resolve: s.resolveScope })));
  if (!prompt) return null;
  const isDelete = prompt.kind === 'delete';
  return (
    <Modal onClose={() => resolve(null)} className="small-dialog" ariaLabel={t(isDelete ? 'scopeDeleteTitle' : 'scopeEditTitle')} closeLabel={t('close')}>
      <h2 className="dialog-title">{t(isDelete ? 'scopeDeleteTitle' : 'scopeEditTitle')}</h2>
      <div className="scope-options">
        <button type="button" className="btn large" autoFocus onClick={() => resolve('instance')}>
          {t('scopeInstance')}
        </button>
        <button type="button" className={`btn large${isDelete ? ' danger-fill' : ''}`} onClick={() => resolve('series')}>
          {t('scopeSeries')}
        </button>
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn ghost" onClick={() => resolve(null)}>
          {t('cancel')}
        </button>
      </div>
    </Modal>
  );
}

export function ConfirmDialog() {
  const t = useT();
  const { prompt, resolve } = useUi(useShallow((s) => ({ prompt: s.confirmPrompt, resolve: s.resolveConfirm })));
  if (!prompt) return null;
  return (
    <Modal onClose={() => resolve(false)} className="small-dialog" showClose={false}>
      <p className="confirm-text">{prompt.message}</p>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={() => resolve(false)}>
          {t('cancel')}
        </button>
        <button type="button" className={`btn ${prompt.danger ? 'danger-fill' : 'primary'}`} autoFocus onClick={() => resolve(true)}>
          {prompt.confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function Toasts() {
  const toasts = useUi((s) => s.toasts);
  const dismiss = useUi((s) => s.dismissToast);
  return (
    <div className="toasts" role="status" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.tone}`}>
          <span className="toast-msg">{toast.message}</span>
          {toast.action && (
            <button type="button" className="toast-action" onClick={toast.action.run}>
              {toast.action.label}
            </button>
          )}
          <button type="button" className="toast-close" aria-label="×" onClick={() => dismiss(toast.id)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}
