import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api';
import Editor from './Editor';
import './styles.css';

const USERS = ['alice', 'bob', 'carol'];

function App() {
  const [user, setUser] = useState('alice');
  const [list, setList] = useState(null);
  const [doc, setDoc] = useState(null);
  const [status, setStatus] = useState('');
  const [shareNote, setShareNote] = useState('');
  const dirty = status !== '' && status !== 'Saved';

  const run = (task) => task().catch((error) => setStatus(error.message));
  const refresh = async () => setList(await api(user));
  const leave = () => !dirty || window.confirm('Discard unsaved changes?');
  const show = (d) => { setDoc({ ...d, opened: Date.now() }); setStatus('Saved'); setShareNote(''); };
  const edit = (change) => { setDoc((current) => ({ ...current, ...change })); setStatus('Unsaved changes'); };

  useEffect(() => { setList(null); run(refresh); }, [user]);
  useEffect(() => {
    const warn = (e) => dirty && e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const switchUser = (name) => { if (leave()) { setDoc(null); setStatus(''); setUser(name); } };
  const open = (id) => leave() && run(async () => show(await api(user, `/${id}`)));
  const create = () => leave() && run(async () => { show(await api(user, '', 'POST')); await refresh(); });
  const importFile = (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file || !leave()) return;
    run(async () => {
      if (!/\.(txt|md)$/i.test(file.name)) throw new Error('Only .txt and .md files can be imported.');
      if (file.size > 100_000) throw new Error('File is too large (limit 100 KB).');
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()); }
      catch { throw new Error('File must be UTF-8 text.'); }
      show(await api(user, '/import', 'POST', { filename: file.name, text }));
      await refresh();
    });
  };
  const save = () => run(async () => {
    setStatus('Saving…');
    const { version } = await api(user, `/${doc.id}`, 'PUT', { title: doc.title, content: doc.content, version: doc.version });
    setDoc((current) => ({ ...current, version }));
    setStatus('Saved');
    await refresh();
  });

  const share = async (event) => {
    event.preventDefault();
    const username = new FormData(event.currentTarget).get('username');
    try {
      const { shared_with } = await api(user, `/${doc.id}/shares`, 'POST', { username });
      setDoc((current) => (current?.id === doc.id ? { ...current, shared_with } : current));
      setShareNote(`Shared with ${username}.`);
    } catch (error) {
      setShareNote(error.message);
    }
  };

  const isOwner = doc?.owner === user;
  const documentList = (heading, documents, emptyText) => (
    <>
      <h2>{heading}</h2>
      {list === null && <p>Loading…</p>}
      {documents?.length === 0 && <p>{emptyText}</p>}
      {documents?.map((d) => (
        <button key={d.id} className="item" aria-current={d.id === doc?.id} onClick={() => open(d.id)}>
          <span>{d.title}</span>{d.owner !== user && <small>from {d.owner}</small>}
        </button>
      ))}
    </>
  );

  const saving = status === 'Saving…';
  const tone = status === 'Saved' ? 'ok' : dirty ? 'warn' : '';

  return (
    <>
      <header>
        <strong>Docs</strong>
        <label className="user">
          <span className="avatar" aria-hidden="true">{user[0].toUpperCase()}</span>
          Signed in as
          <select value={user} onChange={(e) => switchUser(e.target.value)}>
            {USERS.map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>
      </header>
      <main>
        <nav>
          <button className="primary" onClick={create}>New document</button>
          <label className="import">
            Import a file
            <input type="file" accept=".txt,.md" onChange={importFile} />
          </label>
          <p className="hint">.txt or .md, up to 100 KB. Markdown headings and simple lists are converted; other syntax stays as text.</p>
          {documentList('My documents', list?.filter((d) => d.owner === user), 'No documents yet. Create or import one.')}
          {documentList('Shared with me', list?.filter((d) => d.owner !== user), 'Nothing has been shared with you.')}
        </nav>
        <section>
          <div className="bar">
            <p role="status" className={tone}>{status}</p>
            {doc && <button className="primary" onClick={save} disabled={saving}>Save</button>}
          </div>
          {doc ? (
            <>
              {isOwner ? (
                <form className="share" onSubmit={share}>
                  <label>Share with{' '}
                    <select name="username">
                      {USERS.filter((name) => name !== user).map((name) => <option key={name}>{name}</option>)}
                    </select>
                  </label>
                  <button>Share</button>
                  <span>{doc.shared_with.length ? `Can edit: ${doc.shared_with.join(', ')}` : 'Only you have access'}</span>
                  <span role="status">{shareNote}</span>
                </form>
              ) : <p className="share">Owned by {doc.owner}. You can edit the text; only the owner can rename or share.</p>}
              <input className="title" aria-label="Title" maxLength={120} value={doc.title} disabled={saving} readOnly={!isOwner}
                onChange={(e) => edit({ title: e.target.value })} />
              <Editor key={doc.opened} initial={doc.content} disabled={saving} onChange={(content) => edit({ content })} />
            </>
          ) : (
            <div className="empty">
              <h1>No document open</h1>
              <p>Pick one from the list, create a new one, or import a text file.</p>
              <button className="primary" onClick={create}>New document</button>
            </div>
          )}
        </section>
      </main>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
