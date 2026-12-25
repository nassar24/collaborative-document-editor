import { useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, apiImport, apiUsers, wsUrl, CLIENT } from './api';
import Editor from './Editor';
import Sidebar from './Sidebar';
import ShareModal from './ShareModal';
import HistoryModal from './HistoryModal';
import { ConfirmDialog, Toasts } from './Dialogs';
import { Icon } from './icons';
import { avatarColor, timeAgo } from './helpers';
import './styles.css';

const SAVE_DELAY = 1200;
const FALLBACK_USERS = ['alice', 'bob', 'carol'];

function App() {
  const [user, setUser] = useState('alice');
  const [users, setUsers] = useState(FALLBACK_USERS);
  const [list, setList] = useState(null);
  const [doc, setDocState] = useState(null);
  const [status, setStatusState] = useState({ state: 'idle' });
  const [peers, setPeers] = useState([]);
  const [remote, setRemote] = useState(null);       // a newer version saved elsewhere while we were dirty
  const [shareOpen, setShareOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [query, setQuery] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [dragging, setDragging] = useState(false);

  const docRef = useRef(null);
  const userRef = useRef(user);
  const statusRef = useRef(status);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const timerRef = useRef(null);
  const saveNowRef = useRef(() => Promise.resolve());
  const dragDepth = useRef(0);

  const toast = useCallback((message, tone = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, message, tone }]);
    setTimeout(() => setToasts((current) => current.filter((item) => item.id !== id)), 4500);
  }, []);
  const dismissToast = useCallback((id) => setToasts((current) => current.filter((item) => item.id !== id)), []);

  const setDoc = useCallback((next) => {
    docRef.current = typeof next === 'function' ? next(docRef.current) : next;
    setDocState(docRef.current);
  }, []);

  const setStatus = useCallback((next) => {
    const value = typeof next === 'function' ? next(statusRef.current) : next;
    statusRef.current = value;
    setStatusState(value);
  }, []);

  const refreshList = useCallback(async () => {
    try {
      setList(await api(userRef.current, ''));
    } catch (error) {
      setList([]);
      toast(error.message, 'error');
    }
  }, [toast]);

  // ---- saving -------------------------------------------------------------

  const saveNow = useCallback(async () => {
    clearTimeout(timerRef.current);
    const current = docRef.current;
    if (!current || !dirtyRef.current || savingRef.current || current.role === 'viewer') return;
    savingRef.current = true;
    dirtyRef.current = false;
    setStatus({ state: 'saving' });
    try {
      const result = await api(
        userRef.current, `/${current.id}`, 'PUT',
        { title: current.title, content: current.content, version: current.version },
        { 'x-client': CLIENT },
      );
      const latest = docRef.current;
      if (latest && latest.id === current.id && latest.version === current.version) {
        setDoc({ ...latest, version: result.version, updated_at: result.updated_at });
      }
      if (dirtyRef.current) {
        setStatus({ state: 'dirty' });
        timerRef.current = setTimeout(() => saveNowRef.current(), SAVE_DELAY);
      } else {
        setStatus({ state: 'saved' });
      }
      savingRef.current = false;
      if (docRef.current?.id === current.id) refreshList();
    } catch (error) {
      savingRef.current = false;
      dirtyRef.current = true;
      if (error.status === 409) setStatus({ state: 'conflict', message: error.message });
      else setStatus({ state: 'error', message: error.message });
    }
  }, [refreshList, setDoc, setStatus]);
  saveNowRef.current = saveNow;

  const flush = useCallback(async () => {
    for (let attempt = 0; attempt < 25; attempt += 1) {
      if (!dirtyRef.current && !savingRef.current) return true;
      await saveNowRef.current();
      if (dirtyRef.current) return false;
      if (!savingRef.current) return true;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return !dirtyRef.current;
  }, []);

  const markDirty = useCallback(() => {
    if (!docRef.current) return;
    dirtyRef.current = true;
    if (statusRef.current.state === 'conflict') return; // wait for "Load latest"
    setStatus((previous) => (previous.state === 'saving' ? previous : { state: 'dirty' }));
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => saveNowRef.current(), SAVE_DELAY);
  }, [setStatus]);

  const edit = useCallback((patch) => {
    const current = docRef.current;
    if (!current) return;
    setDoc({ ...current, ...patch });
    markDirty();
  }, [markDirty, setDoc]);

  const leaveCurrent = useCallback(async () => {
    if (!dirtyRef.current && !savingRef.current) return true;
    const saved = await flush();
    if (saved) return true;
    return window.confirm('Some changes could not be saved. Leave and discard them?');
  }, [flush]);

  // ---- documents ----------------------------------------------------------

  const openDoc = useCallback(async (id) => {
    if (docRef.current?.id !== id && !(await leaveCurrent())) return;
    try {
      const data = await api(userRef.current, `/${id}`);
      clearTimeout(timerRef.current);
      dirtyRef.current = false;
      setRemote(null);
      setDoc({ ...data, rev: 0 });
      setStatus({ state: 'saved' });
      setPeers([]);
      setSidebarOpen(false);
    } catch (error) {
      toast(error.message, 'error');
      refreshList();
    }
  }, [leaveCurrent, refreshList, setDoc, setStatus, toast]);

  const createDoc = useCallback(async () => {
    if (!(await leaveCurrent())) return;
    try {
      const data = await api(userRef.current, '', 'POST');
      clearTimeout(timerRef.current);
      dirtyRef.current = false;
      setRemote(null);
      setDoc({ ...data, rev: 0 });
      setStatus({ state: 'saved' });
      setPeers([]);
      setSidebarOpen(false);
      await refreshList();
    } catch (error) {
      toast(error.message, 'error');
    }
  }, [leaveCurrent, refreshList, setDoc, setStatus, toast]);

  const importFile = useCallback(async (file) => {
    if (!file) return;
    if (!/\.(txt|md|docx)$/i.test(file.name)) {
      toast('Only .txt, .md and .docx files can be imported.', 'error');
      return;
    }
    if (file.size > 100_000) {
      toast('File is too large (limit 100 KB).', 'error');
      return;
    }
    if (!(await leaveCurrent())) return;
    try {
      const data = await apiImport(userRef.current, file);
      clearTimeout(timerRef.current);
      dirtyRef.current = false;
      setRemote(null);
      setDoc({ ...data, rev: 0 });
      setStatus({ state: 'saved' });
      setPeers([]);
      setSidebarOpen(false);
      await refreshList();
      toast(`Imported “${file.name}” as a new document.`, 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }, [leaveCurrent, refreshList, setDoc, setStatus, toast]);

  const deleteDoc = useCallback(async () => {
    const current = docRef.current;
    if (!current) return;
    setConfirmDelete(false);
    try {
      await api(userRef.current, `/${current.id}`, 'DELETE');
      clearTimeout(timerRef.current);
      dirtyRef.current = false;
      setDoc(null);
      setStatus({ state: 'idle' });
      setRemote(null);
      setPeers([]);
      await refreshList();
      toast('Document deleted.', 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }, [refreshList, setDoc, setStatus, toast]);

  const switchUser = useCallback(async (name) => {
    if (name === userRef.current) return;
    if (!(await leaveCurrent())) return;
    userRef.current = name;
    setUser(name);
  }, [leaveCurrent]);

  const syncSharedWith = useCallback((shared_with) => {
    const current = docRef.current;
    if (current) setDoc({ ...current, shared_with });
  }, [setDoc]);

  // ---- export and history -------------------------------------------------

  const exportMarkdown = useCallback(async () => {
    const current = docRef.current;
    if (!current) return;
    try {
      const response = await fetch(`/api/documents/${current.id}/export`, {
        headers: { 'x-user': userRef.current },
      });
      if (!response.ok) throw new Error('Could not export this document.');
      const href = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = href;
      link.download = `${(current.title || 'Untitled').replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Untitled'}.md`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(href);
      toast('Exported as Markdown.', 'success');
    } catch (error) {
      toast(error.message, 'error');
    }
  }, [toast]);

  // A restore is a normal save: the old content becomes the next version and
  // still goes through the role check and the version-conflict rule.
  const restoreVersion = useCallback(async (target) => {
    if (dirtyRef.current) await flush();
    const current = docRef.current;
    if (!current || current.role === 'viewer') return false;
    try {
      const result = await api(
        userRef.current, `/${current.id}`, 'PUT',
        { title: current.title, content: target.content, version: current.version },
        { 'x-client': CLIENT },
      );
      clearTimeout(timerRef.current);
      dirtyRef.current = false;
      setDoc({ ...current, content: target.content, version: result.version, updated_at: result.updated_at, rev: (current.rev || 0) + 1 });
      setStatus({ state: 'saved' });
      refreshList();
      toast(`Restored version ${target.version} as v${result.version}.`, 'success');
      return true;
    } catch (error) {
      toast(error.message, 'error');
      return false;
    }
  }, [flush, refreshList, setDoc, setStatus, toast]);

  // ---- data loading -------------------------------------------------------

  useEffect(() => {
    apiUsers().then(setUsers).catch(() => setUsers(FALLBACK_USERS));
  }, []);

  useEffect(() => {
    userRef.current = user;
    clearTimeout(timerRef.current);
    dirtyRef.current = false;
    savingRef.current = false;
    docRef.current = null;
    setDocState(null);
    setStatus({ state: 'idle' });
    setPeers([]);
    setRemote(null);
    setHistoryOpen(false);
    setList(null);
    setQuery('');
    refreshList();
  }, [user, refreshList, setStatus]);

  useEffect(() => {
    document.title = doc ? `${doc.title || 'Untitled'} · Docs` : 'Docs';
  }, [doc?.title, doc]);

  // ---- autosave guards and shortcuts -------------------------------------

  useEffect(() => {
    const warn = (event) => { if (dirtyRef.current) { event.preventDefault(); event.returnValue = ''; } };
    const onKey = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        saveNowRef.current();
      }
    };
    window.addEventListener('beforeunload', warn);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('beforeunload', warn);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  // ---- live connection: presence + remote saves --------------------------

  const docId = doc?.id;
  useEffect(() => {
    if (!docId) { setPeers([]); return undefined; }
    let alive = true;
    let socket;
    try {
      socket = new WebSocket(wsUrl(docId, userRef.current, CLIENT));
    } catch {
      return undefined;
    }
    socket.onmessage = (event) => {
      if (!alive) return;
      let message;
      try { message = JSON.parse(event.data); } catch { return; }
      const current = docRef.current;
      if (!current || current.id !== docId) return;

      if (message.type === 'presence') {
        setPeers(message.peers);
      } else if (message.type === 'updated') {
        if (message.version <= current.version) return;
        if (!dirtyRef.current && !savingRef.current) {
          setDoc({ ...current, version: message.version, title: message.title, content: message.content, rev: (current.rev || 0) + 1 });
          setRemote(null);
          setStatus({ state: 'saved' });
        } else {
          setRemote({ by: message.by, version: message.version, title: message.title, content: message.content });
        }
      } else if (message.type === 'deleted') {
        setDoc(null);
        setStatus({ state: 'idle' });
        setRemote(null);
        setPeers([]);
        toast('This document was deleted.', 'info');
        refreshList();
      } else if (message.type === 'access') {
        const mine = message.shared_with.find((share) => share.username === userRef.current);
        if (!mine && current.role !== 'owner') {
          setDoc(null);
          setStatus({ state: 'idle' });
          setRemote(null);
          setPeers([]);
          toast('Your access to this document was removed.', 'info');
          refreshList();
        } else if (mine && current.role !== 'owner') {
          setDoc({ ...current, role: mine.role, shared_with: message.shared_with });
          if (mine.role === 'viewer' && dirtyRef.current) {
            // demoted mid-edit: stop autosaving, keep the text on screen
            clearTimeout(timerRef.current);
            setStatus({ state: 'error', message: 'You now have view-only access.' });
          }
        }
      }
    };
    return () => { alive = false; if (socket) socket.close(); };
  }, [docId, refreshList, setDoc, setStatus, toast]);

  const acceptRemote = useCallback(() => {
    const current = docRef.current;
    if (!current || !remote) return;
    clearTimeout(timerRef.current);
    dirtyRef.current = false;
    setDoc({ ...current, title: remote.title, content: remote.content, version: remote.version, rev: (current.rev || 0) + 1 });
    setRemote(null);
    setStatus({ state: 'saved' });
  }, [remote, setDoc, setStatus]);

  const reloadLatest = useCallback(async () => {
    const current = docRef.current;
    if (!current) return;
    try {
      const fresh = await api(userRef.current, `/${current.id}`);
      clearTimeout(timerRef.current);
      dirtyRef.current = false;
      setRemote(null);
      setDoc({ ...fresh, rev: (current.rev || 0) + 1 });
      setStatus({ state: 'saved' });
    } catch (error) {
      toast(error.message, 'error');
    }
  }, [setDoc, setStatus, toast]);

  // ---- drag and drop import ----------------------------------------------

  const hasFiles = (event) => Array.from(event.dataTransfer?.types || []).includes('Files');
  const onDragEnter = (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  };
  const onDragOver = (event) => { if (hasFiles(event)) event.preventDefault(); };
  const onDragLeave = (event) => {
    if (!hasFiles(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  };
  const onDrop = (event) => {
    event.preventDefault();
    dragDepth.current = 0;
    setDragging(false);
    const file = event.dataTransfer?.files?.[0];
    if (file) importFile(file);
  };

  // ---- render -------------------------------------------------------------

  const isOwner = doc?.role === 'owner';
  const visiblePeers = Array.from(new Map(peers.map((peer) => [peer.user, peer])).values());
  const others = visiblePeers.filter((peer) => peer.user !== user);

  return (
    <div className="app">
      <Sidebar
        user={user} users={users} list={list} activeId={doc?.id} query={query} onQuery={setQuery}
        open={sidebarOpen} onClose={() => setSidebarOpen(false)}
        onSelect={openDoc} onNew={createDoc} onImport={importFile} onSwitchUser={switchUser}
      />
      {sidebarOpen && <div className="scrim" onClick={() => setSidebarOpen(false)} />}

      <div className="main" onDragEnter={onDragEnter} onDragOver={onDragOver} onDragLeave={onDragLeave} onDrop={onDrop}>
        {dragging && (
          <div className="drop-overlay">
            <div className="drop-card">
              <span className="drop-icon"><Icon name="upload" size={26} /></span>
              <strong>Drop to import</strong>
              <span>.txt, .md or .docx · up to 100 KB</span>
            </div>
          </div>
        )}

        <header className="topbar">
          <button type="button" className="icon-btn menu-btn" onClick={() => setSidebarOpen(true)} aria-label="Open documents"><Icon name="menu" /></button>
          <nav className="crumbs" aria-label="Breadcrumb">
            <span className="crumb-root">{doc ? (isOwner ? 'My documents' : 'Shared with me') : 'Documents'}</span>
            {doc && <><Icon name="chevronRight" size={13} className="crumb-sep" /><span className="crumb-title">{doc.title || 'Untitled'}</span></>}
          </nav>
          <div className="topbar-actions">
            {doc && others.length > 0 && (
              <div className="presence" title="People viewing this document right now">
                <span className="avatars">
                  {others.map((peer) => (
                    <span key={peer.user} className="avatar sm" style={{ background: avatarColor(peer.user) }} title={`${peer.user} is here`}>
                      {peer.user[0].toUpperCase()}
                    </span>
                  ))}
                </span>
                <span className="presence-dot" />
                <span className="presence-label">{others.length === 1 ? `${others[0].user} is here` : `${others.length} others here`}</span>
              </div>
            )}
            {doc && <SaveStatus status={status} onRetry={() => saveNowRef.current()} />}
            {doc && (
              <>
                <button type="button" className="icon-btn" onClick={() => setHistoryOpen(true)} aria-label="Version history" title="Version history">
                  <Icon name="history" size={17} />
                </button>
                <button type="button" className="icon-btn" onClick={exportMarkdown} aria-label="Export as Markdown" title="Export as Markdown">
                  <Icon name="download" size={17} />
                </button>
              </>
            )}
            {doc && isOwner && (
              <button type="button" className="btn" onClick={() => setShareOpen(true)}><Icon name="share" size={15} />Share</button>
            )}
            {doc && isOwner && (
              <button type="button" className="icon-btn danger" onClick={() => setConfirmDelete(true)} aria-label="Delete document" title="Delete document">
                <Icon name="trash" size={17} />
              </button>
            )}
          </div>
        </header>

        {doc ? (
          <main className="workspace">
            <div className="doc-head">
              <input
                className="doc-title" aria-label="Document title" maxLength={120} placeholder="Untitled"
                value={doc.title} readOnly={!isOwner} spellCheck="false"
                onChange={(event) => edit({ title: event.target.value })}
              />
              <div className="doc-meta">
                <span className={`badge role-${doc.role}`}>
                  <Icon name={doc.role === 'viewer' ? 'eye' : doc.role === 'editor' ? 'pencil' : 'user'} size={12} />
                  {doc.role === 'owner' ? 'Owner' : doc.role === 'viewer' ? 'View only' : 'Can edit'}
                </span>
                <span>Owned by <strong>{doc.owner}</strong></span>
                <span className="dot">·</span>
                <span>Updated {timeAgo(doc.updated_at)}</span>
                {doc.role !== 'owner' && (
                  <>
                    <span className="dot">·</span>
                    <span className="share-peers">
                      <Icon name="users" size={13} />{doc.shared_with.length + 1} {doc.shared_with.length === 0 ? 'person' : 'people'} have access
                    </span>
                  </>
                )}
              </div>
            </div>

            {doc.role === 'viewer' && (
              <div className="banner info" role="status">
                <Icon name="eye" size={15} />
                <span>You're viewing this document read-only. Ask the owner for edit access to make changes.</span>
              </div>
            )}

            {(remote || status.state === 'conflict') && (
              <div className="banner warn" role="alert">
                <Icon name="alert" size={15} />
                <span>
                  {remote ? `${remote.by} saved a newer version while you were editing.` : status.message}
                </span>
                <button type="button" className="btn small" onClick={remote ? acceptRemote : reloadLatest}>
                  {remote ? 'Load their version' : 'Load latest'}
                </button>
              </div>
            )}

            <Editor
              key={`${doc.id}-${doc.rev || 0}`}
              initial={doc.content}
              readOnly={doc.role === 'viewer'}
              onChange={(content) => edit({ content })}
            />
          </main>
        ) : (
          <EmptyState onNew={createDoc} onImport={importFile} />
        )}
      </div>

      {shareOpen && doc && (
        <ShareModal doc={doc} user={user} users={users} onClose={() => setShareOpen(false)} onSharedWith={syncSharedWith} />
      )}
      {historyOpen && doc && (
        <HistoryModal doc={doc} user={user} onClose={() => setHistoryOpen(false)} onRestore={restoreVersion} />
      )}
      {confirmDelete && (
        <ConfirmDialog
          title="Delete this document?" confirmLabel="Delete"
          message="This removes the document for you and everyone it was shared with. This can't be undone."
          onConfirm={deleteDoc} onCancel={() => setConfirmDelete(false)}
        />
      )}
      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

function SaveStatus({ status, onRetry }) {
  if (status.state === 'idle') return null;
  if (status.state === 'saved') {
    return <span className="save-status ok"><Icon name="check" size={14} />Saved</span>;
  }
  if (status.state === 'saving') {
    return <span className="save-status"><Icon name="loader" size={14} className="spin" />Saving…</span>;
  }
  if (status.state === 'dirty') {
    return <span className="save-status"><Icon name="cloud" size={14} />Unsaved changes</span>;
  }
  if (status.state === 'conflict') {
    return <span className="save-status error"><Icon name="alert" size={14} />Out of date</span>;
  }
  return (
    <button type="button" className="save-status error" onClick={onRetry} title={status.message || 'Retry save'}>
      <Icon name="alert" size={14} />Couldn't save · Retry
    </button>
  );
}

function EmptyState({ onNew, onImport }) {
  return (
    <main className="empty">
      <div className="empty-card">
        <span className="empty-art"><Icon name="file" size={28} /></span>
        <h1>Start writing</h1>
        <p>Create a fresh document or bring one in from a file. Changes save automatically.</p>
        <div className="empty-actions">
          <button type="button" className="btn primary lg" onClick={onNew}><Icon name="plus" />New document</button>
          <label className="btn lg">
            <Icon name="upload" />Import file
            <input type="file" hidden accept=".txt,.md,.docx"
              onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ''; if (file) onImport(file); }} />
          </label>
        </div>
        <ul className="empty-hints">
          <li><strong>Import</strong> .txt, .md or .docx files up to 100 KB</li>
          <li><strong>Share</strong> with bob or carol, as an editor or a viewer</li>
          <li><strong>Work together</strong> — open a document in two tabs to see live presence</li>
        </ul>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
