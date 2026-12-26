/* Attendance (Admin side) - Live today, Requests, Attendance rules, Site locations, Employee login controls.
   Works inside the Payroll workspace (uses its helpers from payroll.js). The employee app is /me.html. */
const AttAPI = {
  live(date) { return apiFetch(`/attendance/live?date=${encodeURIComponent(date)}`); },
  photo(id) { return apiFetch(`/attendance/punches/${encodeURIComponent(id)}/photo`); },
  rules() { return apiFetch('/attendance/rules'); },
  saveRules(b) { return apiFetch('/attendance/rules', { method: 'PUT', body: JSON.stringify(b) }); },
  sites() { return apiFetch('/attendance/sites'); },
  saveSite(id, b) { return apiFetch(`/attendance/sites/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify(b) }); },
  requests(status) { return apiFetch(`/attendance/requests?status=${encodeURIComponent(status)}`); },
  decide(id, approve, note) { return apiFetch(`/attendance/requests/${encodeURIComponent(id)}/decide`, { method: 'POST', body: JSON.stringify({ approve, note }) }); },
  logins() { return apiFetch('/attendance/logins'); },
  emp(id, what, b) { return apiFetch(`/attendance/employees/${encodeURIComponent(id)}/${what}`, { method: 'POST', body: JSON.stringify(b || {}) }); },
};
const ATT_KIND = { leave: 'Leave', regularise: 'Missed punch', permission: 'Permission', overtime: 'Overtime' };
const attTime = iso => { if (!iso) return '--:--'; const d = new Date(new Date(iso).getTime() + 19800000); let h = d.getUTCHours(); const m = String(d.getUTCMinutes()).padStart(2, '0'), ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${String(h).padStart(2, '0')}:${m} ${ap}`; };
const attHrs = h => (h === null || h === undefined) ? '–' : `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, '0')}m`;
const attToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
let ATT_TIMER = null;

/* ───── Live today ───── */
async function prLive() {
  const main = prQ('pr-main'); clearInterval(ATT_TIMER);
  const date = PR.liveDate || attToday();
  let d; try { d = await AttAPI.live(date); } catch (e) { main.innerHTML = prSetup(e) || `<div class="pr-empty pr-bad">${esc(prErr(e))}</div>`; return; }
  const sites = [...new Set(d.rows.map(r => r.site).filter(Boolean))].sort(), q = (PR.liveQ || '').toLowerCase();
  const rows = d.rows.filter(r => (!PR.liveSite || r.site === PR.liveSite) && (!q || (r.name + ' ' + r.emp_code).toLowerCase().includes(q)) && (!PR.liveSt || r.state === PR.liveSt || (PR.liveSt === 'late' && r.late)));
  const chip = r => r.state === 'none' ? '<span class="pr-chip off">Not punched</span>' : r.state === 'in' ? `<span class="pr-chip ok">Working</span>${r.late ? ' <span class="pr-chip warn">Late</span>' : ''}` : `<span class="pr-chip ok">Done</span>${r.late ? ' <span class="pr-chip warn">Late</span>' : ''}`;
  const tile = (k, l, n, hl) => `<button type="button" class="pr-stat ${hl ? 'hl' : ''}" data-lst="${k}" style="text-align:left;cursor:pointer;border:${PR.liveSt === k ? '2px solid #B45309' : '1px solid transparent'}"><small>${l}</small><b>${n}</b></button>`;
  main.innerHTML = prHead('Live attendance', 'Who has punched in from the app today. Punches fill the monthly grid by themselves.', `<input type="date" id="lv-date" value="${esc(date)}" max="${attToday()}"><button type="button" class="btn btn-outline btn-sm" id="lv-ref">Refresh</button>${d.counts.pending ? `<button type="button" class="btn btn-primary btn-sm" id="lv-req">Requests (${d.counts.pending})</button>` : ''}`) +
    `<div class="pr-stats">${tile('', 'Total', d.counts.total)}${tile('in', 'Working now', d.counts.in)}${tile('out', 'Finished', d.counts.out)}${tile('none', 'Not punched', d.counts.none, true)}${tile('late', 'Late', d.counts.late)}</div>
    <div class="pr-filters"><input type="search" id="lv-q" placeholder="Search name or ID" value="${esc(PR.liveQ || '')}"><select id="lv-site"><option value="">All sites</option>${sites.map(s => `<option ${s === PR.liveSite ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select><span class="pr-sum">Updates every minute</span></div>` +
    (rows.length ? `<div class="table-wrap"><table class="pr-table"><thead><tr><th>ID</th><th>Name</th><th>Site</th><th>In</th><th>Out</th><th class="r">Hours</th><th>Status</th><th>Selfie / Place</th></tr></thead><tbody>${rows.map(r => `<tr><td data-label="ID">${esc(r.emp_code)}</td><td data-label="Name"><b>${esc(r.name)}</b></td><td data-label="Site">${esc(r.site) || '–'}${r.in_distance !== null && r.in_distance !== undefined ? `<small style="display:block;color:#5B6678">${Math.round(r.in_distance)} m from site</small>` : ''}</td><td data-label="In">${attTime(r.in)}${r.offline ? ' <span class="pr-chip info" title="Sent later from an offline phone">offline</span>' : ''}</td><td data-label="Out">${attTime(r.out)}</td><td class="r" data-label="Hours">${attHrs(r.hours)}</td><td data-label="Status">${chip(r)}${r.marked ? ` <span class="pr-chip off">${esc(r.marked)}</span>` : ''}</td><td data-label="Selfie">${r.in_photo ? `<button type="button" class="btn btn-outline btn-sm" data-ph="${r.in_id}">In</button>` : ''}${r.out_photo ? ` <button type="button" class="btn btn-outline btn-sm" data-ph="${r.out_id}">Out</button>` : ''}${r.lat !== null && r.lat !== undefined ? ` <a class="btn btn-outline btn-sm" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${encodeURIComponent(r.lat + ',' + r.lng)}">Map</a>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="pr-empty">Nobody to show.</div>');
  prQ('lv-date').addEventListener('change', e => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) { PR.liveDate = e.target.value; prLive(); } });
  prQ('lv-ref').addEventListener('click', prLive);
  const rq = prQ('lv-req'); if (rq) rq.addEventListener('click', () => prGo('attreq'));
  const qi = prQ('lv-q'); qi.addEventListener('input', () => { PR.liveQ = qi.value; clearTimeout(qi._t); qi._t = setTimeout(prLive, 300); });
  prQ('lv-site').addEventListener('change', e => { PR.liveSite = e.target.value; prLive(); });
  main.querySelectorAll('[data-lst]').forEach(b => b.addEventListener('click', () => { PR.liveSt = PR.liveSt === b.dataset.lst ? '' : b.dataset.lst; prLive(); }));
  main.querySelectorAll('[data-ph]').forEach(b => b.addEventListener('click', async () => {
    b.disabled = true; try { const r = await AttAPI.photo(b.dataset.ph); prModal(`<h3>Selfie</h3><img src="${esc(r.url)}" alt="Punch selfie" style="max-width:100%;max-height:70vh;border-radius:10px;display:block;margin:0 auto"><div class="btn-group" style="margin-top:12px"><button type="button" class="btn btn-outline" id="ph-x">Close</button></div>`); prQ('ph-x').onclick = prModalClose; } catch (e) { showToast(prErr(e), true); } b.disabled = false;
  }));
  if (date === attToday()) ATT_TIMER = setInterval(() => { if (PR.view === 'live' && prQ('lv-date') && !document.hidden && prQ('pr-modal').hidden) prLive(); else if (PR.view !== 'live') clearInterval(ATT_TIMER); }, 60000);
}

/* ───── Requests ───── */
async function prAttReq() {
  const main = prQ('pr-main'); clearInterval(ATT_TIMER);
  const st = PR.reqSt || 'pending';
  let r; try { r = await AttAPI.requests(st); } catch (e) { main.innerHTML = prSetup(e) || `<div class="pr-empty pr-bad">${esc(prErr(e))}</div>`; return; }
  const can_ = prCan('attendance'), span = x => x.date_from === x.date_to ? fmtDate(x.date_from) : `${fmtDate(x.date_from)} to ${fmtDate(x.date_to)}`;
  const detail = x => x.kind === 'regularise' ? `In ${esc(x.in_time || '–')} · Out ${esc(x.out_time || '–')}` : (x.kind === 'overtime' || x.kind === 'permission') && x.hours ? `${x.hours} h` : '';
  main.innerHTML = prHead('Attendance requests', 'Leave, missed punches, permission and overtime asked for from the employee app.', `<div class="pr-seg">${['pending', 'approved', 'rejected'].map(k => `<button type="button" data-rs="${k}" class="${st === k ? 'on' : ''}">${{ pending: 'Waiting', approved: 'Approved', rejected: 'Refused' }[k]}</button>`).join('')}</div>`) +
    (can_ ? '' : prNote('You can view requests but not decide them.')) +
    (r.data.length ? `<div class="pr-dlist">${r.data.map(x => `<div class="pr-drow"><div><b>${esc(x.name || '')}</b> <small style="display:inline">${esc(x.emp_code || '')}${x.site ? ' · ' + esc(x.site) : ''}</small><small>${ATT_KIND[x.kind] || esc(x.kind)} · ${span(x)}${detail(x) ? ' · ' + detail(x) : ''}</small><small>${esc(x.reason || '')}</small>${x.decision_note ? `<small>Note: ${esc(x.decision_note)}${x.decided_by ? ' (' + esc(x.decided_by) + ')' : ''}</small>` : ''}</div>${st === 'pending' && can_ ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-primary btn-sm" data-ok="${x.id}">Approve</button><button type="button" class="btn btn-outline btn-sm" data-no="${x.id}">Refuse</button></div>` : ''}</div>`).join('')}</div>` : `<div class="pr-empty">${st === 'pending' ? 'No requests waiting.' : 'Nothing here.'}</div>`);
  main.querySelectorAll('[data-rs]').forEach(b => b.addEventListener('click', () => { PR.reqSt = b.dataset.rs; prAttReq(); }));
  main.querySelectorAll('[data-ok]').forEach(b => b.addEventListener('click', async () => { b.disabled = true; try { const x = await AttAPI.decide(b.dataset.ok, true, ''); showToast(x.effect || 'Approved'); prAttReq(); } catch (e) { b.disabled = false; showToast(prErr(e), true); } }));
  main.querySelectorAll('[data-no]').forEach(b => b.addEventListener('click', async () => {
    const note = await askReason({ title: 'Refuse request', intro: 'Say why. The employee will see this.', confirmLabel: 'Refuse', danger: true }); if (!note) return;
    try { await AttAPI.decide(b.dataset.no, false, note); showToast('Refused'); prAttReq(); } catch (e) { showToast(prErr(e), true); }
  }));
}

/* ───── Attendance Settings page: rules + site locations ───── */
async function prAttSet() {
  clearInterval(ATT_TIMER);
  prQ('pr-main').innerHTML = prHead('Attendance settings', prCan('config') ? 'Rules for the employee attendance app. Only the Admin can change them.' : 'You can view these settings but not change them.') + '<div id="cf-att"><div class="pr-empty">Loading…</div></div>';
  await prAttCfg();
}

/* ───── Attendance rules + Site locations (drawn into #cf-att) ───── */
async function prAttCfg() {
  const host = prQ('cf-att'); if (!host) return;
  let ru, si; try { [ru, si] = await Promise.all([AttAPI.rules(), AttAPI.sites()]); } catch (e) { host.innerHTML = prSetup(e) || `<div class="card pr-card"><div class="pr-ct">Attendance app</div><div class="pr-empty pr-bad">${esc(prErr(e))}</div></div>`; return; }
  const r = ru.rules, ck = (id, on, l) => `<label class="pr-chk"><input type="checkbox" id="${id}" ${on ? 'checked' : ''}> ${l}</label>`;
  const row = s => `<div class="pr-adj" data-site="${s.id}" style="grid-template-columns:1.4fr 1fr 1fr .8fr auto;gap:8px;align-items:center"><b>${esc(s.name)}</b><input data-f="lat" type="number" step="any" placeholder="Latitude" value="${s.lat === null ? '' : s.lat}"><input data-f="lng" type="number" step="any" placeholder="Longitude" value="${s.lng === null ? '' : s.lng}"><input data-f="radius_m" type="number" step="1" placeholder="Metres" value="${s.radius_m === null ? '' : s.radius_m}"><span style="white-space:nowrap"><button type="button" class="btn btn-outline btn-sm" data-here="${s.id}">Use my location</button> <button type="button" class="btn btn-primary btn-sm" data-ssave="${s.id}">Save</button></span></div>`;
  host.innerHTML = `<div class="card pr-card"><div class="pr-ct">Attendance rules (employee app)</div><p class="pr-muted">Only the Admin can change these. They decide Present, Half day and Late from the punch times.</p>
    <div class="form-grid">
      <div class="form-group"><label for="ar-full">Full day (hours)</label><input id="ar-full" type="number" step="0.25" min="1" max="24" value="${r.full_day_hours}"><small class="pll-help">Worked this many hours or more = Present.</small></div>
      <div class="form-group"><label for="ar-half">Half day (hours)</label><input id="ar-half" type="number" step="0.25" min="0.5" max="24" value="${r.half_day_hours}"><small class="pll-help">Between this and a full day = Half day. Less = Absent.</small></div>
      <div class="form-group"><label for="ar-late">Late after</label><input id="ar-late" type="time" value="${esc(r.late_after)}"><small class="pll-help">First punch in after this time is marked Late.</small></div>
      <div class="form-group"><label for="ar-rad">Allowed distance from site (metres)</label><input id="ar-rad" type="number" step="10" min="20" max="5000" value="${r.radius_m}"><small class="pll-help">Used when a site has no distance of its own.</small></div>
      <div class="form-group"><label for="ar-rem">Missed punch-out reminder</label><input id="ar-rem" type="time" value="${esc(r.reminder_time)}"><small class="pll-help">Employees still punched in after this time show as Working on the live board.</small></div>
    </div>
    <div class="pr-days">${ck('ar-geo', r.geofence_on, 'Check the employee is at the site')}${ck('ar-selfie', r.selfie_required, 'Selfie with every punch')}${ck('ar-dev', r.device_lock, 'One phone per employee')}</div>
    <div class="form-error" id="ar-err" role="alert"></div><div class="btn-group"><button type="button" class="btn btn-primary btn-sm" id="ar-save">Save attendance rules</button></div></div>
    <div class="card pr-card"><div class="pr-ct">Site locations</div><p class="pr-muted">Stand at the site gate and press <b>Use my location</b> (or paste latitude and longitude), then Save. Until a site has a location, the site check is skipped for it.</p>
    <div id="sl-list">${si.sites.length ? si.sites.map(row).join('') : '<div class="pr-muted">No sites yet. Add sites in Inventory first.</div>'}</div><div class="form-error" id="sl-err" role="alert"></div></div>`;
  prQ('ar-save').onclick = async () => {
    const b = prQ('ar-save'), er = prQ('ar-err'); er.textContent = ''; b.disabled = true;
    try { await AttAPI.saveRules({ full_day_hours: prQ('ar-full').value, half_day_hours: prQ('ar-half').value, late_after: prQ('ar-late').value, radius_m: prQ('ar-rad').value, reminder_time: prQ('ar-rem').value, geofence_on: prQ('ar-geo').checked, selfie_required: prQ('ar-selfie').checked, device_lock: prQ('ar-dev').checked }); showToast('Attendance rules saved'); } catch (e) { er.textContent = prErr(e); }
    b.disabled = false;
  };
  const sl = prQ('sl-list');
  sl.addEventListener('click', async e => {
    const here = e.target.closest('[data-here]'), sv = e.target.closest('[data-ssave]'), er = prQ('sl-err');
    if (here) {
      er.textContent = ''; if (!navigator.geolocation) { er.textContent = 'This device cannot give its location.'; return; }
      here.disabled = true; here.textContent = 'Locating...';
      navigator.geolocation.getCurrentPosition(p => { const el = here.closest('[data-site]'); el.querySelector('[data-f=lat]').value = p.coords.latitude.toFixed(6); el.querySelector('[data-f=lng]').value = p.coords.longitude.toFixed(6); if (!el.querySelector('[data-f=radius_m]').value) el.querySelector('[data-f=radius_m]').value = r.radius_m; here.disabled = false; here.textContent = 'Use my location'; }, () => { er.textContent = 'Could not get the location. Allow location for this website, or type the numbers.'; here.disabled = false; here.textContent = 'Use my location'; }, { enableHighAccuracy: true, timeout: 20000 });
    }
    if (sv) {
      er.textContent = ''; const el = sv.closest('[data-site]'), g = f => el.querySelector(`[data-f=${f}]`).value.trim();
      sv.disabled = true; try { await AttAPI.saveSite(sv.dataset.ssave, { lat: g('lat') === '' ? null : Number(g('lat')), lng: g('lng') === '' ? null : Number(g('lng')), radius_m: g('radius_m') === '' ? null : Number(g('radius_m')) }); showToast('Site location saved'); } catch (x) { er.textContent = prErr(x); } sv.disabled = false;
    }
  });
}

/* ───── Employee list: app login controls ───── */
async function prLoginDialog(emp) {
  let L; try { L = await AttAPI.logins(); } catch (e) { showToast(prErr(e), true); return; }
  const me = L.data.find(x => x.id === emp.id); if (!me) { showToast('Employee not found.', true); return; }
  const draw = () => {
    const linked = L.users.find(u => u.id === me.user_id);
    prModal(`<h3>App login · ${esc(emp.name)} <small style="font-weight:500;color:#5B6678">${esc(emp.emp_code)}</small></h3>
      <div class="pr-adj" style="display:block;line-height:1.9">
        <div>Phone number: ${me.has_phone ? '<span class="pr-chip ok">Saved</span>' : '<span class="pr-chip warn">Missing - add it in Edit, it is the first password</span>'}</div>
        <div>Password: ${me.password_set ? '<span class="pr-chip ok">Set by employee</span>' : '<span class="pr-chip off">Not changed yet (phone number works)</span>'}${me.locked ? ' <span class="pr-chip warn">Locked for 15 minutes</span>' : ''}</div>
        <div>Registered phone: ${me.phone_bound ? '<span class="pr-chip ok">Bound to one phone</span>' : '<span class="pr-chip off">Not bound yet</span>'}</div>
        <div>Last sign in: ${me.last_login_at ? esc(fmtDateTime(me.last_login_at)) : 'Never'}</div></div>
      <div class="btn-group" style="margin:10px 0"><button type="button" class="btn btn-outline btn-sm" id="lg-pw">Reset password to phone number</button><button type="button" class="btn btn-outline btn-sm" id="lg-dev" ${me.phone_bound ? '' : 'disabled'}>Release registered phone</button></div>
      <div class="form-group"><label for="lg-user">Supervisor / Admin login of this person</label><select id="lg-user"><option value="">Not linked</option>${L.users.map(u => `<option value="${u.id}" ${u.id === me.user_id ? 'selected' : ''}>${esc(u.name)} (${esc(u.role)})</option>`).join('')}</select><small class="pll-help">Linking lets a supervisor see and approve their team in the employee app. ${linked ? '' : 'Their normal PIN login is not changed.'}</small></div>
      <div class="form-error" id="lg-err" role="alert"></div>
      <div class="btn-group"><button type="button" class="btn btn-primary" id="lg-save">Save link</button><button type="button" class="btn btn-outline" id="lg-x">Close</button></div>`);
    prQ('lg-x').onclick = prModalClose;
    const run = async (fn, ok) => { prQ('lg-err').textContent = ''; try { await fn(); showToast(ok); L = await AttAPI.logins(); Object.assign(me, L.data.find(x => x.id === emp.id)); draw(); } catch (e) { prQ('lg-err').textContent = prErr(e); } };
    prQ('lg-pw').onclick = async () => { if (!(await askConfirm({ title: 'Reset password?', message: `${emp.name} will sign in with the phone number again and must choose a new password. Any phone already signed in is signed out.`, yesLabel: 'Reset', noLabel: 'Cancel' }))) return; run(() => AttAPI.emp(emp.id, 'reset-password'), 'Password reset'); };
    prQ('lg-dev').onclick = () => run(() => AttAPI.emp(emp.id, 'reset-device'), 'Phone released. The next phone they punch from becomes theirs.');
    prQ('lg-save').onclick = () => run(() => AttAPI.emp(emp.id, 'link', { user_id: prQ('lg-user').value || null }), 'Saved');
  };
  draw();
}
