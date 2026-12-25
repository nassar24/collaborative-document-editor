import { useEffect, useState } from 'react';
import { api } from './api';
import { Icon } from './icons';
import { avatarColor } from './helpers';

export default function ShareModal({ doc, user, users, onClose, onSharedWith }) {
  const [role, setRole] = useState('editor');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const candidates = users.filter((name) => name !== doc.owner && !doc.shared_with.some((s) => s.username === name));
  const [target, setTarget] = useState('');
  const picked = candidates.includes(target) ? target : candidates[0] || '';

  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    if (!role) return;
    setError('');
  }, [picked, role]);

  const send = async (name, nextRole) => {
    setBusy(true);
    setError('');
    try {
      const result = await api(user, `/${doc.id}/shares`, 'POST', { username: name, role: nextRole });
      onSharedWith(result.shared_with);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (name) => {
    setBusy(true);
    setError('');
    try {
      const result = await api(user, `/${doc.id}/shares/${encodeURIComponent(name)}`, 'DELETE');
      onSharedWith(result.shared_with);
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };

  const add = (event) => {
    event.preventDefault();
    if (picked) send(picked, role);
  };

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="share-title">
        <header className="modal-head">
          <div>
            <h2 id="share-title">Share this document</h2>
            <p className="modal-sub">{doc.title || 'Untitled'}</p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </header>

        <div className="modal-body">
          <p className="modal-label">People with access</p>
          <ul className="member-list">
            <li className="member">
              <span className="avatar" style={{ background: avatarColor(doc.owner) }}>{doc.owner[0].toUpperCase()}</span>
              <span className="member-text"><strong>{doc.owner}</strong><small>Owner</small></span>
              <span className="badge"><Icon name="user" size={12} />Owner</span>
            </li>
            {doc.shared_with.map((member) => (
              <li className="member" key={member.username}>
                <span className="avatar" style={{ background: avatarColor(member.username) }}>{member.username[0].toUpperCase()}</span>
                <span className="member-text"><strong>{member.username}</strong><small>{member.role === 'viewer' ? 'Can view' : 'Can edit'}</small></span>
                <select className="role-select" value={member.role} disabled={busy} aria-label={`${member.username} role`}
                  onChange={(e) => send(member.username, e.target.value)}>
                  <option value="editor">Can edit</option>
                  <option value="viewer">View only</option>
                </select>
                <button type="button" className="icon-btn subtle" disabled={busy} onClick={() => revoke(member.username)}
                  aria-label={`Remove ${member.username}`} title={`Remove ${member.username}`}><Icon name="x" size={15} /></button>
              </li>
            ))}
          </ul>

          {candidates.length > 0 ? (
            <form className="add-member" onSubmit={add}>
              <select value={picked} onChange={(e) => setTarget(e.target.value)} aria-label="Person">
                {candidates.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
              <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Access level">
                <option value="editor">Can edit</option>
                <option value="viewer">View only</option>
              </select>
              <button type="submit" className="btn primary" disabled={busy || !picked}><Icon name="plus" size={14} />Add</button>
            </form>
          ) : (
            <p className="modal-hint"><Icon name="info" size={14} />Everyone in this workspace already has access.</p>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
          <p className="modal-foot-note">
            <strong>Can edit</strong> lets someone change the text; only you can rename, share or delete.
            <br /><strong>View only</strong> lets them read the document without saving changes.
          </p>
        </div>
      </div>
    </div>
  );
}
