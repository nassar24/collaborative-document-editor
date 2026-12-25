import { useEffect } from 'react';
import { Icon } from './icons';

export function ConfirmDialog({ title, message, confirmLabel = 'Confirm', busy, onConfirm, onCancel }) {
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCancel()}>
      <div className="modal modal-small" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
        <header className="modal-head">
          <div>
            <h2 id="confirm-title">{title}</h2>
          </div>
        </header>
        <div className="modal-body">
          <p className="confirm-text">{message}</p>
          <div className="modal-actions">
            <button type="button" className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
            <button type="button" className="btn danger" onClick={onConfirm} disabled={busy}>{confirmLabel}</button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function Toasts({ toasts, onDismiss }) {
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((toast) => (
        <div key={toast.id} className={`toast ${toast.tone}`}>
          <Icon name={toast.tone === 'error' ? 'alert' : toast.tone === 'success' ? 'checkCircle' : 'info'} size={16} />
          <span>{toast.message}</span>
          <button type="button" className="icon-btn subtle" onClick={() => onDismiss(toast.id)} aria-label="Dismiss"><Icon name="x" size={14} /></button>
        </div>
      ))}
    </div>
  );
}
