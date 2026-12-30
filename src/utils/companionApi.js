import { apiUrl } from './apiBase'

async function request(path, options = {}) {
  const response = await fetch(apiUrl(path), {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || 'Unable to complete that companion request.')
  return data
}

export const companionApi = {
  profile: () => request('/api/companion/profile'),
  createPlan: (body) => request('/api/companion/plan', { method: 'POST', body: JSON.stringify(body || {}) }),
  decidePlan: (body) => request('/api/companion/plan/decision', { method: 'POST', body: JSON.stringify(body || {}) }),
  start: (sessionId) => request('/api/companion/session/start', { method: 'POST', body: JSON.stringify({ sessionId }) }),
  respond: (body) => request('/api/companion/session/respond', { method: 'POST', body: JSON.stringify(body) }),
  hint: (sessionId) => request('/api/companion/session/hint', { method: 'POST', body: JSON.stringify({ sessionId }) }),
  skip: (sessionId) => request('/api/companion/session/skip', { method: 'POST', body: JSON.stringify({ sessionId }) }),
  pause: (sessionId) => request('/api/companion/session/pause', { method: 'POST', body: JSON.stringify({ sessionId }) }),
  end: (sessionId) => request('/api/companion/session/end', { method: 'POST', body: JSON.stringify({ sessionId }) }),
  session: (sessionId) => request(`/api/companion/session/${sessionId}`),
  trace: (sessionId) => request(`/api/companion/session/${sessionId}/trace`),
  settings: () => request('/api/companion/settings'),
  saveSettings: (body) => request('/api/companion/settings', { method: 'PUT', body: JSON.stringify(body) }),
}
