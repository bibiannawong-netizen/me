// ME — keeps this device's sign-in token. Browser storage is used only for
// the token, a cached copy of data (for instant opening) and display preferences.

const TOKEN_KEY = 'me.token';

export function getToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

export function setToken(token) {
  try { localStorage.setItem(TOKEN_KEY, token); } catch { /* private mode: session lasts this visit */ }
}

export function clearLocal() {
  try {
    Object.keys(localStorage).filter(k => k.startsWith('me.')).forEach(k => localStorage.removeItem(k));
  } catch { /* nothing stored */ }
}

/** A friendly name for this device, shown on the Devices screen. */
export function deviceLabel() {
  const ua = navigator.userAgent;
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  let device = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) ? 'iPad'
    : /Android/.test(ua) ? 'Android' : /Macintosh/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows PC' : 'Computer';
  const browser = /Edg\//.test(ua) ? 'Edge' : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return standalone ? `${device} · home screen app` : `${device} · ${browser}`;
}
