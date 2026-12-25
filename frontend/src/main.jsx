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
        <button key={d.id} onClick={() => open(d.id)}>
          {d.title}{d.owner !== user && <small> · from {d.owner}</small>}
        </button>
      ))}
    </>
  );

  return (
    <>
      <header>
        <strong>Docs</strong>
        <label>Signed in as{' '}
          <select value={user} onChange={(e) => switchUser(e.target.value)}>
            {USERS.map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>
      </header>
      <main>
        <nav>
          <button onClick={create}>New document</button>
          {documentList('My documents', list?.filter((d) => d.owner === user), 'No documents yet. Create one to start.')}
          {documentList('Shared with me', list?.filter((d) => d.owner !== user), 'Nothing has been shared with you.')}
        </nav>
        <section>
          <p role="status">{status}</p>
          {doc ? (
            <>
              {isOwner ? (
                <form className="share" onSubmit={share}>
                  <label>Share with{' '}
                    <select name="username">
                      {USERS.filter((name) => name !== user).map((name) => <option key={name}>{name}</option>)}
                    </select>
                  </label>
                  <button>Share (can edit)</button>
                  <span>{doc.shared_with.length ? `Shared with: ${doc.shared_with.join(', ')}` : 'Not shared'}</span>
                  <span role="status">{shareNote}</span>
                </form>
              ) : <p>Owned by {doc.owner}. You can edit the text; only the owner can rename or share.</p>}
              <input aria-label="Title" maxLength={120} value={doc.title} disabled={status === 'Saving…'} readOnly={!isOwner}
                onChange={(e) => edit({ title: e.target.value })} />
              <Editor key={doc.opened} initial={doc.content} disabled={status === 'Saving…'}
                onChange={(content) => edit({ content })} />
              <button onClick={save} disabled={status === 'Saving…'}>Save</button>
            </>
          ) : <p>Open a document or create a new one.</p>}
        </section>
      </main>
    </>
  );
}

createRoot(document.getElementById('root')).render(<App />);
