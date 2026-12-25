import { Icon } from './icons';
import { avatarColor, timeAgo } from './helpers';

function DocRow({ doc, active, onSelect, user }) {
  const shared = doc.role !== 'owner';
  return (
    <button type="button" className="doc-row" aria-current={active ? 'true' : undefined} onClick={() => onSelect(doc.id)}>
      <span className={`doc-tile${shared ? ' is-shared' : ''}`}><Icon name="file" size={15} /></span>
      <span className="doc-row-text">
        <span className="doc-row-title">{doc.title || 'Untitled'}</span>
        <span className="doc-row-meta">
          {shared ? `${doc.owner} · ${doc.role === 'viewer' ? 'view only' : 'can edit'}` : `Edited ${timeAgo(doc.updated_at)}`}
        </span>
      </span>
      {shared && <span className={`role-dot ${doc.role}`} title={doc.role === 'viewer' ? 'View only' : 'Can edit'} />}
    </button>
  );
}

export default function Sidebar({
  user, users, list, activeId, onSelect, onNew, onImport, onSwitchUser, query, onQuery, open, onClose,
}) {
  const needle = query.trim().toLowerCase();
  const match = (docs) => (needle ? docs.filter((d) => d.title.toLowerCase().includes(needle)) : docs);
  const mine = match(list?.filter((d) => d.role === 'owner') ?? []);
  const shared = match(list?.filter((d) => d.role !== 'owner') ?? []);
  const pick = (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (file) onImport(file);
  };

  const section = (title, docs, empty, icon) => (
    <section className="sidebar-section">
      <h2 className="section-title"><Icon name={icon} size={13} />{title}<span className="section-count">{docs.length}</span></h2>
      {list === null && <div className="skeleton-row" />}
      {list !== null && docs.length === 0 && <p className="section-empty">{empty}</p>}
      {docs.map((doc) => (
        <DocRow key={doc.id} doc={doc} user={user} active={doc.id === activeId} onSelect={onSelect} />
      ))}
    </section>
  );

  return (
    <aside className={`sidebar${open ? ' is-open' : ''}`} aria-label="Documents">
      <div className="brand">
        <span className="brand-mark"><Icon name="file" size={17} /></span>
        <span className="brand-name">Docs</span>
        <button type="button" className="icon-btn sidebar-close" onClick={onClose} aria-label="Close sidebar"><Icon name="x" /></button>
      </div>

      <div className="sidebar-actions">
        <button type="button" className="btn primary block" onClick={onNew}>
          <Icon name="plus" /> New document
        </button>
        <label className="btn block">
          <Icon name="upload" /> Import file
          <input type="file" accept=".txt,.md,.docx" onChange={pick} hidden />
        </label>
      </div>
      <p className="import-hint">.txt, .md or .docx · up to 100 KB</p>

      <label className="search">
        <Icon name="search" size={14} />
        <input type="search" placeholder="Search documents" value={query} onChange={(e) => onQuery(e.target.value)} aria-label="Search documents" />
      </label>

      <div className="sidebar-scroll">
        {section('My documents', mine, needle ? 'No matches.' : 'Nothing here yet. Create a document to get started.', 'file')}
        {section('Shared with me', shared, needle ? 'No matches.' : 'Documents shared with you will show up here.', 'users')}
      </div>

      <div className="account" title="Switch the mocked signed-in user">
        <span className="avatar" style={{ background: avatarColor(user) }}>{(user || '?')[0].toUpperCase()}</span>
        <span className="account-text">
          <strong>{user}</strong>
          <span>Switch account</span>
        </span>
        <Icon name="chevronDown" size={15} />
        <select value={user} onChange={(e) => onSwitchUser(e.target.value)} aria-label="Signed in as">
          {users.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </div>
    </aside>
  );
}
