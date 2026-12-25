import { useCallback, useEffect, useRef, useState } from 'react';
import Editor from './Editor';
import { api } from './api';
import { Icon } from './icons';
import { avatarColor, timeAgo } from './helpers';

function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, {
    month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
  });
}

export default function HistoryModal({ doc, user, onClose, onRestore }) {
  const [versions, setVersions] = useState(null);
  const [selected, setSelected] = useState(null);
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [restoring, setRestoring] = useState(false);
  const listRef = useRef(null);

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const loadList = useCallback(async () => {
    try {
      const rows = await api(user, `/${doc.id}/versions`);
      setVersions(rows);
      setSelected((current) => (current && rows.some((row) => row.version === current) ? current : rows[0]?.version ?? null));
    } catch (failure) {
      setError(failure.message);
      setVersions([]);
    }
  }, [doc.id, user]);

  // Refetch when the document gets a new version (including after a restore).
  useEffect(() => { loadList(); }, [loadList, doc.version]);

  useEffect(() => {
    if (selected == null) { setPreview(null); return; }
    let alive = true;
    setLoading(true);
    api(user, `/${doc.id}/versions/${selected}`)
      .then((row) => { if (alive) setPreview(row); })
      .catch((failure) => { if (alive) setError(failure.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [doc.id, selected, user]);

  const restore = async () => {
    if (!preview || doc.role === 'viewer') return;
    setRestoring(true);
    setError('');
    const restored = await onRestore(preview);
    if (restored) {
      listRef.current?.scrollTo({ top: 0 });
    } else {
      setError('Could not restore this version. Reload the document and try again.');
    }
    setRestoring(false);
  };

  const canRestore = doc.role !== 'viewer' && selected != null && selected !== doc.version;

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="history-title">
        <header className="modal-head">
          <div>
            <h2 id="history-title">Version history</h2>
            <p className="modal-sub">{doc.title || 'Untitled'} · every save is kept (newest 50)</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </header>

        <div className="history">
          <div className="history-list" ref={listRef} role="listbox" aria-label="Saved versions">
            {versions === null && <p className="history-empty">Loading versions…</p>}
            {versions !== null && versions.length === 0 && <p className="history-empty">No saved versions yet.</p>}
            {versions?.map((row) => (
              <button
                key={row.version} type="button" role="option" aria-selected={row.version === selected}
                className="version-row" data-active={row.version === selected}
                onClick={() => setSelected(row.version)}
              >
                <span className="version-chip">v{row.version}</span>
                <span className="version-main">
                  <strong>{formatDate(row.saved_at)}</strong>
                  <small>{row.version === doc.version ? 'Current version' : timeAgo(row.saved_at)}</small>
                </span>
                <span className="avatar xs" style={{ background: avatarColor(row.saved_by) }} title={`Saved by ${row.saved_by}`}>
                  {row.saved_by[0].toUpperCase()}
                </span>
              </button>
            ))}
          </div>

          <div className="history-pane">
            {preview && (
              <p className="history-meta">
                <span className="badge">v{preview.version}</span>
                <span>saved by <strong>{preview.saved_by}</strong></span>
                <span className="dot">·</span>
                <span>{formatDate(preview.saved_at)}</span>
                {preview.version === doc.version && <span className="badge role-owner">Current</span>}
              </p>
            )}
            {loading && !preview && <p className="history-empty">Loading preview…</p>}
            {preview && (
              <div className={`history-preview${loading ? ' is-loading' : ''}`}>
                <Editor key={preview.version} initial={preview.content} readOnly toolbar={false} onChange={() => {}} />
              </div>
            )}
          </div>
        </div>

        <footer className="history-foot">
          {error && <p className="form-error" role="alert">{error}</p>}
          <p className="history-note">
            {doc.role === 'viewer'
              ? 'You have view-only access, so you can browse history but not restore a version.'
              : 'Restoring saves this version as a new one on top — nothing is erased.'}
          </p>
          <div className="history-actions">
            <button type="button" className="btn" onClick={onClose}>Close</button>
            {canRestore && (
              <button type="button" className="btn primary" onClick={restore} disabled={restoring || loading}>
                <Icon name="restore" size={15} />{restoring ? 'Restoring…' : `Restore v${selected}`}
              </button>
            )}
          </div>
        </footer>
      </div>
    </div>
  );
}
