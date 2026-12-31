/* Employee attendance app (/me.html): sign in with Employee ID, punch in / out with location and selfie, calendar, requests. */
(function () {
  'use strict';
  const TK = 'scc_emp_token', DV = 'scc_emp_device', QK = 'scc_emp_queue';
  const root = document.getElementById('me-root');
  const S = { tab: 'home', home: null, dash: null, month: null, reqs: null, slips: null, batha: null, bmonth: null, bview: 'month', bweek: null, breqs: [], pos: null, posErr: '', offset: 0, team: null, busy: false };
  const $ = id => document.getElementById(id);
  const esc = s => String(s === null || s === undefined ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } }, del: k => { try { localStorage.removeItem(k); } catch { /* fine */ } } };
  const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : 'x' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10));
  const device = () => { let d = store.get(DV); if (!d || d.length < 8) { d = uuid(); store.set(DV, d); } return d; };
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const istNow = () => new Date(Date.now() + S.offset + 5.5 * 3600000);
  const todayIST = () => istNow().toISOString().slice(0, 10);
  const hm = iso => { const d = new Date(new Date(iso).getTime() + 5.5 * 3600000); let h = d.getUTCHours(); const m = String(d.getUTCMinutes()).padStart(2, '0'), ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${String(h).padStart(2, '0')}:${m} ${ap}`; };
  const dmy = d => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
  const hrs = h => `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, '0')}m`;

  function toast(msg, bad) { const t = $('me-toast'); t.textContent = msg; t.className = 'me-toast' + (bad ? ' bad' : ''); t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 4200); }
  async function api(method, path, body, raw) {
    const h = {}; const tk = store.get(TK); if (tk) h.Authorization = 'Bearer ' + tk; if (body) h['Content-Type'] = 'application/json';
    let res; try { res = await fetch('/api/me' + path, { method, headers: h, body: body ? JSON.stringify(body) : undefined }); } catch (e) { const er = new Error('No network. Please check your connection.'); er.offline = true; throw er; }
    if (raw && res.ok) return res;
    let j = {}; try { j = await res.json(); } catch { /* not json */ }
    if (res.status === 401 && tk && path !== '/login') { store.del(TK); renderLogin('Your session has ended. Please sign in again.'); const er = new Error('signed out'); er.signedOut = true; throw er; }
    if (!res.ok) { const er = new Error(j.error || 'Something went wrong. Please try again.'); er.status = res.status; er.setup = !!j.setup_required; throw er; }
    return j;
  }

  /* ── offline queue ── */
  const queue = () => { try { return JSON.parse(store.get(QK) || '[]'); } catch { return []; } };
  const saveQ = q => store.set(QK, JSON.stringify(q));
  async function flushQueue() {
    let q = queue(); if (!q.length || !store.get(TK)) return 0; let sent = 0;
    for (const item of q.slice()) {
      try { await api('POST', '/punch', item); q = q.filter(x => x.client_id !== item.client_id); saveQ(q); sent++; }
      catch (e) { if (e.offline || e.signedOut) break; if (e.status && e.status >= 400 && e.status < 500) { q = q.filter(x => x.client_id !== item.client_id); saveQ(q); toast(`A saved punch could not be sent: ${e.message}`, true); } else break; }
    }
    if (sent) toast(`${sent} saved punch${sent > 1 ? 'es' : ''} sent.`);
    return sent;
  }
  window.addEventListener('online', async () => { if (await flushQueue() && store.get(TK)) loadTab(true); });

  /* ── sign in ── */
  function renderLogin(msg) {
    root.innerHTML = `<div class="me-login"><div class="me-logo"><img src="/img/logo.png" alt="Sri Charan Constructions"><h1>Sri Charan Constructions</h1><p>Employee attendance</p></div>
      <form id="lg" autocomplete="on"><div class="me-field"><label for="lg-id">Employee ID</label><input id="lg-id" autocomplete="username" autocapitalize="characters" placeholder="SCC-001" value="${esc(store.get('scc_emp_last') || '')}"></div>
      <div class="me-field"><label for="lg-pw">Password</label><div class="me-pw"><input id="lg-pw" type="password" autocomplete="current-password" placeholder="Your password"><button type="button" id="lg-eye">Show</button></div></div>
      <div class="me-err" id="lg-err" role="alert">${esc(msg || '')}</div><button class="me-btn pri full" id="lg-go" type="submit">Sign in</button></form>
      <p class="me-note">First time? Your password is your phone number. You will be asked to set a new one.<br>Forgot it? Ask the Admin to reset it.<br><br><a href="/login.html" style="color:#B34F00">Supervisor / Admin sign in</a></p></div>`;
    $('lg-eye').onclick = () => { const i = $('lg-pw'); i.type = i.type === 'password' ? 'text' : 'password'; $('lg-eye').textContent = i.type === 'password' ? 'Show' : 'Hide'; };
    $('lg').onsubmit = async e => {
      e.preventDefault(); const b = $('lg-go'); $('lg-err').textContent = ''; b.disabled = true; b.textContent = 'Signing in...';
      try { const code = $('lg-id').value.trim().toUpperCase(); const r = await api('POST', '/login', { emp_code: code, password: $('lg-pw').value }); store.set(TK, r.token); store.set('scc_emp_last', code); if (r.must_change_password) renderChangePw(true, $('lg-pw').value); else start(); }
      catch (er) { $('lg-err').textContent = er.message; b.disabled = false; b.textContent = 'Sign in'; }
    };
  }
  function renderChangePw(first, current) {
    root.innerHTML = `<div class="me-login"><div class="me-logo"><img src="/img/logo.png" alt=""><h1>${first ? 'Set your new password' : 'Change password'}</h1><p>${first ? 'Your phone number is only for the first sign in.' : ''}</p></div>
      <form id="cp">${first ? '' : '<div class="me-field"><label for="cp-cur">Current password</label><input id="cp-cur" type="password" autocomplete="current-password"></div>'}
      <div class="me-field"><label for="cp-new">New password</label><input id="cp-new" type="password" autocomplete="new-password" placeholder="6 or more characters"></div>
      <div class="me-field"><label for="cp-new2">Type it again</label><input id="cp-new2" type="password" autocomplete="new-password"></div>
      <div class="me-err" id="cp-err" role="alert"></div><button class="me-btn pri full" id="cp-go" type="submit">Save password</button>${first ? '' : '<button class="me-btn full" id="cp-back" type="button" style="margin-top:10px">Cancel</button>'}</form></div>`;
    if (!first) $('cp-back').onclick = () => start();
    $('cp').onsubmit = async e => {
      e.preventDefault(); const n = $('cp-new').value; if (n !== $('cp-new2').value) { $('cp-err').textContent = 'The two passwords are not the same.'; return; }
      const b = $('cp-go'); b.disabled = true; $('cp-err').textContent = '';
      try { const r = await api('POST', '/change-password', { current: first ? current : $('cp-cur').value, next: n }); store.set(TK, r.token); toast('Password saved.'); start(); }
      catch (er) { $('cp-err').textContent = er.message; b.disabled = false; }
    };
  }

  /* ── shell ── */
  const TABS_ALL = [['home', '&#8962;', 'Home'], ['batha', '&#8377;', 'Batha'], ['dash', '&#9638;', 'Dashboard'], ['req', '&#9776;', 'Requests'], ['me', '&#9787;', 'Profile']];
  const tabs = () => TABS_ALL.filter(t => t[0] !== 'batha' || (S.home && S.home.batha));
  function shell(title, inner) {
    const av = esc(((S.home && S.home.employee.name) || '?').trim().charAt(0).toUpperCase());
    root.innerHTML = `<header class="me-head"><span>${esc(title)}</span><span class="me-av">${av}</span></header><main class="me-main" id="me-main">${inner}</main>
      <nav class="me-nav" aria-label="Main">${tabs().map(([k, ic, t]) => `<button type="button" data-tab="${k}" class="${S.tab === k ? 'on' : ''}"><b>${ic}</b>${t}${k === 'req' && S.home && S.home.team && S.team && S.team.pending ? `<span class="dot">${S.team.pending}</span>` : ''}</button>`).join('')}</nav>`;
    root.querySelectorAll('[data-tab]').forEach(b => { b.onclick = () => { S.tab = b.dataset.tab; loadTab(); }; });
  }
  const spin = () => { const m = $('me-main'); if (m) m.innerHTML = '<div class="me-spin">Loading...</div>'; };
  async function start() {
    S.tab = 'home'; try { await loadHome(); } catch (e) { if (!e.signedOut) { if (e.status === 403) return renderChangePw(true, ''); toast(e.message, true); renderLogin(e.message); } return; }
    flushQueue().then(n => { if (n) loadTab(true); }); loadTab();
  }
  async function loadHome() { const h = await api('GET', '/home'); S.home = h; S.offset = new Date(h.server_time).getTime() - Date.now(); return h; }
  async function loadTab(quiet) {
    try {
      if (S.tab === 'home') { if (!quiet || !S.home) await loadHome(); else await loadHome(); return viewHome(); }
      shell(({ dash: 'Dashboard', req: 'Requests', me: 'Profile', batha: 'Batha' })[S.tab], ''); spin();
      if (S.tab === 'batha') { await loadBatha(); viewBatha(); } else if (S.tab === 'dash') { await loadDash(); viewDash(); } else if (S.tab === 'req') { await loadReqs(); viewReqs(); } else viewProfile();
    } catch (e) { if (!e.signedOut) { const m = $('me-main'); if (m) m.innerHTML = `<div class="me-card"><div class="me-err">${esc(e.message)}</div><button class="me-btn full" id="retry">Try again</button></div>`; const r = $('retry'); if (r) r.onclick = () => loadTab(); else toast(e.message, true); } }
  }

  /* ── location ── */
  const dist = (a, b, c, d) => { const R = 6371000, r = x => x * Math.PI / 180, dl = r(c - a), dn = r(d - b), q = Math.sin(dl / 2) ** 2 + Math.cos(r(a)) * Math.cos(r(c)) * Math.sin(dn / 2) ** 2; return Math.round(2 * R * Math.asin(Math.sqrt(q))); };
  let watchId = null;
  function watch() {
    if (watchId !== null || !navigator.geolocation) { if (!navigator.geolocation) { S.posErr = 'This phone cannot give its location.'; } return; }
    watchId = navigator.geolocation.watchPosition(p => { S.pos = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }; S.posErr = ''; paintChip(); }, e => { S.posErr = e.code === 1 ? 'Location is switched off for this website. Turn it on to punch.' : 'Could not find your location yet.'; paintChip(); }, { enableHighAccuracy: true, maximumAge: 15000, timeout: 20000 });
  }
  function nearest() { const h = S.home; if (!S.pos || !h || !h.sites.length) return null; let b = null; h.sites.forEach(s => { const d = dist(s.lat, s.lng, S.pos.lat, S.pos.lng); if (!b || d < b.d) b = { name: s.name, d, allow: s.radius_m }; }); return b; }
  function chipHtml() {
    const h = S.home; if (S.posErr && !S.pos) return `<span class="me-chip bad">${esc(S.posErr)}</span>`;
    if (!S.pos) return '<span class="me-chip">Finding your location...</span>';
    const n = nearest(); if (!n) return `<span class="me-chip ok">&#9679; Location found${S.pos.acc ? ` (+/- ${Math.round(S.pos.acc)} m)` : ''}</span><small style="display:block;margin-top:4px;color:#5B6678">Your location is saved with each punch. The Admin has not set the site location yet, so the distance is not checked.</small>`;
    return n.d <= n.allow ? `<span class="me-chip ok">&#9679; At ${esc(n.name)} (${n.d} m)</span>` : (h.rules.geofence_on ? `<span class="me-chip bad">${n.d} m from ${esc(n.name)}. Go to the site to punch.</span>` : `<span class="me-chip">${n.d} m from ${esc(n.name)}</span>`);
  }
  function paintChip() { const c = $('me-chip'); if (c) c.innerHTML = chipHtml(); paintMap(); }
  // Google Maps, as it is: the map shows your live position (a new map is drawn only when you have moved about 15 m).
  let mapAt = null;
  function paintMap() {
    const box = $('me-map'); if (!box) { mapAt = null; return; } if (!S.pos) return;
    if (mapAt && dist(mapAt.lat, mapAt.lng, S.pos.lat, S.pos.lng) < 15 && box.firstChild) return;
    mapAt = { lat: S.pos.lat, lng: S.pos.lng };
    box.innerHTML = `<iframe title="Your live location on Google Maps" loading="lazy" referrerpolicy="no-referrer-when-downgrade" src="https://maps.google.com/maps?q=${S.pos.lat.toFixed(6)},${S.pos.lng.toFixed(6)}&z=18&hl=en&output=embed"></iframe><a class="me-map" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${S.pos.lat.toFixed(6)},${S.pos.lng.toFixed(6)}">Open in Google Maps</a>`;
  }

  /* ── home / punch ── */
  let clockT = null;
  function tickClock() { const c = $('me-clock'); if (!c) { clearInterval(clockT); clockT = null; return; } const d = istNow(); let h = d.getUTCHours(); const ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; c.innerHTML = `${String(h).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}<small>${ap}</small>`; }
  function viewHome() {
    const h = S.home, q = queue(), ins = h.punches.filter(p => p.kind === 'in'), outs = h.punches.filter(p => p.kind === 'out');
    const label = h.state === 'out' ? 'Punch in' : h.state === 'in' ? 'Punch out' : 'Done today', cls = h.state === 'in' ? 'out' : h.state === 'done' ? 'done' : '';
    const d = istNow(), dateTxt = `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getUTCDay()]}, ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()].slice(0, 3)} ${d.getUTCFullYear()}`;
    shell('Home', `${q.length ? `<div class="me-queue">${q.length} punch${q.length > 1 ? 'es are' : ' is'} saved on this phone and will be sent when the network returns.</div>` : ''}
      <div class="me-hello">Welcome,<b>${esc(h.employee.name)}</b></div><div class="me-clock" id="me-clock"></div><div class="me-date">${dateTxt}</div>
      <div style="text-align:center;margin-top:12px" id="me-chip">${chipHtml()}</div><div class="me-live" id="me-map"></div>
      <button class="me-punch ${cls}" id="me-punch" ${h.state === 'done' ? 'disabled' : ''}><span>${h.state === 'in' ? '&#9726;' : '&#9757;'}</span>${label}</button>
      <div class="me-3"><div>In<b>${ins[0] ? hm(ins[0].at) : '--:--'}</b></div><div>Out<b>${outs.length ? hm(outs[outs.length - 1].at) : '--:--'}</b></div><div>Hours<b>${hrs(h.state === 'in' && ins[0] ? Math.max(0, (Date.now() + S.offset - new Date(ins[0].at).getTime()) / 3600000) : h.hours)}</b></div></div>
      ${h.late ? '<p class="me-hint" style="color:#B34F00;font-weight:600">You punched in after ' + esc(h.rules.late_after) + ' today (late).</p>' : ''}
      <p class="me-hint">${h.rules.selfie_required ? 'A selfie is taken with each punch. ' : ''}No network? The punch is saved on your phone and sent later.</p>`);
    tickClock(); if (!clockT) clockT = setInterval(tickClock, 1000); watch();
    mapAt = null; paintMap();
    $('me-punch').onclick = () => { if (h.state !== 'done') punchFlow(h.state === 'out' ? 'in' : 'out'); };
  }
  function dialog(html) { const ov = document.createElement('div'); ov.className = 'me-ov'; ov.innerHTML = `<div class="me-box" role="dialog" aria-modal="true"><button class="me-x" aria-label="Close" type="button">&times;</button>${html}</div>`; document.body.appendChild(ov); const close = () => ov.remove(); ov.querySelector('.me-x').onclick = close; ov.addEventListener('mousedown', e => { ov._d = e.target === ov; }); ov.addEventListener('click', e => { if (ov._d && e.target === ov) close(); }); return { el: ov.querySelector('.me-box'), close }; }
  function shrink(file) {
    return new Promise((ok, no) => {
      const url = URL.createObjectURL(file), img = new Image();
      img.onload = () => { const m = 640, k = Math.min(1, m / Math.max(img.width, img.height)), c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url); ok(c.toDataURL('image/jpeg', 0.6)); };
      img.onerror = () => { URL.revokeObjectURL(url); no(new Error('That photo could not be read.')); }; img.src = url;
    });
  }
  function getPos() { return new Promise((ok, no) => { if (!navigator.geolocation) return no(new Error('This phone cannot give its location.')); navigator.geolocation.getCurrentPosition(p => ok({ lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }), e => no(new Error(e.code === 1 ? 'Location is switched off for this website. Turn it on in your browser settings and try again.' : 'Could not find your location. Move to open sky and try again.')), { enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 }); }); }
  function punchFlow(kind) {
    const h = S.home, word = kind === 'in' ? 'in' : 'out';
    const go = photo => {
      const d = dialog(`<h2>Punch ${word}</h2>${photo ? `<img class="me-prev" src="${photo}" alt="Your selfie">` : ''}<p style="margin:0 0 12px;color:#5B6678;font-size:14px">${istNow().toISOString().slice(11, 16)} IST &middot; ${esc(h.employee.name)}</p><div class="me-err" id="pf-err" role="alert"></div>
        <div class="me-acts">${photo ? '<button class="me-btn" id="pf-re" type="button">Retake</button>' : '<button class="me-btn" id="pf-no" type="button">Cancel</button>'}<button class="me-btn ${kind === 'in' ? 'ok' : 'no'}" id="pf-ok" type="button" style="${kind === 'in' ? '' : 'background:#D92D20;color:#fff;border-color:#D92D20'}">Confirm punch ${word}</button></div>`);
      const re = d.el.querySelector('#pf-re'), no = d.el.querySelector('#pf-no'); if (re) re.onclick = () => { d.close(); pick(); }; if (no) no.onclick = d.close;
      d.el.querySelector('#pf-ok').onclick = async () => {
        const b = d.el.querySelector('#pf-ok'), er = d.el.querySelector('#pf-err'); b.disabled = true; b.textContent = 'Getting your location...'; er.textContent = '';
        let pos = null; try { pos = await getPos(); } catch (e) { if (h.rules.geofence_on) { er.textContent = e.message; b.disabled = false; b.textContent = `Confirm punch ${word}`; return; } }
        const body = { kind, device_id: device(), client_id: uuid(), photo: photo || undefined, lat: pos ? pos.lat : undefined, lng: pos ? pos.lng : undefined, accuracy: pos ? pos.acc : undefined };
        b.textContent = 'Sending...';
        try { const r = await api('POST', '/punch', body); d.close(); toast(`Punched ${word} at ${hm(r.at)}${r.site ? ' (' + r.site + ')' : ''}.`); loadTab(); }
        catch (e) {
          if (e.offline && h.rules.offline_allowed !== false) { const q = queue(); q.push({ ...body, client_time: new Date().toISOString() }); saveQ(q); d.close(); toast('No network. Punch saved on this phone and will be sent later.'); loadTab(true); }
          else if (!e.signedOut) { er.textContent = e.message; b.disabled = false; b.textContent = `Confirm punch ${word}`; }
        }
      };
    };
    const pick = () => {
      if (!h.rules.selfie_required) return go(null);
      const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.setAttribute('capture', 'user'); f.style.display = 'none'; document.body.appendChild(f);
      f.onchange = async () => { const file = f.files && f.files[0]; f.remove(); if (!file) return; try { go(await shrink(file)); } catch (e) { toast(e.message, true); } };
      f.click();
    };
    pick();
  }

  /* ── Batha (daily allowance): punch in / out with a photo; paid half or full by the hours worked ── */
  const addDay = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
  const monOf = d => addDay(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7));
  const shortD = d => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)}`;
  async function loadBatha() {
    S.bmonth = S.bmonth || todayIST().slice(0, 7);
    if (S.bview === 'week') S.bweek = S.bweek || monOf(todayIST());
    S.batha = await api('GET', S.bview === 'week' ? `/batha?from=${S.bweek}&to=${addDay(S.bweek, 6)}` : '/batha?month=' + S.bmonth);
    S.offset = new Date(S.batha.server_time).getTime() - Date.now();
    try { S.breqs = (await api('GET', '/batha/requests')).data; } catch (e) { if (e.signedOut) throw e; S.breqs = []; }
  }
  const inr = n => '\u20B9' + (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const BWORD = { none: 'No batha', half: 'Half batha', full: 'Full batha' };
  function viewBatha() {
    const b = S.batha, r = b.rules, st = b.state, [y, m] = b.month.split('-').map(Number);
    const label = st === 'out' ? 'Start batha (punch in)' : st === 'in' ? 'Finish batha (punch out)' : 'Batha done today', cls = st === 'in' ? 'out' : st === 'done' ? 'done' : '';
    const live = st === 'in' && b.in_at ? Math.max(0, (Date.now() + S.offset - new Date(b.in_at).getTime()) / 3600000) : (b.today_day ? b.today_day.hours : 0);
    const result = b.today_day ? `<div class="me-bres ${b.today_day.status}"><b>${BWORD[b.today_day.status]}${b.today_day.amount ? ' &middot; ' + inr(b.today_day.amount) : ''}</b><small>for ${hrs(b.today_day.hours)} worked today</small></div>` : '';
    const rows = b.days.map(d => `<div class="me-row"><div><b>${dmy(d.date)}</b><small>${d.in ? hm(d.in) : '--:--'} to ${d.out ? hm(d.out) : '--:--'} &middot; ${hrs(d.hours)}${d.site ? ' &middot; ' + esc(d.site) : ''}${d.by_admin ? ' &middot; set by Admin' : ''}</small></div><div style="text-align:right"><span class="me-bs ${d.status}">${BWORD[d.status]}</span><small style="display:block">${d.amount ? inr(d.amount) : ''}</small></div></div>`).join('');
    shell('Batha', `<div class="me-hello">Daily allowance<b>Batha</b></div><div class="me-clock" id="me-clock"></div>
      <div class="me-bnote">Up to <b>${r.half_up_to_hours} h</b> = Half batha <b>${inr(b.rates.half)}</b> &middot; More than ${r.half_up_to_hours} h = Full batha <b>${inr(b.rates.full)}</b>${r.min_hours > 0 ? `<br>Less than ${r.min_hours} h = no batha` : ''}</div>
      <button class="me-punch ${cls}" id="bt-punch" ${st === 'done' ? 'disabled' : ''}><span>${st === 'in' ? '&#9726;' : '&#9757;'}</span>${label}</button>
      <div class="me-3"><div>In<b>${b.in_at ? hm(b.in_at) : '--:--'}</b></div><div>Out<b>${b.out_at ? hm(b.out_at) : '--:--'}</b></div><div>Hours<b>${hrs(live)}</b></div></div>${result}
      ${r.photo_required ? '<p class="me-hint">A photo is taken as proof with each batha punch.</p>' : ''}
      <div class="me-card"><div class="me-acts" style="margin:0 0 10px"><button type="button" class="me-btn sm ${S.bview === 'week' ? 'pri' : ''}" data-bv="week">Week</button><button type="button" class="me-btn sm ${S.bview === 'month' ? 'pri' : ''}" data-bv="month">Month</button></div>
        <div class="me-cal-h"><button type="button" id="bp" aria-label="Earlier">&lsaquo;</button><span>${S.bview === 'week' ? `${shortD(b.range.from)} to ${shortD(b.range.to)}` : `${MONTHS[m - 1]} ${y}`}</span><button type="button" id="bn" aria-label="Later">&rsaquo;</button></div>
        <div class="me-tiles" style="margin:6px 0 0"><div><b>${b.totals.half}</b>Half</div><div><b>${b.totals.full}</b>Full</div><div><b style="color:#1F7A4D">${inr(b.totals.amount)}</b>Total</div></div></div>
      ${b.totals.half + b.totals.full > 0 ? '<button type="button" class="me-btn full" id="bt-slip" style="margin-top:10px">Download batha slip (PDF)</button>' : ''}
      ${rows ? `<div class="me-card">${rows}</div>` : `<p class="me-hint" style="text-align:center">No batha recorded in this ${S.bview}.</p>`}
      ${r.allow_missed_punch ? '<button type="button" class="me-btn full" id="bt-miss" style="margin-top:6px">Missed a batha punch? Ask Admin</button>' : ''}
      ${S.breqs.length ? `<div class="me-card" style="margin-top:12px"><h3>My batha requests</h3>${S.breqs.map(q => `<div class="me-row"><div>${dmy(q.date)} &middot; ${q.in_time} to ${q.out_time}<small>${esc(q.reason)}${q.decision_note ? ' &middot; ' + esc(q.decided_by) + ': ' + esc(q.decision_note) : ''}</small></div><div style="text-align:right"><span class="me-chip ${q.status === 'approved' ? 'ok' : q.status === 'rejected' ? 'bad' : ''}">${({ pending: 'Waiting', approved: 'Approved', rejected: 'Refused', cancelled: 'Withdrawn' })[q.status]}</span>${q.status === 'pending' ? `<button type="button" class="me-link" data-bc="${esc(q.id)}" style="display:block;margin-left:auto">Withdraw</button>` : ''}</div></div>`).join('')}</div>` : ''}`);
    tickClock(); if (!clockT) clockT = setInterval(tickClock, 1000);
    $('bt-punch').onclick = () => { if (st !== 'done') bathaFlow(st === 'out' ? 'in' : 'out'); };
    $('bp').onclick = () => shiftBatha(-1); $('bn').onclick = () => shiftBatha(1);
    root.querySelectorAll('[data-bv]').forEach(x => { x.onclick = async () => { S.bview = x.dataset.bv; spin(); try { await loadBatha(); viewBatha(); } catch (e) { if (!e.signedOut) toast(e.message, true); } }; });
    const sl = $('bt-slip'); if (sl) sl.onclick = async () => { sl.disabled = true; try { const { from, to } = b.range, res = await api('GET', `/batha/slip.pdf?from=${from}&to=${to}`, null, true), blob = await res.blob(), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `Batha-${from}-to-${to}.pdf`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); } catch (e) { if (!e.signedOut) toast(e.message, true); } sl.disabled = false; };
    const ms = $('bt-miss'); if (ms) ms.onclick = bathaMissForm;
    root.querySelectorAll('[data-bc]').forEach(x => { x.onclick = async () => { x.disabled = true; try { await api('POST', `/batha/requests/${x.dataset.bc}/cancel`); toast('Request withdrawn.'); loadTab(); } catch (e) { if (!e.signedOut) { toast(e.message, true); x.disabled = false; } } }; });
  }
  function bathaMissForm() {
    const td = todayIST(), f = (id, label, input) => `<div class="me-field"><label for="${id}">${label}</label>${input}</div>`, back = S.batha.rules.request_days_back;
    const d = dialog(`<h2>Missed batha punch</h2><p style="margin:0 0 10px;color:#5B6678;font-size:14px">Tell the Admin when you started and finished batha. You can ask for up to ${back} day${back === 1 ? '' : 's'} back.</p>${f('bm-d', 'Date', `<input id="bm-d" type="date" value="${td}" max="${td}" min="${addDay(td, -back)}">`)}${f('bm-in', 'In time', '<input id="bm-in" type="time" value="08:00">')}${f('bm-out', 'Out time', '<input id="bm-out" type="time" value="17:00">')}${f('bm-why', 'Reason', '<textarea id="bm-why" maxlength="200" placeholder="Write a short reason"></textarea>')}<div class="me-err" id="bm-err" role="alert"></div><div class="me-acts"><button type="button" class="me-btn" id="bm-no">Close</button><button type="button" class="me-btn pri" id="bm-ok">Send to Admin</button></div>`);
    d.el.querySelector('#bm-no').onclick = d.close;
    d.el.querySelector('#bm-ok').onclick = async () => {
      const v = id => d.el.querySelector('#' + id).value, b = d.el.querySelector('#bm-ok'), er = d.el.querySelector('#bm-err'); er.textContent = ''; b.disabled = true;
      try { await api('POST', '/batha/requests', { date: v('bm-d'), in_time: v('bm-in'), out_time: v('bm-out'), reason: v('bm-why') }); d.close(); toast('Request sent to Admin.'); loadTab(); }
      catch (e) { if (!e.signedOut) { er.textContent = e.message; b.disabled = false; } }
    };
  }
  async function shiftBatha(n) { if (S.bview === 'week') S.bweek = addDay(S.bweek, 7 * n); else { const [y, m] = S.bmonth.split('-').map(Number); S.bmonth = new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7); } spin(); try { await loadBatha(); viewBatha(); } catch (e) { if (!e.signedOut) toast(e.message, true); } }
  function bathaFlow(kind) {
    const b = S.batha, word = kind === 'in' ? 'in' : 'out';
    const go = photo => {
      const d = dialog(`<h2>Batha punch ${word}</h2>${photo ? `<img class="me-prev" src="${photo}" alt="Your photo">` : ''}<p style="margin:0 0 12px;color:#5B6678;font-size:14px">${istNow().toISOString().slice(11, 16)} IST &middot; ${esc(S.home.employee.name)}</p><div class="me-err" id="bf-err" role="alert"></div>
        <div class="me-acts">${photo ? '<button class="me-btn" id="bf-re" type="button">Retake</button>' : '<button class="me-btn" id="bf-no" type="button">Cancel</button>'}<button class="me-btn ${kind === 'in' ? 'ok' : 'no'}" id="bf-ok" type="button" style="${kind === 'in' ? '' : 'background:#D92D20;color:#fff;border-color:#D92D20'}">Confirm punch ${word}</button></div>`);
      const re = d.el.querySelector('#bf-re'), no = d.el.querySelector('#bf-no'); if (re) re.onclick = () => { d.close(); pick(); }; if (no) no.onclick = d.close;
      d.el.querySelector('#bf-ok').onclick = async () => {
        const btn = d.el.querySelector('#bf-ok'), er = d.el.querySelector('#bf-err'); btn.disabled = true; btn.textContent = 'Getting your location...'; er.textContent = '';
        let pos = null; try { pos = await getPos(); } catch (e) { if (b.rules.location_required) { er.textContent = e.message; btn.disabled = false; btn.textContent = `Confirm punch ${word}`; return; } }
        btn.textContent = 'Sending...';
        try {
          const r = await api('POST', '/batha/punch', { kind, device_id: device(), client_id: uuid(), photo: photo || undefined, lat: pos ? pos.lat : undefined, lng: pos ? pos.lng : undefined, accuracy: pos ? pos.acc : undefined });
          d.close(); toast(kind === 'out' && r.status ? `${BWORD[r.status]}${r.amount ? ' ' + inr(r.amount) : ''} saved for ${hrs(r.hours)}.` : `Batha started at ${hm(r.at)}.`); S.home.batha = true; loadTab();
        } catch (e) { if (!e.signedOut) { er.textContent = e.offline ? 'No network. Batha needs a network connection. Please try again when it returns.' : e.message; btn.disabled = false; btn.textContent = `Confirm punch ${word}`; } }
      };
    };
    const pick = () => {
      if (!b.rules.photo_required) return go(null);
      const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.setAttribute('capture', 'environment'); f.style.display = 'none'; document.body.appendChild(f);
      f.onchange = async () => { const file = f.files && f.files[0]; f.remove(); if (!file) return; try { go(await shrink(file)); } catch (e) { toast(e.message, true); } };
      f.click();
    };
    pick();
  }

  /* ── dashboard ── */
  async function loadDash() { S.month = S.month || todayIST().slice(0, 7); S.dash = await api('GET', '/dashboard?month=' + S.month); }
  const mapLink = (lat, lng) => lat === null || lat === undefined || lng === null || lng === undefined ? '' : `<a class="me-map" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${encodeURIComponent(lat + ',' + lng)}">View on map</a>`;
  async function showDay(date) {
    try {
      const r = await api('GET', `/day?date=${encodeURIComponent(date)}`), names = { P: 'Present', A: 'Absent', H: 'Half day', L: 'Leave', W: 'Weekly off' };
      const rows = r.punches.map(p => `<div class="me-row"><div><b>${p.kind === 'in' ? 'Punch in' : 'Punch out'}</b> &middot; ${hm(p.at)}${p.offline ? ' <small style="display:inline">(sent later)</small>' : ''}<small>${p.lat !== null ? `${p.site ? esc(p.site) + ' &middot; ' : ''}${p.distance_m !== null ? Math.round(p.distance_m) + ' m from site &middot; ' : ''}${Number(p.lat).toFixed(5)}, ${Number(p.lng).toFixed(5)}${p.accuracy_m ? ' (+/- ' + Math.round(p.accuracy_m) + ' m)' : ''}` : (p.note ? esc(p.note) : 'No location')}</small></div><div style="text-align:right">${mapLink(p.lat, p.lng)}</div></div>`).join('');
      dialog(`<h2>${dmy(date)}</h2><div class="me-kv"><span>Day</span><b>${r.status ? names[r.status] || r.status : 'Not marked'}${r.late ? ' &middot; Late' : ''}</b></div><div class="me-kv"><span>Hours worked</span><b>${Math.floor(r.hours)}h ${String(Math.round((r.hours % 1) * 60)).padStart(2, '0')}m</b></div>${r.ot_hours ? `<div class="me-kv"><span>Overtime</span><b>${r.ot_hours} h</b></div>` : ''}${rows || '<div class="me-empty">No punches on this day.</div>'}`);
    } catch (e) { if (!e.signedOut) toast(e.message, true); }
  }
  function viewDash() {
    const d = S.dash, c = d.counts, [y, m] = d.month.split('-').map(Number), first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay(), dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const hol = new Set(d.holidays.map(h => h.date)); let cells = ['S', 'M', 'T', 'W', 'T', 'F', 'S'].map(x => `<div class="w">${x}</div>`).join('') + '<div></div>'.repeat(first);
    for (let i = 1; i <= dim; i++) {
      const ds = `${d.month}-${String(i).padStart(2, '0')}`, st = d.days[ds], wd = (first + i - 1) % 7; let cl = '';
      if (st) cl = 'c-' + st; else if (hol.has(ds)) cl = 'c-HOL'; else if (d.weekly_off.includes(wd) && ds <= d.today) cl = 'c-W'; else if (ds < d.today && ds >= d.joined_on) cl = '';
      cells += `<div class="d tap ${ds === d.today ? 'today' : ''}" data-day="${ds}" role="button" tabindex="0" aria-label="Details for ${dmy(ds)}"><span>${i}</span><i class="${cl}" ${cl ? '' : 'style="background:transparent"'}></i></div>`;
    }
    const mx = Math.max(10, ...d.last7.map(x => x.hours || 0));
    shell('Dashboard', `<div class="me-tiles"><div><b style="color:#1F7A4D">${c.present}</b>Present</div><div><b style="color:#D92D20">${c.absent}</b>Absent</div><div><b style="color:#2563EB">${c.leave}</b>Leave</div><div><b style="color:#B34F00">${c.late}</b>Late</div></div>
      <div class="me-card"><div class="me-cal-h"><button type="button" id="mp" aria-label="Earlier month">&lsaquo;</button><span>${MONTHS[m - 1]} ${y}</span><button type="button" id="mn" aria-label="Later month">&rsaquo;</button></div><div class="me-cal">${cells}</div>
      <div class="me-leg"><span><i class="c-P"></i>Present</span><span><i class="c-A"></i>Absent</span><span><i class="c-H"></i>Half day</span><span><i class="c-L"></i>Leave</span><span><i class="c-W"></i>Off</span><span><i class="c-HOL"></i>Holiday</span></div></div>
      ${c.half || c.ot_hours ? `<div class="me-card"><div class="me-kv"><span>Half days</span><b>${c.half}</b></div><div class="me-kv"><span>Overtime hours</span><b>${c.ot_hours}</b></div></div>` : ''}
      <div class="me-card"><h3>Hours worked, last 7 days</h3><div class="me-bars">${d.last7.map(x => `<div><div class="v">${x.hours === null ? '' : x.hours.toFixed(1)}</div><div class="b" style="height:${x.hours ? Math.round(x.hours / mx * 88) : 2}px"></div>${Number(x.date.slice(8))}</div>`).join('')}</div></div>`);
    $('mp').onclick = () => shiftMonth(-1); $('mn').onclick = () => shiftMonth(1);
    document.querySelectorAll('.me-cal [data-day]').forEach(el => { const go = () => showDay(el.dataset.day); el.onclick = go; el.onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }; });
  }
  async function shiftMonth(n) { const [y, m] = S.month.split('-').map(Number), t = new Date(Date.UTC(y, m - 1 + n, 1)); S.month = t.toISOString().slice(0, 7); spin(); try { await loadDash(); viewDash(); } catch (e) { if (!e.signedOut) toast(e.message, true); } }

  /* ── requests ── */
  const KIND = { leave: 'Leave', regularise: 'Missed punch', permission: 'Permission', overtime: 'Overtime' };
  async function loadReqs() {
    const jobs = [api('GET', '/requests').then(r => { S.reqs = r.data; }), api('GET', '/payslips').then(r => { S.slips = r.months; })];
    if (S.home && S.home.team) jobs.push(api('GET', '/team/today').then(r => { S.team = r; }));
    await Promise.all(jobs);
  }
  function viewReqs() {
    const tm = S.team, al = (S.home && S.home.rules && S.home.rules.allow) || {}, t = (ic, label, k) => al[k] === false ? '' : `<button class="me-tile" type="button" data-k="${k}"><b>${ic}</b>${label}</button>`;
    shell('Requests', `<div class="me-grid">${t('&#127796;', 'Leave', 'leave')}${t('&#9998;', 'Missed punch', 'regularise')}${t('&#9201;', 'Permission', 'permission')}${t('&#9889;', 'Overtime', 'overtime')}${t('&#128196;', 'Pay slips', 'slips')}</div>
      ${tm ? `<div class="me-card" style="margin-top:12px"><h3>Team${tm.scope === 'all' ? '' : ' &middot; ' + esc(tm.scope)}</h3><div class="me-row"><span>Today</span><button class="me-link" id="tt" type="button">${tm.counts.present} of ${tm.counts.total} punched in &rsaquo;</button></div><div class="me-row"><span>Waiting for approval</span><button class="me-link" id="ta" type="button">${tm.pending} &rsaquo;</button></div>${S.home && S.home.rules.allow_muster !== false ? '<div class="me-row"><span>Site muster<small>Mark who worked today</small></span><button class="me-link" id="tm" type="button">Open &rsaquo;</button></div>' : ''}</div>` : ''}
      <div class="me-card" style="margin-top:12px"><h3>My requests</h3>${S.reqs.length ? S.reqs.map(r => `<div class="me-row"><div>${KIND[r.kind]} &middot; ${dmy(r.date_from)}${r.date_to !== r.date_from ? ' to ' + dmy(r.date_to) : ''}${r.hours ? ' &middot; ' + r.hours + ' h' : ''}<small>${esc(r.reason)}${r.decision_note ? ' &middot; ' + esc(r.decision_note) : ''}</small></div><div style="text-align:right"><span class="me-st ${r.status}">${r.status}</span>${r.status === 'pending' ? `<br><button class="me-link" data-c="${r.id}" type="button">Withdraw</button>` : ''}</div></div>`).join('') : '<div class="me-empty">No requests yet.</div>'}</div>`);
    root.querySelectorAll('[data-k]').forEach(b => { b.onclick = () => (b.dataset.k === 'slips' ? slipsDialog() : reqForm(b.dataset.k)); });
    root.querySelectorAll('[data-c]').forEach(b => { b.onclick = async () => { try { await api('POST', `/requests/${b.dataset.c}/cancel`); toast('Request withdrawn.'); loadTab(); } catch (e) { if (!e.signedOut) toast(e.message, true); } }; });
    const tt = $('tt'), ta = $('ta'), tmu = $('tm'); if (tt) tt.onclick = teamToday; if (ta) ta.onclick = teamReqs; if (tmu) tmu.onclick = () => musterOpen();
  }
  function reqForm(kind) {
    const td = todayIST(), f = (id, label, input) => `<div class="me-field"><label for="${id}">${label}</label>${input}</div>`;
    const dates = kind === 'leave' ? f('rq-from', 'From date', `<input id="rq-from" type="date" value="${td}">`) + f('rq-to', 'To date', `<input id="rq-to" type="date" value="${td}">`) : f('rq-from', 'Date', `<input id="rq-from" type="date" value="${td}" max="${kind === 'regularise' ? td : ''}">`);
    const extra = kind === 'regularise' ? f('rq-in', 'In time', '<input id="rq-in" type="time" value="08:00">') + f('rq-out', 'Out time', '<input id="rq-out" type="time" value="17:00">') : kind === 'permission' || kind === 'overtime' ? f('rq-h', 'Hours', '<input id="rq-h" type="number" min="0.5" max="12" step="0.5" value="1" inputmode="decimal">') : '';
    const d = dialog(`<h2>${{ leave: 'Ask for leave', regularise: 'Fix a missed punch', permission: 'Ask for permission', overtime: 'Overtime' }[kind]}</h2>${dates}${extra}${f('rq-why', 'Reason', '<textarea id="rq-why" maxlength="200" placeholder="Write a short reason"></textarea>')}<div class="me-err" id="rq-err" role="alert"></div><div class="me-acts"><button class="me-btn" id="rq-no" type="button">Cancel</button><button class="me-btn pri" id="rq-ok" type="button">Send request</button></div>`);
    d.el.querySelector('#rq-no').onclick = d.close;
    d.el.querySelector('#rq-ok').onclick = async () => {
      const v = id => { const e = d.el.querySelector('#' + id); return e ? e.value : undefined; }, b = d.el.querySelector('#rq-ok'), er = d.el.querySelector('#rq-err'); er.textContent = ''; b.disabled = true;
      try { await api('POST', '/requests', { kind, date_from: v('rq-from'), date_to: v('rq-to') || v('rq-from'), hours: v('rq-h'), in_time: v('rq-in'), out_time: v('rq-out'), reason: v('rq-why') }); d.close(); toast('Request sent.'); loadTab(); }
      catch (e) { if (!e.signedOut) { er.textContent = e.message; b.disabled = false; } }
    };
  }
  /* Site muster: a linked supervisor marks who worked on which site */
  async function musterOpen(date) {
    let r; try { r = await api('GET', `/muster${date ? '?date=' + encodeURIComponent(date) : ''}`); } catch (e) { if (!e.signedOut) toast(e.message, true); return; }
    const back = (S.home && S.home.rules.muster_days_back) || 0, today = r.today || (S.home && S.home.today) || r.date, days = [];
    for (let i = 0; i <= back; i++) { const t = new Date(new Date(today + 'T00:00:00Z').getTime() - i * 86400000).toISOString().slice(0, 10); days.push(t); }
    const marks = {}; r.employees.forEach(e => { marks[e.id] = { status: e.status || '', ot: e.ot_hours || 0 }; }); let photo = null;
    const siteOpts = r.sites.map(s => `<option ${s === (r.default_site || '') ? 'selected' : ''}>${esc(s)}</option>`).join('');
    const rowHtml = e => e.locked ? `<div class="me-row" data-e="${e.id}"><div>${esc(e.name)}<small>${esc(e.emp_code)}${e.designation ? ' &middot; ' + esc(e.designation) : ''}</small></div><span class="me-st pending" style="white-space:normal">${esc(e.locked)}</span></div>`
      : `<div class="me-row" data-e="${e.id}" style="align-items:flex-start;flex-wrap:wrap"><div style="min-width:0;flex:1 1 140px">${esc(e.name)}<small>${esc(e.emp_code)}${e.designation ? ' &middot; ' + esc(e.designation) : ''}${e.muster_site ? ' &middot; ' + esc(e.muster_site) : ''}</small></div><div class="me-must"><button type="button" data-s="P" class="${e.status === 'P' ? 'on p' : ''}">P</button><button type="button" data-s="H" class="${e.status === 'H' ? 'on h' : ''}">H</button><button type="button" data-s="A" class="${e.status === 'A' ? 'on a' : ''}">A</button></div></div>`;
    const d = dialog(`<h2>Site muster</h2>
      <div class="me-field"><label for="mu-d">Day</label><select id="mu-d">${days.map(x => `<option value="${x}" ${x === r.date ? 'selected' : ''}>${dmy(x)}${x === today ? ' (today)' : ''}</option>`).join('')}</select></div>
      <div class="me-field"><label for="mu-s">Site worked at</label><select id="mu-s">${siteOpts}</select></div>
      <div class="me-acts" style="margin:0 0 6px"><button type="button" class="me-btn sm" id="mu-all">All present</button><button type="button" class="me-btn sm" id="mu-clr">Clear</button></div>
      <div id="mu-list">${r.employees.map(rowHtml).join('') || '<div class="me-empty">Nobody in your team to mark.</div>'}</div>
      <div class="me-err" id="mu-err" role="alert"></div>
      <div class="me-acts"><button type="button" class="me-btn" id="mu-ph">Add muster photo</button><button type="button" class="me-btn pri" id="mu-save">Save muster</button></div><p class="me-hint" id="mu-cnt"></p>`);
    const cnt = () => { const v = Object.values(marks); $('mu-cnt').textContent = `${v.filter(x => x.status === 'P').length} present, ${v.filter(x => x.status === 'H').length} half day, ${v.filter(x => x.status === 'A').length} absent.`; };
    const paint = id => { const row = d.el.querySelector(`[data-e="${id}"]`); if (!row) return; row.querySelectorAll('.me-must button').forEach(b => { b.className = marks[id].status === b.dataset.s ? 'on ' + b.dataset.s.toLowerCase() : ''; }); };
    cnt(); $('mu-d').onchange = () => { d.close(); musterOpen($('mu-d').value); };
    d.el.querySelectorAll('.me-must button').forEach(b => { b.onclick = () => { const id = b.closest('[data-e]').dataset.e; marks[id].status = marks[id].status === b.dataset.s ? '' : b.dataset.s; paint(id); cnt(); }; });
    $('mu-all').onclick = () => { r.employees.filter(e => !e.locked).forEach(e => { marks[e.id].status = 'P'; paint(e.id); }); cnt(); };
    $('mu-clr').onclick = () => { r.employees.filter(e => !e.locked).forEach(e => { marks[e.id].status = ''; paint(e.id); }); cnt(); };
    $('mu-ph').onclick = () => { const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*'; f.setAttribute('capture', 'environment'); f.style.display = 'none'; document.body.appendChild(f); f.onchange = async () => { const file = f.files && f.files[0]; f.remove(); if (!file) return; try { photo = await shrink(file); $('mu-ph').textContent = 'Photo added (change)'; } catch (e) { toast(e.message, true); } }; f.click(); };
    $('mu-save').onclick = async () => {
      const b = $('mu-save'), er = $('mu-err'); er.textContent = ''; if (!$('mu-s').value) { er.textContent = 'Choose the site.'; return; }
      const list = r.employees.filter(e => !e.locked).map(e => ({ employee_id: e.id, status: marks[e.id].status, ot_hours: marks[e.id].ot })); b.disabled = true; b.textContent = 'Saving...';
      try { const x = await api('POST', '/muster', { date: $('mu-d').value, site: $('mu-s').value, marks: list, photo: photo || undefined }); d.close(); toast(`Muster saved for ${x.saved} ${x.saved === 1 ? 'person' : 'people'}${x.skipped.length ? `. ${x.skipped.length} skipped (${x.skipped.map(s => s.name).join(', ')}).` : '.'}`); } catch (e) { if (!e.signedOut) { er.textContent = e.message; b.disabled = false; b.textContent = 'Save muster'; } }
    };
  }
  function slipsDialog() {
    const m = S.slips || [], d = dialog(`<h2>Pay slips</h2>${m.length ? m.map(x => `<div class="me-row"><span>${esc(x.label)}</span><button class="me-btn sm" data-m="${x.month}" type="button">Download</button></div>`).join('') : '<div class="me-empty">Your pay slips appear here after each month is finalised.</div>'}`);
    d.el.querySelectorAll('[data-m]').forEach(b => { b.onclick = async () => { b.disabled = true; try { const res = await api('GET', `/payslips/${b.dataset.m}.pdf`, null, true), blob = await res.blob(), a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `PaySlip-${b.dataset.m}.pdf`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); } catch (e) { if (!e.signedOut) toast(e.message, true); } b.disabled = false; }; });
  }
  async function teamToday() {
    try { const r = await api('GET', '/team/today'), none = r.rows.filter(x => x.state === 'none'), d = dialog(`<h2>Today &middot; ${r.counts.present} of ${r.counts.total}</h2>${r.rows.map(x => `<div class="me-row"><div>${esc(x.name)}<small>${esc(x.emp_code)}${x.site ? ' &middot; ' + esc(x.site) : ''}</small></div><div style="text-align:right;font-size:13px">${x.state === 'none' ? '<span class="me-st rejected">Not punched</span>' : `${hm(x.in)}${x.out ? ' - ' + hm(x.out) : ''}${x.late ? '<br><span class="me-st pending">Late</span>' : ''}`}</div></div>`).join('') || '<div class="me-empty">No employees.</div>'}`); void none; void d; } catch (e) { if (!e.signedOut) toast(e.message, true); }
  }
  async function teamReqs() {
    try {
      const r = await api('GET', '/team/requests'), d = dialog(`<h2>Waiting for approval</h2>${r.data.length ? r.data.map(x => `<div class="me-card" style="box-shadow:none;border:1px solid #E3E7EE"><b>${esc(x.name)}</b> <span style="color:#5B6678">${esc(x.emp_code)}</span><div style="margin:4px 0">${KIND[x.kind]} &middot; ${dmy(x.date_from)}${x.date_to !== x.date_from ? ' to ' + dmy(x.date_to) : ''}${x.hours ? ' &middot; ' + x.hours + ' h' : ''}${x.kind === 'regularise' ? ' &middot; ' + x.in_time + ' to ' + x.out_time : ''}</div><div style="color:#5B6678;font-size:13px;margin-bottom:8px">${esc(x.reason)}</div><div class="me-acts"><button class="me-btn no sm" data-n="${x.id}" type="button">Refuse</button><button class="me-btn ok sm" data-y="${x.id}" type="button">Approve</button></div></div>`).join('') : '<div class="me-empty">Nothing is waiting.</div>'}`);
      const act = async (id, approve, b) => { let note = ''; if (!approve) { note = window.prompt('Reason for refusing?') || ''; if (!note.trim()) return; } b.disabled = true; try { const x = await api('POST', `/team/requests/${id}/decide`, { approve, note }); toast(approve ? (x.effect || 'Approved.') : 'Refused.'); d.close(); loadTab(); } catch (e) { b.disabled = false; if (!e.signedOut) toast(e.message, true); } };
      d.el.querySelectorAll('[data-y]').forEach(b => { b.onclick = () => act(b.dataset.y, true, b); }); d.el.querySelectorAll('[data-n]').forEach(b => { b.onclick = () => act(b.dataset.n, false, b); });
    } catch (e) { if (!e.signedOut) toast(e.message, true); }
  }

  /* ── profile ── */
  function viewProfile() {
    const e = S.home.employee;
    shell('Profile', `<div class="me-prof"><div class="big">${esc(e.name.charAt(0).toUpperCase())}</div><h2>${esc(e.name)}</h2><p>${esc(e.emp_code)}</p></div>
      <div class="me-card">${[['Designation', e.designation || '-'], ['Site', e.site || '-'], ['Phone', e.phone || '-'], ['Joined', dmy(e.joined_on)]].map(([k, v]) => `<div class="me-kv"><span>${k}</span><b>${esc(v)}</b></div>`).join('')}</div>
      <button class="me-btn pri full" id="pw" type="button">Change password</button><button class="me-btn full" id="out" type="button" style="margin-top:10px">Sign out</button>
      <p class="me-hint">Your punches work only from the phone you first punched from. Lost or changed your phone? Ask the Admin.</p>`);
    $('pw').onclick = () => renderChangePw(false); $('out').onclick = () => { if (queue().length && !window.confirm('Some punches are still waiting to be sent. Sign out anyway?')) return; store.del(TK); S.home = null; renderLogin(); };
  }

  if (store.get(TK)) start(); else renderLogin();
})();
if ('serviceWorker' in navigator) { window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); }); }
