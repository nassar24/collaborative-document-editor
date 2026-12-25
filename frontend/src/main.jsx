import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api } from './api';
import Editor from './Editor';
import './styles.css';

function App() {
  const [user, setUser] = useState('alice');
  const [list, setList] = useState(null);
  const [doc, setDoc] = useState(null);
  const [status, setStatus] = useState('');
  const dirty = status !== '' && status !== 'Saved';

  const run = (task) => task().catch((error) => setStatus(error.message));
  const refresh = async () => setList(await api(user));
  const leave = () => !dirty || window.confirm('Discard unsaved changes?');
  const show = (d) => { setDoc({ ...d, opened: Date.now() }); setStatus('Saved'); };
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

  return (
    <>
      <header>
        <strong>Docs</strong>
        <label>Signed in as{' '}
          <select value={user} onChange={(e) => switchUser(e.target.value)}>
            {['alice', 'bob', 'carol'].map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>
      </header>
      <main>
        <nav>
          <button onClick={create}>New document</button>
          <h2>My documents</h2>
          {list === null && <p>Loading…</p>}
          {list?.length === 0 && <p>No documents yet. Create one to start.</p>}
          {list?.map((d) => <button key={d.id} onClick={() => open(d.id)}>{d.title}</button>)}
        </nav>
        <section>
          <p role="status">{status}</p>
          {doc ? (
            <>
              <input aria-label="Title" maxLength={120} value={doc.title} disabled={status === 'Saving…'}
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
