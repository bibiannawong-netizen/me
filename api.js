// ME — talks to the Apps Script back end.
import { API_URL } from './config.js';
import { getToken } from './session.js';

export class ApiError extends Error {
  constructor(code, message, details) { super(message); this.code = code; this.details = details; }
}

export const isConfigured = () => /^https:\/\/script\.google\.com\/macros\/s\/.+\/exec$/.test(API_URL) || API_URL.startsWith('/');

/**
 * Calls one API action. Resolves with its data, or throws ApiError with a
 * code such as OFFLINE, AUTH, CONFLICT, INVALID, RATE_LIMIT or SERVER.
 */
export async function api(action, payload = {}) {
  if (!isConfigured()) throw new ApiError('NOT_CONFIGURED', 'The app is not connected to its back end yet.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 75000); // the first request after an update can take a while
  let res;
  try {
    res = await fetch(API_URL, {
      method: 'POST',
      // text/plain keeps this a "simple" request, which Apps Script accepts from another site.
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token: getToken(), payload }),
      signal: controller.signal,
      redirect: 'follow',
      cache: 'no-store'
    });
  } catch (e) {
    throw new ApiError('OFFLINE', navigator.onLine === false ? 'You\'re offline.' : 'Couldn\'t reach the server. Check your connection.');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new ApiError('SERVER', `The server replied with an error (${res.status}).`);
  let body;
  try { body = await res.json(); } catch {
    throw new ApiError('SERVER', 'The server sent an unexpected reply. Check the Web app is deployed with access "Anyone".');
  }
  if (!body.ok) {
    const e = body.error || {};
    if (e.code === 'AUTH') window.dispatchEvent(new CustomEvent('me:auth-lost'));
    throw new ApiError(e.code || 'SERVER', e.message || 'Something went wrong.', e.details);
  }
  return body.data;
}
