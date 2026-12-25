export async function api(user, path = '', method = 'GET', body) {
  const response = await fetch(`/api/documents${path}`, {
    method,
    headers: { 'x-user': user, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(typeof data.detail === 'string' ? data.detail : 'Check the title (1-120 characters) and text size.');
  }
  return data;
}
