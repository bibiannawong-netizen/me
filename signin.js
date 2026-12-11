// ME — sign-in screen: email, then the 6-digit code from your inbox.
import { api, isConfigured } from './api.js';
import { setToken, deviceLabel } from './session.js';
import { esc } from './ui.js';

export function renderSignIn(root, onSignedIn) {
  if (!isConfigured()) {
    root.innerHTML = `<main class="signin"><div class="panel">
      <h1 class="logo">ME <span aria-hidden="true">✦</span></h1>
      <p class="tagline">Almost there.</p>
      <div class="card"><h3>Connect the back end</h3>
        <p>Open <strong>config.js</strong> in your GitHub repository and paste your Apps Script Web app URL
        (it ends in <code>/exec</code>). The setup guide, step 6, shows where to find it.</p></div>
    </div></main>`;
    return;
  }

  let email = '';
  let resendAt = 0;
  let resendTimer = null;

  const shell = (inner) => `<main class="signin"><div class="panel">
      <h1 class="logo">ME <span aria-hidden="true">✦</span></h1>
      <p class="tagline">Your home, all in one place.</p>
      <div class="card">${inner}</div></div></main>`;

  function stepEmail(error = '') {
    clearInterval(resendTimer);
    root.innerHTML = shell(`
      <form id="f-email" novalidate>
        <div class="field"><label for="email">Email</label>
          <input class="input" id="email" type="email" inputmode="email" autocomplete="email" autocapitalize="off"
            spellcheck="false" required value="${esc(email)}" placeholder="you@gmail.com" autofocus>
          ${error ? `<div class="error-text" role="alert">${esc(error)}</div>` : '<div class="hint">We\'ll email you a 6-digit code. No password needed.</div>'}
        </div>
        <button class="btn primary block" type="submit">Send my code</button>
      </form>`);
    const f = root.querySelector('#f-email');
    f.email.focus();
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      email = f.email.value.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return stepEmail('Please enter a valid email address.');
      const btn = f.querySelector('button');
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Sending…';
      try {
        await api('auth.requestCode', { email });
        resendAt = Date.now() + 30000;
        stepCode();
      } catch (err) { stepEmail(err.message); }
    });
  }

  function stepCode(error = '') {
    root.innerHTML = shell(`
      <form id="f-code" novalidate>
        <p style="margin-bottom:14px">If <strong>${esc(email)}</strong> is approved for ME, a code is on its way. It works for 10 minutes.</p>
        <div class="field"><label for="code">6-digit code</label>
          <input class="input code" id="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]*"
            maxlength="6" required autofocus>
          ${error ? `<div class="error-text" role="alert">${esc(error)}</div>` : ''}
        </div>
        <button class="btn primary block" type="submit">Sign in</button>
        <div class="btn-row" style="margin-top:10px">
          <button class="btn ghost" type="button" data-other>Different email</button>
          <button class="btn ghost" type="button" data-resend></button>
        </div>
      </form>`);
    const f = root.querySelector('#f-code');
    const input = f.code;
    input.focus();
    const resend = f.querySelector('[data-resend]');
    const tick = () => {
      const s = Math.ceil((resendAt - Date.now()) / 1000);
      resend.disabled = s > 0;
      resend.textContent = s > 0 ? `New code in ${s}s` : 'Send a new code';
    };
    tick(); clearInterval(resendTimer); resendTimer = setInterval(tick, 1000);

    const submit = async () => {
      const code = input.value.replace(/\D/g, '');
      if (code.length !== 6) return;
      const btn = f.querySelector('button[type=submit]');
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Checking…';
      try {
        const r = await api('auth.verifyCode', { email, code, device: deviceLabel() });
        clearInterval(resendTimer);
        setToken(r.token);
        onSignedIn(r);
      } catch (err) { stepCode(err.message); }
    };
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '').slice(0, 6);
      if (input.value.length === 6) submit();
    });
    f.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    f.querySelector('[data-other]').addEventListener('click', () => stepEmail());
    resend.addEventListener('click', async () => {
      resend.disabled = true;
      try { await api('auth.requestCode', { email }); resendAt = Date.now() + 30000; stepCode(); }
      catch (err) { stepCode(err.message); }
    });
  }

  stepEmail();
}
