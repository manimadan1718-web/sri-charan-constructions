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
  day(empId, date) { return apiFetch(`/attendance/day?employee_id=${encodeURIComponent(empId)}&date=${encodeURIComponent(date)}`); },
  revoke(id, note) { return apiFetch(`/attendance/requests/${encodeURIComponent(id)}/revoke`, { method: 'POST', body: JSON.stringify({ note }) }); },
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
    (rows.length ? `<div class="table-wrap"><table class="pr-table"><thead><tr><th>ID</th><th>Name</th><th>Site</th><th>In</th><th>Out</th><th class="r">Hours</th><th>Status</th><th>Selfie / Location</th></tr></thead><tbody>${rows.map(r => `<tr><td data-label="ID">${esc(r.emp_code)}</td><td data-label="Name"><b>${esc(r.name)}</b></td><td data-label="Site">${esc(r.site) || '–'}${r.in_distance !== null && r.in_distance !== undefined ? `<small style="display:block;color:#5B6678">${Math.round(r.in_distance)} m from site</small>` : ''}</td><td data-label="In">${attTime(r.in)}${r.offline ? ' <span class="pr-chip info" title="Sent later from an offline phone">offline</span>' : ''}</td><td data-label="Out">${attTime(r.out)}</td><td class="r" data-label="Hours">${attHrs(r.hours)}</td><td data-label="Status">${chip(r)}${r.marked ? ` <span class="pr-chip off">${esc(r.marked)}</span>` : ''}</td><td data-label="Selfie">${r.in_photo ? `<button type="button" class="btn btn-outline btn-sm" data-ph="${r.in_id}">Selfie in</button>` : ''}${r.out_photo ? ` <button type="button" class="btn btn-outline btn-sm" data-ph="${r.out_id}">Selfie out</button>` : ''}${r.state !== 'none' ? ` <button type="button" class="btn btn-primary btn-sm" data-loc="${r.id}">Show location</button>` : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="pr-empty">Nobody to show.</div>');
  prQ('lv-date').addEventListener('change', e => { if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) { PR.liveDate = e.target.value; prLive(); } });
  prQ('lv-ref').addEventListener('click', prLive);
  const rq = prQ('lv-req'); if (rq) rq.addEventListener('click', () => prGo('attreq'));
  const qi = prQ('lv-q'); qi.addEventListener('input', () => { PR.liveQ = qi.value; clearTimeout(qi._t); qi._t = setTimeout(prLive, 300); });
  prQ('lv-site').addEventListener('change', e => { PR.liveSite = e.target.value; prLive(); });
  main.querySelectorAll('[data-lst]').forEach(b => b.addEventListener('click', () => { PR.liveSt = PR.liveSt === b.dataset.lst ? '' : b.dataset.lst; prLive(); }));
  main.querySelectorAll('[data-loc]').forEach(b => b.addEventListener('click', () => prLocDialog(b.dataset.loc, date)));
  main.querySelectorAll('[data-ph]').forEach(b => b.addEventListener('click', async () => {
    b.disabled = true; try { const r = await AttAPI.photo(b.dataset.ph); prModal(`<h3>Selfie</h3><img src="${esc(r.url)}" alt="Punch selfie" style="max-width:100%;max-height:70vh;border-radius:10px;display:block;margin:0 auto"><div class="btn-group" style="margin-top:12px"><button type="button" class="btn btn-outline" id="ph-x">Close</button></div>`); prQ('ph-x').onclick = prModalClose; } catch (e) { showToast(prErr(e), true); } b.disabled = false;
  }));
  if (date === attToday()) ATT_TIMER = setInterval(() => { if (PR.view === 'live' && prQ('lv-date') && !document.hidden && prQ('pr-modal').hidden) prLive(); else if (PR.view !== 'live') clearInterval(ATT_TIMER); }, 60000);
}

/* ───── Where an employee punched: map + details ───── */
function attStyles() {
  if (document.getElementById('att-css')) return;
  const st = document.createElement('style'); st.id = 'att-css';
  st.textContent = `.att-loc{display:grid;grid-template-columns:260px 1fr;gap:16px}@media(max-width:760px){.att-loc{grid-template-columns:1fr}}
.att-pl{display:flex;flex-direction:column;gap:8px}.att-pi{text-align:left;border:1px solid #DDE3EC;background:#fff;border-radius:10px;padding:10px 12px;cursor:pointer;font:inherit}.att-pi.on{border-color:#B45309;background:#FFF4E5}.att-pi b{display:block}.att-pi small{display:block;color:#5B6678;margin-top:2px}
.att-map{width:100%;height:360px;border:0;border-radius:12px;background:#EEF1F6}.att-kv{display:flex;flex-wrap:wrap;gap:6px 18px;margin:10px 0;font-size:13px;color:#344054}.att-kv b{color:#101828}
.att-sec{margin-bottom:16px}.att-sh{display:flex;gap:12px;align-items:flex-start;margin-bottom:4px}.att-sh i{flex:none;width:34px;height:34px;border-radius:10px;background:#FFF1E0;color:#B45309;display:grid;place-items:center;font-style:normal;font-size:17px}.att-sh h3{margin:0;font-size:16px}.att-sh p{margin:2px 0 0;color:#5B6678;font-size:13px}
.att-rows{margin-top:6px}.att-row{display:grid;grid-template-columns:1fr minmax(150px,230px);gap:16px;align-items:center;padding:13px 0;border-top:1px solid #EDF0F5}.att-row:first-child{border-top:0}.att-row label,.att-row .att-l{font-weight:600;font-size:14px;color:#101828;display:block}.att-row small{display:block;color:#5B6678;font-size:12.5px;margin-top:2px;font-weight:400}
.att-row input[type=number],.att-row input[type=time],.att-row select{width:100%;min-height:40px;padding:8px 10px;border:1px solid #CBD2DC;border-radius:8px;font:inherit;background:#fff}.att-row .att-u{display:flex;align-items:center;gap:8px}.att-row .att-u span{color:#5B6678;font-size:13px;white-space:nowrap}
.att-sw{position:relative;justify-self:end;width:46px;height:26px}.att-sw input{opacity:0;position:absolute;inset:0;width:100%;height:100%;margin:0;cursor:pointer;z-index:2}.att-sw span{position:absolute;inset:0;background:#CBD2DC;border-radius:99px;transition:.15s}.att-sw span:after{content:'';position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 2px rgba(0,0,0,.25);transition:.15s}.att-sw input:checked+span{background:#17744A}.att-sw input:checked+span:after{left:23px}.att-sw input:focus-visible+span{outline:2px solid #B45309;outline-offset:2px}
.att-sum{background:#FFF8EC;border:1px solid #F3D9A8;border-radius:12px;padding:12px 14px;margin-bottom:16px;font-size:14px;line-height:1.6}.att-sum b{color:#8A4B00}
.att-bar{position:sticky;bottom:0;z-index:5;display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;background:#fff;border:1px solid #DDE3EC;border-radius:12px;padding:12px 16px;margin-top:6px;box-shadow:0 -4px 14px rgba(16,24,40,.08)}.att-bar .d{color:#8A4B00;font-weight:600;font-size:13px}
.att-st{width:100%;border-collapse:collapse}.att-st th{text-align:left;font-size:12px;color:#5B6678;text-transform:uppercase;letter-spacing:.04em;padding:8px 6px;border-bottom:1px solid #DDE3EC}.att-st td{padding:10px 6px;border-bottom:1px solid #EDF0F5;vertical-align:middle}.att-st input{width:100%;min-width:90px;min-height:38px;padding:6px 8px;border:1px solid #CBD2DC;border-radius:8px;font:inherit}
@media(max-width:760px){.att-row{grid-template-columns:1fr}.att-sw{justify-self:start}.att-st thead{display:none}.att-st,.att-st tbody,.att-st tr,.att-st td{display:block}.att-st tr{border:1px solid #DDE3EC;border-radius:10px;padding:10px;margin-bottom:10px}.att-st td{border:0;padding:4px 0}}`;
  document.head.appendChild(st);
}
async function prLocDialog(empId, date) {
  attStyles(); let d; try { d = await AttAPI.day(empId, date); } catch (e) { showToast(prErr(e), true); return; }
  const ps = d.punches, first = Math.max(0, ps.findIndex(p => p.lat !== null)), gm = p => `https://www.google.com/maps?q=${encodeURIComponent(p.lat + ',' + p.lng)}`;
  const detail = p => !p ? '' : p.lat === null ? `<div class="pr-muted">No location was recorded for this punch${p.note ? ' (' + esc(p.note) + ')' : ''}.</div>` : `<iframe class="att-map" title="Punch location on Google Maps" loading="lazy" src="https://maps.google.com/maps?q=${encodeURIComponent(p.lat + ',' + p.lng)}&z=18&hl=en&output=embed"></iframe>
    <div class="att-kv"><span>Time <b>${attTime(p.at)}</b></span><span>Site <b>${esc(p.site) || '–'}</b></span><span>Distance from site <b>${p.distance_m === null ? '–' : Math.round(p.distance_m) + ' m'}</b></span><span>GPS accuracy <b>${p.accuracy_m ? '+/- ' + Math.round(p.accuracy_m) + ' m' : '–'}</b></span><span>Coordinates <b>${Number(p.lat).toFixed(6)}, ${Number(p.lng).toFixed(6)}</b></span>${p.offline ? '<span><b>Sent later (no network)</b></span>' : ''}${p.note ? `<span><b>${esc(p.note)}</b></span>` : ''}</div>
    <div class="btn-group"><a class="btn btn-primary btn-sm" target="_blank" rel="noopener" href="${gm(p)}">Open in Google Maps</a>${p.photo ? `<button type="button" class="btn btn-outline btn-sm" data-pp="${p.id}">View selfie</button>` : ''}</div>`;
  prModal(`<h3>${esc(d.employee.name)} <small style="font-weight:500;color:#5B6678">${esc(d.employee.emp_code)} &middot; ${fmtDate(date)}</small></h3>
    ${ps.length ? `<div class="att-loc"><div class="att-pl">${ps.map((p, i) => `<button type="button" class="att-pi ${i === first ? 'on' : ''}" data-pi="${i}"><b>${p.kind === 'in' ? 'Punch in' : 'Punch out'} &middot; ${attTime(p.at)}</b><small>${p.lat === null ? 'No location' : (p.site ? esc(p.site) + ' &middot; ' : '') + (p.distance_m === null ? '' : Math.round(p.distance_m) + ' m from site')}</small></button>`).join('')}<div class="pr-muted" style="margin-top:6px">Hours worked: <b>${attHrs(d.hours)}</b>${d.late ? ' &middot; Late' : ''}</div></div><div id="att-det">${detail(ps[first])}</div></div>` : '<div class="pr-empty">No punches on this day.</div>'}
    <div class="btn-group" style="margin-top:12px"><button type="button" class="btn btn-outline" id="att-x">Close</button></div>`, true);
  const m = prQ('pr-modal'), wire = () => m.querySelectorAll('[data-pp]').forEach(b => { b.onclick = async () => { b.disabled = true; try { const r = await AttAPI.photo(b.dataset.pp); window.open(r.url, '_blank', 'noopener'); } catch (e) { showToast(prErr(e), true); } b.disabled = false; }; });
  m.querySelectorAll('[data-pi]').forEach(b => { b.onclick = () => { m.querySelectorAll('[data-pi]').forEach(x => x.classList.toggle('on', x === b)); prQ('att-det').innerHTML = detail(ps[+b.dataset.pi]); wire(); }; });
  wire(); prQ('att-x').onclick = prModalClose;
}

/* ───── Requests ───── */
async function prAttReq() {
  const main = prQ('pr-main'); clearInterval(ATT_TIMER);
  const st = PR.reqSt || 'pending';
  let r; try { r = await AttAPI.requests(st); } catch (e) { main.innerHTML = prSetup(e) || `<div class="pr-empty pr-bad">${esc(prErr(e))}</div>`; return; }
  const can_ = prCan('attendance'), span = x => x.date_from === x.date_to ? fmtDate(x.date_from) : `${fmtDate(x.date_from)} to ${fmtDate(x.date_to)}`;
  const detail = x => x.kind === 'regularise' ? `In ${esc(x.in_time || '–')} · Out ${esc(x.out_time || '–')}` : (x.kind === 'overtime' || x.kind === 'permission') && x.hours ? `${x.hours} h` : '';
  main.innerHTML = prHead('Attendance requests', 'Leave, missed punches, permission and overtime asked for from the employee app.', `<div class="pr-seg">${['pending', 'approved', 'rejected', 'cancelled'].map(k => `<button type="button" data-rs="${k}" class="${st === k ? 'on' : ''}">${{ pending: 'Waiting', approved: 'Approved', rejected: 'Refused', cancelled: 'Cancelled' }[k]}</button>`).join('')}</div>`) +
    (can_ ? '' : prNote('You can view requests but not decide them.')) +
    (r.data.length ? `<div class="pr-dlist">${r.data.map(x => `<div class="pr-drow"><div><b>${esc(x.name || '')}</b> <small style="display:inline">${esc(x.emp_code || '')}${x.site ? ' · ' + esc(x.site) : ''}</small><small>${ATT_KIND[x.kind] || esc(x.kind)} · ${span(x)}${detail(x) ? ' · ' + detail(x) : ''}</small><small>${esc(x.reason || '')}</small>${x.decision_note ? `<small>Note: ${esc(x.decision_note)}${x.decided_by ? ' (' + esc(x.decided_by) + ')' : ''}</small>` : ''}</div>${st === 'pending' && can_ ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-primary btn-sm" data-ok="${x.id}">Approve</button><button type="button" class="btn btn-outline btn-sm" data-no="${x.id}">Refuse</button></div>` : st === 'approved' && can_ ? `<div><button type="button" class="btn btn-outline btn-sm" data-rv="${x.id}">Cancel approval</button></div>` : ''}</div>`).join('')}</div>` : `<div class="pr-empty">${st === 'pending' ? 'No requests waiting.' : 'Nothing here.'}</div>`);
  main.querySelectorAll('[data-rs]').forEach(b => b.addEventListener('click', () => { PR.reqSt = b.dataset.rs; prAttReq(); }));
  main.querySelectorAll('[data-ok]').forEach(b => b.addEventListener('click', async () => { b.disabled = true; try { const x = await AttAPI.decide(b.dataset.ok, true, ''); showToast(x.effect || 'Approved'); prAttReq(); } catch (e) { b.disabled = false; showToast(prErr(e), true); } }));
  main.querySelectorAll('[data-rv]').forEach(b => b.addEventListener('click', async () => {
    const note = await askReason({ title: 'Cancel this approval', intro: 'The marks this request made are taken back and the employee can apply again for the same day. Say why.', confirmLabel: 'Cancel approval', danger: true }); if (!note) return;
    try { const x = await AttAPI.revoke(b.dataset.rv, note); showToast(x.effect || 'Cancelled'); prAttReq(); } catch (e) { showToast(prErr(e), true); }
  }));
  main.querySelectorAll('[data-no]').forEach(b => b.addEventListener('click', async () => {
    const note = await askReason({ title: 'Refuse request', intro: 'Say why. The employee will see this.', confirmLabel: 'Refuse', danger: true }); if (!note) return;
    try { await AttAPI.decide(b.dataset.no, false, note); showToast('Refused'); prAttReq(); } catch (e) { showToast(prErr(e), true); }
  }));
}

/* ───── Attendance Settings page ───── */
const ATT_DEF = { full_day_hours: 8, half_day_hours: 4, late_after: '08:15', grace_minutes: 0, min_minutes_before_out: 2, auto_overtime: false, overtime_after_hours: 9, geofence_on: true, radius_m: 150, outside_action: 'block', max_accuracy_m: 200, selfie_required: true, device_lock: true, offline_allowed: true, offline_max_hours: 36, reminder_time: '19:00', allow_leave: true, allow_regularise: true, allow_permission: true, allow_overtime: true, allow_muster: true, muster_days_back: 2, leave_days_back: 30, leave_max_days: 31, regularise_days_back: 14, permission_max_hours: 8, overtime_max_hours: 12, max_login_fails: 5, lock_minutes: 15, session_days: 7, min_password_length: 6 };
async function prAttSet() {
  clearInterval(ATT_TIMER); attStyles();
  prQ('pr-main').innerHTML = prHead('Attendance settings', prCan('config') ? 'Every rule of the employee attendance app. Only the Admin can change these.' : 'You can view these settings but not change them.') + '<div id="cf-att"><div class="pr-empty">Loading…</div></div>';
  await prAttCfg();
}
async function prAttCfg() {
  const host = prQ('cf-att'); if (!host) return;
  let ru, si; try { [ru, si] = await Promise.all([AttAPI.rules(), AttAPI.sites()]); } catch (e) { host.innerHTML = prSetup(e) || `<div class="pr-empty pr-bad">${esc(prErr(e))}</div>`; return; }
  const r = { ...ATT_DEF, ...ru.rules }, ed = prCan('config'), dis = ed ? '' : 'disabled';
  const num = (k, l, help, unit, o = {}) => `<div class="att-row"><div><label for="as-${k}">${l}</label><small>${help}</small></div><div class="att-u"><input id="as-${k}" data-k="${k}" type="number" step="${o.step || 1}" min="${o.min === undefined ? 0 : o.min}" ${o.max ? `max="${o.max}"` : ''} value="${r[k]}" ${dis}>${unit ? `<span>${unit}</span>` : ''}</div></div>`;
  const tim = (k, l, help) => `<div class="att-row"><div><label for="as-${k}">${l}</label><small>${help}</small></div><div><input id="as-${k}" data-k="${k}" type="time" value="${esc(r[k])}" ${dis}></div></div>`;
  const sw = (k, l, help) => `<div class="att-row"><div><span class="att-l">${l}</span><small>${help}</small></div><label class="att-sw"><input type="checkbox" data-k="${k}" ${r[k] ? 'checked' : ''} ${dis} aria-label="${esc(l)}"><span></span></label></div>`;
  const sec = (ic, t, p, body) => `<div class="card pr-card att-sec"><div class="att-sh"><i>${ic}</i><div><h3>${t}</h3><p>${p}</p></div></div><div class="att-rows">${body}</div></div>`;
  const row = s => `<tr data-site="${s.id}"><td><b>${esc(s.name)}</b></td><td><span class="pr-chip ${s.lat === null ? 'warn' : 'ok'}">${s.lat === null ? 'Not set' : 'Set'}</span></td><td><input data-f="lat" type="number" step="any" placeholder="Latitude" value="${s.lat === null ? '' : s.lat}" ${dis}></td><td><input data-f="lng" type="number" step="any" placeholder="Longitude" value="${s.lng === null ? '' : s.lng}" ${dis}></td><td><input data-f="radius_m" type="number" step="10" min="20" placeholder="${r.radius_m} (default)" value="${s.radius_m === null ? '' : s.radius_m}" ${dis}></td><td style="white-space:nowrap">${ed ? `<button type="button" class="btn btn-outline btn-sm" data-here="${s.id}">Use my location</button> <button type="button" class="btn btn-primary btn-sm" data-ssave="${s.id}">Save</button> <button type="button" class="btn btn-outline btn-sm" data-sclear="${s.id}">Clear</button>` : ''}${s.lat !== null ? ` <a class="btn btn-outline btn-sm" target="_blank" rel="noopener" href="https://www.google.com/maps?q=${encodeURIComponent(s.lat + ',' + s.lng)}">Map</a>` : ''}</td></tr>`;
  host.innerHTML = `<div class="att-sum" id="as-sum"></div>` +
    sec('&#9201;', 'Working hours and day status', 'How a day becomes Present, Half day, Absent or Late from the punch times.',
      num('full_day_hours', 'Full day', 'Worked this many hours or more = Present.', 'hours', { step: 0.25, min: 1, max: 24 }) +
      num('half_day_hours', 'Half day', 'Worked at least this much but less than a full day = Half day. Less than this = Absent.', 'hours', { step: 0.25, min: 0.5, max: 24 }) +
      tim('late_after', 'Late after', 'Office start time. A first punch in after this time (plus grace) is marked Late.') +
      num('grace_minutes', 'Grace time', 'Extra minutes allowed after the start time before a person is Late.', 'minutes', { max: 120 }) +
      num('min_minutes_before_out', 'Minimum time before punch out', 'Stops an accidental double tap from punching out straight after punching in.', 'minutes', { max: 240 }) +
      sw('auto_overtime', 'Add overtime automatically', 'Hours worked beyond the overtime start below are added as overtime for payroll (to the nearest half hour, rounded down).') +
      num('overtime_after_hours', 'Overtime starts after', 'Used only when automatic overtime is on. Must not be less than the full day.', 'hours', { step: 0.25, min: 1, max: 24 })) +
    sec('&#128205;', 'Punching and location', 'Where and how employees may punch.',
      sw('geofence_on', 'Check that the employee is at the site', 'The punch is refused (or flagged) when the phone is outside the site distance. Needs the site location below.') +
      num('radius_m', 'Allowed distance from site', 'Used for every site that has no distance of its own.', 'metres', { step: 10, min: 20, max: 5000 }) +
      `<div class="att-row"><div><label for="as-outside_action">When a punch is outside the site</label><small>Refuse it, or accept it and mark it "Outside site" so you can see it on the live board.</small></div><div><select id="as-outside_action" data-k="outside_action" ${dis}><option value="block" ${r.outside_action === 'block' ? 'selected' : ''}>Refuse the punch</option><option value="flag" ${r.outside_action === 'flag' ? 'selected' : ''}>Accept and mark it</option></select></div></div>` +
      num('max_accuracy_m', 'Location accuracy needed', 'A punch is refused when the phone\'s GPS is less accurate than this. 0 switches the check off.', 'metres', { step: 10, max: 2000 }) +
      sw('selfie_required', 'Selfie with every punch', 'The phone camera opens at every punch in and punch out.') +
      sw('device_lock', 'One phone per employee', 'The first phone used is registered. Release it from the employee list (App login) when someone changes phone.') +
      sw('offline_allowed', 'Allow punching with no network', 'The punch is kept on the phone and sent when the network returns, with the time it was made.') +
      num('offline_max_hours', 'Saved punch valid for', 'A punch kept on a phone for longer than this is not accepted.', 'hours', { max: 72, min: 1 }) +
      tim('reminder_time', 'Missed punch-out time', 'Employees still punched in after this time show as Working on the Live Attendance board.')) +
    sec('&#128221;', 'Employee requests', 'What employees can ask for from the app, and the limits.',
      sw('allow_leave', 'Leave requests', 'Employees can ask for paid leave.') + sw('allow_regularise', 'Missed punch requests', 'Employees can ask to correct a day with a missed or wrong punch.') +
      sw('allow_permission', 'Permission requests', 'A few hours off during a working day.') + sw('allow_overtime', 'Overtime requests', 'Extra hours worked on a day.') +
      sw('allow_muster', 'Supervisor site muster', 'A supervisor or admin linked to an employee record can mark the team present, half day or absent for a site, from the app. The Home screen then shows labour days and cost per site.') +
      num('muster_days_back', 'Muster can be marked for', 'Today and this many days back.', 'days back', { max: 7 }) +
      num('leave_max_days', 'Longest leave request', 'Most days one leave request can cover.', 'days', { min: 1, max: 90 }) +
      num('leave_days_back', 'Leave can be asked for', 'How many days in the past a leave request may start.', 'days back', { max: 180 }) +
      num('regularise_days_back', 'Missed punch can be fixed for', 'How many days in the past a missed punch may be corrected.', 'days back', { min: 1, max: 90 }) +
      num('permission_max_hours', 'Most hours for permission', 'The most one permission request can ask for.', 'hours', { step: 0.5, min: 1, max: 12 }) +
      num('overtime_max_hours', 'Most hours for overtime', 'The most one overtime request can ask for.', 'hours', { step: 0.5, min: 1, max: 16 })) +
    sec('&#128274;', 'Sign-in and security', 'How employees sign in to the app.',
      num('max_login_fails', 'Wrong passwords before lock', 'After this many wrong tries the account is locked for a while.', 'tries', { min: 3, max: 10 }) +
      num('lock_minutes', 'Lock time', 'How long a locked account must wait. The Admin can reset the password to unlock at once.', 'minutes', { min: 1, max: 240 }) +
      num('session_days', 'Stay signed in for', 'After this many days the employee signs in again.', 'days', { min: 1, max: 60 }) +
      num('min_password_length', 'Shortest password', 'Applies when an employee sets a new password.', 'characters', { min: 4, max: 20 })) +
    (ed ? `<div class="att-bar"><span class="d" id="as-dirty"></span><span style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn btn-outline" id="as-reset">Reset to recommended</button><button type="button" class="btn btn-primary" id="as-save">Save settings</button></span></div><div class="form-error" id="as-err" role="alert"></div>` : '') +
    `<div class="card pr-card att-sec" style="margin-top:16px"><div class="att-sh"><i>&#127970;</i><div><h3>Site locations</h3><p>Stand at the site gate and press <b>Use my location</b> (or paste latitude and longitude), then Save. A site without a location is not checked. Weekly off days and holidays are set in Payroll Configuration.</p></div></div>
    <div class="table-wrap"><table class="att-st"><thead><tr><th>Site</th><th>Status</th><th>Latitude</th><th>Longitude</th><th>Distance (m)</th><th></th></tr></thead><tbody id="sl-list">${si.sites.length ? si.sites.map(row).join('') : '<tr><td colspan="6" class="pr-muted">No sites yet. Add sites in Inventory first.</td></tr>'}</tbody></table></div><div class="form-error" id="sl-err" role="alert"></div></div>`;
  const val = k => { const el = host.querySelector(`[data-k="${k}"]`); return el.type === 'checkbox' ? el.checked : el.value; };
  const sum = () => { try { const f = Number(val('full_day_hours')), h = Number(val('half_day_hours')), g = Number(val('grace_minutes')); prQ('as-sum').innerHTML = `<b>How a day is worked out:</b> Present when the person works <b>${f} h or more</b>; Half day from <b>${h} h</b> up to ${f} h; Absent under ${h} h. Late when the first punch in is after <b>${esc(val('late_after'))}</b>${g ? ` + ${g} min grace` : ''}. ${val('auto_overtime') ? `Overtime is added after <b>${val('overtime_after_hours')} h</b>.` : 'Overtime is entered by the Admin.'} ${val('geofence_on') ? `Punches must be within the site distance (${val('radius_m')} m unless a site has its own).` : 'The place of a punch is saved but not checked.'}`; } catch { /* typing */ } };
  sum(); host.querySelectorAll('[data-k]').forEach(el => el.addEventListener('input', () => { sum(); const d = prQ('as-dirty'); if (d) d.textContent = 'You have unsaved changes'; }));
  const sv = prQ('as-save');
  if (sv) {
    sv.onclick = async () => { const er = prQ('as-err'); er.textContent = ''; sv.disabled = true; const b = {}; host.querySelectorAll('[data-k]').forEach(el => { b[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value; });
      try { await AttAPI.saveRules(b); showToast('Attendance settings saved'); prQ('as-dirty').textContent = ''; } catch (e) { er.textContent = prErr(e); er.scrollIntoView({ block: 'center' }); } sv.disabled = false; };
    prQ('as-reset').onclick = async () => { if (!(await askConfirm({ title: 'Reset to recommended?', message: 'All the values on this page go back to the recommended ones. Nothing is saved until you press Save settings.', yesLabel: 'Reset', noLabel: 'Cancel' }))) return; host.querySelectorAll('[data-k]').forEach(el => { const v = ATT_DEF[el.dataset.k]; if (el.type === 'checkbox') el.checked = !!v; else el.value = v; }); sum(); prQ('as-dirty').textContent = 'You have unsaved changes'; };
  }
  const sl = prQ('sl-list');
  sl.addEventListener('click', async e => {
    const here = e.target.closest('[data-here]'), sv2 = e.target.closest('[data-ssave]'), cl = e.target.closest('[data-sclear]'), er = prQ('sl-err');
    if (here) {
      er.textContent = ''; if (!navigator.geolocation) { er.textContent = 'This device cannot give its location.'; return; }
      here.disabled = true; here.textContent = 'Locating...';
      navigator.geolocation.getCurrentPosition(p => { const el = here.closest('[data-site]'); el.querySelector('[data-f=lat]').value = p.coords.latitude.toFixed(6); el.querySelector('[data-f=lng]').value = p.coords.longitude.toFixed(6); here.disabled = false; here.textContent = 'Use my location'; }, () => { er.textContent = 'Could not get the location. Allow location for this website, or type the numbers.'; here.disabled = false; here.textContent = 'Use my location'; }, { enableHighAccuracy: true, timeout: 20000 });
    }
    const send = async (btn, body, ok) => { er.textContent = ''; btn.disabled = true; try { await AttAPI.saveSite(btn.dataset.ssave || btn.dataset.sclear, body); showToast(ok); prAttCfg(); } catch (x) { er.textContent = prErr(x); btn.disabled = false; } };
    if (sv2) { const el = sv2.closest('[data-site]'), g = f => el.querySelector(`[data-f=${f}]`).value.trim(); send(sv2, { lat: g('lat') === '' ? null : Number(g('lat')), lng: g('lng') === '' ? null : Number(g('lng')), radius_m: g('radius_m') === '' ? null : Number(g('radius_m')) }, 'Site location saved'); }
    if (cl) { if (!(await askConfirm({ title: 'Clear site location?', message: 'The place of punches will not be checked for this site until a new location is saved.', yesLabel: 'Clear', noLabel: 'Cancel' }))) return; send(cl, { lat: null, lng: null, radius_m: null }, 'Site location cleared'); }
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
