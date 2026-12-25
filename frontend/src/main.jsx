import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';

function App() {
  const [status, setStatus] = useState('Checking the database…');
  useEffect(() => {
    fetch('/health')
      .then((r) => setStatus(r.ok ? 'Database connected' : 'Database unreachable. Check DATABASE_URL.'))
      .catch(() => setStatus('Cannot reach the server.'));
  }, []);
  return (
    <main style={{ fontFamily: 'system-ui', padding: 24 }}>
      <h1>Docs</h1>
      <p role="status">{status}</p>
    </main>
  );
}

createRoot(document.getElementById('root')).render(<App />);
