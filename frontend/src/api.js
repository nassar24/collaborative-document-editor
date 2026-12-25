// One browser tab = one client id. The server uses it to skip echoing our own
// saves back to us over the live connection.
export const CLIENT = Math.random().toString(36).slice(2, 10);

async function parse(response) {
  if (response.status === 204) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = typeof data.detail === 'string'
      ? data.detail
      : Array.isArray(data.detail) ? data.detail[0]?.msg : null;
    const error = new Error(detail || 'Something went wrong. Please try again.');
    error.status = response.status;
    throw error;
  }
  return data;
}

export async function api(user, path = '', method = 'GET', body, headers = {}) {
  const response = await fetch(`/api/documents${path}`, {
    method,
    headers: { 'x-user': user, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return parse(response);
}

export async function apiUsers() {
  return parse(await fetch('/api/users'));
}

export async function apiImport(user, file) {
  const form = new FormData();
  form.append('file', file);
  const response = await fetch('/api/documents/import', {
    method: 'POST',
    headers: { 'x-user': user },
    body: form,
  });
  return parse(response);
}

export function wsUrl(docId, user, client) {
  const scheme = window.location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${window.location.host}/api/documents/${docId}/ws?user=${encodeURIComponent(user)}&client=${encodeURIComponent(client)}`;
}
