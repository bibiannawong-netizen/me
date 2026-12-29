// ME — More: profile, devices, trash, about & status, sign out.
import { api } from './api.js';
import { me, update, restore, sync, getState, rows } from './store.js';
import { APP_VERSION } from './config.js';
import { esc, icon, toast, toastError, confirmDialog, busy, relativeTime } from './ui.js';

const countLabel = (t, one, many = one + 's') => { const n = rows(t).length; return n ? `${n} ${n === 1 ? one : many}` : 'Not set up yet'; };

const soonRow = (ic, title, sub) =>
  `<div class="row" style="cursor:default;opacity:.75"><span class="icon">${icon(ic)}</span><span class="body"><span class="title">${esc(title)}</span>
   <span class="sub" style="display:block">${esc(sub)}</span></span><span class="badge">Phase 1</span></div>`;

const row = (href, ic, title, sub = '', cls = '') =>
  `<a class="row ${cls}" href="${href}"><span class="icon">${icon(ic)}</span><span class="body"><span class="title">${esc(title)}</span>
   ${sub ? `<span class="sub" style="display:block">${esc(sub)}</span>` : ''}</span>${icon('chevron', 'chev')}</a>`;

export const more = {
  title: 'More', tab: 'more', live: true,
  render(main) {
    const m = me();
    main.innerHTML = `
      <div class="section-title">Notes</div>
      <div class="list">${row('#/notes', 'note', 'Household notes', `${rows('Notes').length} note${rows('Notes').length === 1 ? '' : 's'}`)}</div>
      <div class="section-title">Settings</div>
      <div class="list">
        ${row('#/more/notifications', 'bell', 'Notifications', 'Reminders, morning email, weekly summary')}
        ${row('#/more/share', 'phone', 'Share to ME', 'Send recipes from Instagram, TikTok, Safari…')}
        ${row('#/more/profile', 'user', 'Your profile', `${m?.display_name || ''} · ${m?.email || ''}`)}
        ${row('#/more/devices', 'devices', 'Signed-in devices')}
        ${row('#/more/trash', 'trash', 'Recently deleted', 'Restore anything deleted in the last 30 days')}
        ${row('#/more/backups', 'shield', 'Backups & export', 'Nightly copies in your Drive, restore, download')}
        ${row('#/more/about', 'info', 'About & status', `Version ${APP_VERSION}`)}
      </div>
      <div class="section-title">Your lists</div>
      <div class="list">
        ${row('#/more/lists/supermarkets', 'cart', 'Supermarkets', countLabel('Supermarkets', 'supermarket'))}
        ${row('#/more/lists/categories', 'book', 'Categories', countLabel('Categories', 'category', 'categories'))}
        ${row('#/more/lists/meal-slots', 'food', 'Meal slots', countLabel('MealSlots', 'slot'))}
        ${row('#/more/lists/storage', 'fridge', 'Storage places', countLabel('StorageLocations', 'place'))}
      </div>
      <div class="section-title"></div>
      <div class="list"><button class="row danger" data-signout><span class="icon">${icon('logout')}</span>
        <span class="body"><span class="title">Sign out of this device</span></span></button></div>`;
    main.querySelector('[data-signout]').addEventListener('click', async () => {
      if (await confirmDialog({ title: 'Sign out?', message: 'You\'ll need a new email code to sign in on this device again.', confirmLabel: 'Sign out' })) {
        window.dispatchEvent(new CustomEvent('me:sign-out'));
      }
    });
  }
};

// ---------------------------------------------------------------------------
const COLOURS = ['#2D5A3D', '#B8860B', '#C4445A', '#2563A8', '#6B5B9E', '#1A1208'];

export const profile = {
  title: 'Your profile', tab: 'more', back: '#/more',
  render(main) {
    const m = me();
    let colour = m.colour || COLOURS[0];
    main.innerHTML = `
      <form class="card" id="f-profile" novalidate>
        <div class="field"><label for="p-name">Name</label>
          <input class="input" id="p-name" maxlength="40" value="${esc(m.display_name || '')}" autocomplete="nickname"></div>
        <div class="field"><label for="p-emoji">Emoji</label>
          <input class="input" id="p-emoji" maxlength="4" value="${esc(m.emoji || '')}" style="width:96px;text-align:center;font-size:22px"></div>
        <div class="field"><label>Colour</label><div class="swatches">${COLOURS.map(c =>
          `<button type="button" class="swatch" style="background:${c}" data-c="${c}" aria-label="Colour ${c}" aria-pressed="${c === colour}"></button>`).join('')}</div></div>
        <div class="field"><label>Email</label><p class="muted">${esc(m.email)} — codes are sent here.</p></div>
        <button class="btn primary block" type="submit">Save</button>
      </form>`;
    const f = main.querySelector('#f-profile');
    f.querySelectorAll('.swatch').forEach(b => b.addEventListener('click', () => {
      colour = b.dataset.c;
      f.querySelectorAll('.swatch').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    }));
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = f.querySelector('#p-name').value.trim();
      if (!name) return toast('Please enter a name.', { error: true });
      busy(f.querySelector('[type=submit]'), async () => {
        try {
          await update('Members', m.id, { display_name: name, emoji: f.querySelector('#p-emoji').value.trim(), colour });
          toast('Profile saved');
          location.hash = '#/more';
        } catch (err) {
          if (err.code === 'CONFLICT') { toast('Your profile was changed on another device. Showing the latest — check and save again.'); profile.render(main); }
          else toastError(err);
        }
      });
    });
  }
};

// ---------------------------------------------------------------------------
export const devices = {
  title: 'Devices', tab: 'more', back: '#/more',
  async render(main) {
    main.innerHTML = '<div class="card"><div class="empty"><span class="spinner" style="display:inline-block"></span></div></div>';
    let list;
    try { list = await api('auth.sessions'); } catch (e) { main.innerHTML = `<div class="card"><p>${esc(e.message)}</p></div>`; return; }
    main.innerHTML = `
      <p class="muted" style="margin:4px 2px 12px">Everywhere you're signed in to ME. Signing a device out means it needs a new email code.</p>
      <div class="list">${list.map(s => `
        <div class="row" style="cursor:default"><span class="icon">${icon(/iPhone|Android/.test(s.device_label) ? 'phone' : 'devices')}</span>
          <span class="body"><span class="title">${esc(s.device_label)} ${s.current ? '<span class="badge sage">This device</span>' : ''}</span>
          <span class="sub" style="display:block">Signed in ${esc(relativeTime(s.created_at))} · active ${esc(relativeTime(s.last_seen_at))}</span></span>
          ${s.current ? '' : `<button class="btn ghost" data-revoke="${esc(s.id)}">Sign out</button>`}
        </div>`).join('')}</div>
      ${list.length > 1 ? '<button class="btn block" style="margin-top:14px" data-all>Sign out all other devices</button>' : ''}`;
    main.querySelectorAll('[data-revoke]').forEach(b => b.addEventListener('click', () => busy(b, async () => {
      try { await api('auth.revoke', { id: b.dataset.revoke }); toast('Device signed out'); devices.render(main); } catch (e) { toastError(e); }
    })));
    main.querySelector('[data-all]')?.addEventListener('click', async (e) => {
      if (!await confirmDialog({ title: 'Sign out other devices?', message: 'Only this device will stay signed in.', confirmLabel: 'Sign them out', danger: true })) return;
      busy(e.target, async () => {
        try { const r = await api('auth.revokeAll', { keepCurrent: true }); toast(`${r.revoked} device${r.revoked === 1 ? '' : 's'} signed out`); devices.render(main); }
        catch (err) { toastError(err); }
      });
    });
  }
};

// ---------------------------------------------------------------------------
const TABLE_LABEL = { Tasks: 'Task', Subtasks: 'Subtask', Events: 'Event', Reminders: 'Reminder', Supermarkets: 'Supermarket',
  GroceryItems: 'Grocery item', Recipes: 'Recipe', SharedRecipes: 'Shared recipe', RecipeIngredients: 'Ingredient', MealSlots: 'Meal slot', MealPlan: 'Meal',
  StorageLocations: 'Storage place', PantryItems: 'Fridge item', Notes: 'Note', Categories: 'Category' };

export const trash = {
  title: 'Recently deleted', tab: 'more', back: '#/more',
  async render(main) {
    main.innerHTML = '<div class="card"><div class="empty"><span class="spinner" style="display:inline-block"></span></div></div>';
    let items;
    try { items = await api('data.trash'); } catch (e) { main.innerHTML = `<div class="card"><p>${esc(e.message)}</p></div>`; return; }
    if (!items.length) {
      main.innerHTML = '<div class="card"><div class="empty"><div class="icon">🗑️</div><div class="title">Nothing here</div><p>Deleted items stay here for 30 days, then are removed for good.</p></div></div>';
      return;
    }
    main.innerHTML = `<p class="muted" style="margin:4px 2px 12px">Deleted items stay here for 30 days.</p>
      <div class="list">${items.map(it => `
        <div class="row" style="cursor:default"><span class="icon">${icon('trash')}</span>
          <span class="body"><span class="title">${esc(it.label)}</span>
          <span class="sub" style="display:block">${esc(TABLE_LABEL[it.table] || it.table)} · deleted ${esc(relativeTime(it.deleted_at))}</span></span>
          <button class="btn ghost" data-t="${esc(it.table)}" data-id="${esc(it.id)}">${icon('undo')} Restore</button></div>`).join('')}</div>`;
    main.querySelectorAll('[data-id]').forEach(b => b.addEventListener('click', () => busy(b, async () => {
      try { await restore(b.dataset.t, b.dataset.id); toast('Restored'); trash.render(main); } catch (e) { toastError(e); }
    })));
  }
};

// ---------------------------------------------------------------------------
export const about = {
  title: 'About & status', tab: 'more', back: '#/more',
  async render(main) {
    const s = getState();
    const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    main.innerHTML = `
      <div class="card"><dl class="kv">
        <dt>App version</dt><dd>${esc(APP_VERSION)}</dd>
        <dt>Last synced</dt><dd>${esc(relativeTime(s.lastSyncAt))}</dd>
        <dt>Server</dt><dd id="st-server">Checking…</dd>
        <dt>Last backup</dt><dd id="st-backup">…</dd>
        <dt>Reminder service</dt><dd id="st-ticker">…</dd>
        <dt>Emails left today</dt><dd id="st-quota">…</dd>
      </dl>
      <button class="btn block" style="margin-top:16px" data-sync>${icon('sync')} Sync now</button></div>
      ${standalone ? '' : `<div class="section-title">Add ME to your iPhone home screen</div>
      <div class="card"><ol style="padding-left:20px;color:var(--ink2);font-size:14px;display:grid;gap:6px">
        <li>Open this page in <strong>Safari</strong>.</li>
        <li>Tap the <strong>Share</strong> button, then <strong>Add to Home Screen</strong>.</li>
        <li>Open ME from the new icon and sign in once more (iPhone keeps home-screen apps separate from Safari).</li>
      </ol></div>`}`;
    main.querySelector('[data-sync]').addEventListener('click', (e) => busy(e.currentTarget, async () => {
      await sync(); const st = getState();
      st.status === 'idle' ? toast('Up to date') : toast(st.lastError?.message || 'Couldn\'t sync', { error: true });
      about.render(main);
    }));
    try {
      const st = await api('system.status', { appUrl: location.origin + location.pathname });
      main.querySelector('#st-ticker').textContent = st.tickerInstalled ? `On · checked ${relativeTime(st.lastTickAt)}` : 'Starting…';
      main.querySelector('#st-server').textContent = `OK · v${st.version}`;
      main.querySelector('#st-backup').textContent = st.lastBackupAt ? relativeTime(st.lastBackupAt) : 'Tonight (first one)';
      main.querySelector('#st-quota').textContent = String(st.emailQuotaLeft);
      if (st.lastNightlyError) {
        main.querySelector('.card').insertAdjacentHTML('afterend',
          `<div class="card tint-blush" style="margin-top:12px"><h3>Last night's job failed</h3><p>${esc(st.lastNightlyError)}</p></div>`);
      }
    } catch (e) {
      const el = main.querySelector('#st-server'); if (el) el.textContent = e.message;
    }
  }
};
