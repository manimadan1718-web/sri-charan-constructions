/* Batha (daily allowance) - Admin side, inside the Payroll workspace: Report (with Excel download), Day by day, Settings.
   Each employee's half-day and full-day amounts are set in Employee Onboarding. The employee app is /me.html. */
const BathaAPI = {
  qs(p) { return Object.keys(p).filter(k => p[k]).map(k => `${k}=${encodeURIComponent(p[k])}`).join('&'); },
  settings() { return apiFetch('/batha/settings'); },
  saveSettings(b) { return apiFetch('/batha/settings', { method: 'PUT', body: JSON.stringify(b) }); },
  report(p) { return apiFetch('/batha/report?' + BathaAPI.qs(p)); },
  excel(p) { return apiFetch('/batha/report/export?' + BathaAPI.qs(p), { asBlob: true }); },
  day(emp, date) { return apiFetch(`/batha/day?employee_id=${encodeURIComponent(emp)}&date=${encodeURIComponent(date)}`); },
  photo(id) { return apiFetch(`/batha/punches/${encodeURIComponent(id)}/photo`); },
  override(b) { return apiFetch('/batha/override', { method: 'POST', body: JSON.stringify(b) }); },
};
const BT_WORD = { none: 'No batha', half: 'Half', full: 'Full', open: 'Not punched out' };
const BT_CHIP = { none: 'off', half: 'warn', full: 'ok', open: 'info' };
const btInr = n => '₹' + (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const btDay = d => d.slice(0, 10);
const btMonthStart = (d = attToday()) => d.slice(0, 8) + '01';
const btLastMonth = () => { const t = attToday(), [y, m] = t.split('-').map(Number), a = new Date(Date.UTC(y, m - 2, 1)), b = new Date(Date.UTC(y, m - 1, 0)); return [a.toISOString().slice(0, 10), b.toISOString().slice(0, 10)]; };

async function prBatha() {
  clearInterval(ATT_TIMER); attStyles();
  const st = PR.bt = PR.bt || { tab: 'report', from: btMonthStart(), to: attToday(), site: '', q: '' };
  const main = prQ('pr-main'), tabs = [['report', 'Report'], ['daily', 'Day by day'], ['settings', 'Settings']];
  main.innerHTML = prHead('Batha', 'Daily allowance for employees who punch batha from the app, with photo proof. Amounts per employee are set in Employee Onboarding.',
    st.tab === 'settings' ? '' : '<button type="button" class="btn btn-primary btn-sm" id="bt-x">Download Excel</button>') +
    `<div class="pr-seg" style="margin:6px 0 14px">${tabs.map(([k, t]) => `<button type="button" data-bt="${k}" class="${st.tab === k ? 'on' : ''}">${t}</button>`).join('')}</div><div id="bt-body"><div class="pr-empty">Loading…</div></div>`;
  main.querySelectorAll('[data-bt]').forEach(b => { b.onclick = () => { st.tab = b.dataset.bt; prBatha(); }; });
  if (st.tab === 'settings') return prBathaSettings();
  const x = prQ('bt-x'); if (x) x.onclick = async () => { x.disabled = true; try { saveBlob(await BathaAPI.excel({ from: st.from, to: st.to, site: st.site, q: st.q }), `SCC-Batha-${st.from}-to-${st.to}.xlsx`); showToast('Batha report downloaded'); } catch (e) { showToast(prErr(e), true); } x.disabled = false; };
  await prBathaLoad();
}
async function prBathaLoad() {
  const st = PR.bt, body = prQ('bt-body'); if (!body) return;
  let d; try { d = await BathaAPI.report({ from: st.from, to: st.to, site: st.site, q: st.q }); } catch (e) { body.innerHTML = prSetup(e) || `<div class="pr-empty pr-bad">${esc(prErr(e))}</div>`; return; }
  const t = d.totals, sites = d.sites;
  const filters = `<div class="att-fl"><label>From<input type="date" id="bt-from" value="${esc(st.from)}"></label><label>To<input type="date" id="bt-to" value="${esc(st.to)}"></label>
    <label>Site<select id="bt-site"><option value="">All sites</option>${sites.map(s => `<option ${s === st.site ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
    <label>Employee<input type="search" id="bt-q" placeholder="Name or ID" value="${esc(st.q)}"></label>
    <span class="att-qk"><button type="button" class="btn btn-outline btn-sm" data-q="today">Today</button><button type="button" class="btn btn-outline btn-sm" data-q="month">This month</button><button type="button" class="btn btn-outline btn-sm" data-q="last">Last month</button></span></div>`;
  const tiles = `<div class="att-tiles"><div><b>${t.employees}</b>Employees</div><div><b>${t.half}</b>Half days</div><div><b>${t.full}</b>Full days</div><div><b>${esc(String(t.hours))}</b>Hours</div><div class="hi"><b>${btInr(t.amount)}</b>Total batha</div></div>`;
  let table;
  if (st.tab === 'report') {
    table = d.summary.length ? `<div class="table-wrap"><table class="pr-table"><thead><tr><th>ID</th><th>Name</th><th>Site</th><th class="r">Half days</th><th class="r">Full days</th><th class="r">Hours</th><th class="r">Rate half / full</th><th class="r">Amount</th><th></th></tr></thead><tbody>${d.summary.map(x => `<tr><td data-label="ID">${esc(x.emp_code)}</td><td data-label="Name"><b>${esc(x.name)}</b></td><td data-label="Site">${esc(x.site) || '–'}</td><td class="r" data-label="Half days">${x.half}</td><td class="r" data-label="Full days">${x.full}</td><td class="r" data-label="Hours">${x.hours}</td><td class="r" data-label="Rate">${btInr(x.half_rate)} / ${btInr(x.full_rate)}</td><td class="r" data-label="Amount"><b>${btInr(x.amount)}</b>${x.open ? ` <span class="pr-chip info" title="Punched in but not out">${x.open} open</span>` : ''}</td><td><button type="button" class="btn btn-outline btn-sm" data-emp="${esc(x.emp_code)}">Days</button></td></tr>`).join('')}</tbody><tfoot><tr><td colspan="3"><b>Total</b></td><td class="r"><b>${t.half}</b></td><td class="r"><b>${t.full}</b></td><td class="r"><b>${t.hours}</b></td><td></td><td class="r"><b>${btInr(t.amount)}</b></td><td></td></tr></tfoot></table></div>` : '<div class="pr-empty">No batha recorded in this period.</div>';
  } else {
    table = d.rows.length ? `<div class="table-wrap"><table class="pr-table"><thead><tr><th>Date</th><th>Employee</th><th>Site</th><th>In</th><th>Out</th><th class="r">Hours</th><th>Batha</th><th class="r">Amount</th><th></th></tr></thead><tbody>${d.rows.map(r => `<tr><td data-label="Date">${fmtDate(r.date)}</td><td data-label="Employee"><b>${esc(r.name)}</b><small style="display:block;color:#5B6678">${esc(r.emp_code)}</small></td><td data-label="Site">${esc(r.site) || '–'}</td><td data-label="In">${attTime(r.in)}</td><td data-label="Out">${attTime(r.out)}</td><td class="r" data-label="Hours">${r.status === 'open' ? '–' : attHrs(r.hours)}</td><td data-label="Batha"><span class="pr-chip ${BT_CHIP[r.status] || 'off'}">${BT_WORD[r.status] || r.status}</span>${r.by_admin ? ' <span class="pr-chip share" title="' + esc(r.note) + '">Admin</span>' : ''}</td><td class="r" data-label="Amount">${r.amount ? btInr(r.amount) : '–'}</td><td><button type="button" class="btn btn-outline btn-sm" data-day="${esc(r.employee_id)}|${esc(r.date)}">Photos / edit</button></td></tr>`).join('')}</tbody></table></div>` : '<div class="pr-empty">No batha recorded in this period.</div>';
  }
  body.innerHTML = filters + tiles + table;
  const again = () => { st.from = prQ('bt-from').value || st.from; st.to = prQ('bt-to').value || st.to; st.site = prQ('bt-site').value; st.q = prQ('bt-q').value.trim(); prBathaLoad(); };
  ['bt-from', 'bt-to', 'bt-site'].forEach(id => { prQ(id).onchange = again; });
  let tm; prQ('bt-q').oninput = () => { clearTimeout(tm); tm = setTimeout(again, 350); };
  body.querySelectorAll('[data-q]').forEach(b => { b.onclick = () => { const k = b.dataset.q; if (k === 'today') { st.from = st.to = attToday(); } else if (k === 'month') { st.from = btMonthStart(); st.to = attToday(); } else { [st.from, st.to] = btLastMonth(); } prBathaLoad(); }; });
  body.querySelectorAll('[data-emp]').forEach(b => { b.onclick = () => { st.q = b.dataset.emp; st.tab = 'daily'; prBatha(); }; });
  body.querySelectorAll('[data-day]').forEach(b => { b.onclick = () => { const [e, dt] = b.dataset.day.split('|'); prBathaDay(e, dt, d.rows.find(r => r.employee_id === e && r.date === dt)); }; });
}

/* One day: the photos, the places, and (for people who may mark attendance) a manual correction. */
async function prBathaDay(empId, date, row) {
  let d; try { d = await BathaAPI.day(empId, date); } catch (e) { showToast(prErr(e), true); return; }
  const can = prCan('attendance'), cur = row ? row.status : 'none', ps = d.punches;
  const gm = p => `https://www.google.com/maps?q=${encodeURIComponent(p.lat + ',' + p.lng)}`;
  const pun = ps.map(p => `<div class="att-bp"><div><b>${p.kind === 'in' ? 'Punch in' : 'Punch out'}</b> &middot; ${attTime(p.at)}${p.site ? ' &middot; ' + esc(p.site) : ''}<small style="display:block;color:#5B6678">${p.lat !== null ? `<a target="_blank" rel="noopener" href="${gm(p)}">View on map</a>${p.accuracy_m ? ' &middot; +/- ' + Math.round(p.accuracy_m) + ' m' : ''}` : 'No location recorded'}</small></div>${p.photo ? `<button type="button" class="btn btn-outline btn-sm" data-ph="${esc(p.id)}">View photo</button>` : '<span class="pr-muted">No photo</span>'}<div class="att-bimg" id="bi-${esc(p.id)}"></div></div>`).join('') || '<div class="pr-muted">No punches this day.</div>';
  prModal(`<div class="card-header"><div class="card-title">${esc(row ? row.name : 'Batha')} <small style="font-weight:500;color:#5B6678">${esc(row ? row.emp_code : '')} &middot; ${fmtDate(date)}</small></div><button type="button" class="btn btn-outline btn-sm" id="bd-x">Close</button></div>
    <div class="att-kv"><span>Hours <b>${row ? (row.status === 'open' ? '–' : attHrs(row.hours)) : '–'}</b></span><span>Batha <b>${BT_WORD[cur] || cur}${row && row.amount ? ' ' + btInr(row.amount) : ''}</b></span>${row && row.by_admin ? `<span>Set by Admin: <b>${esc(row.note)}</b></span>` : ''}</div>${pun}
    ${can ? `<h4 style="margin:16px 0 6px">Correct this day</h4><p class="pr-muted" style="margin:0 0 8px">Use this when a person forgot to punch out, or worked at another site. The amount comes from the employee's batha rates.</p>
    <div class="form-grid"><div class="form-group"><label for="bd-st">Batha for this day</label><select id="bd-st"><option value="none" ${cur === 'none' ? 'selected' : ''}>No batha</option><option value="half" ${cur === 'half' ? 'selected' : ''}>Half batha</option><option value="full" ${cur === 'full' ? 'selected' : ''}>Full batha</option></select></div><div class="form-group"><label for="bd-note">Reason</label><input id="bd-note" maxlength="200" placeholder="Why are you changing it?"></div></div>
    <div class="form-error" id="bd-err" role="alert"></div><div class="btn-group"><button type="button" class="btn btn-primary" id="bd-save">Save</button>${row && row.by_admin ? '<button type="button" class="btn btn-outline" id="bd-auto">Back to automatic</button>' : ''}</div>` : ''}`, true);
  prQ('bd-x').onclick = prModalClose;
  prQ('pr-modal').querySelectorAll('[data-ph]').forEach(b => { b.onclick = async () => { b.disabled = true; try { const r = await BathaAPI.photo(b.dataset.ph); prQ('bi-' + b.dataset.ph).innerHTML = `<a href="${esc(r.url)}" target="_blank" rel="noopener"><img src="${esc(r.url)}" alt="Batha photo proof" style="max-width:100%;max-height:340px;border-radius:10px;margin-top:8px"></a>`; b.remove(); } catch (e) { showToast(prErr(e), true); b.disabled = false; } }; });
  const save = async status => {
    const note = (prQ('bd-note') || {}).value || '', er = prQ('bd-err'); er.textContent = '';
    try { await BathaAPI.override({ employee_id: empId, date, status, note }); showToast('Batha saved'); prModalClose(); prBathaLoad(); } catch (e) { er.textContent = prErr(e); }
  };
  if (can) { prQ('bd-save').onclick = () => save(prQ('bd-st').value); const a = prQ('bd-auto'); if (a) a.onclick = () => save('auto'); }
}

async function prBathaSettings() {
  const host = prQ('bt-body'); let ru; try { ru = await BathaAPI.settings(); } catch (e) { host.innerHTML = prSetup(e) || `<div class="pr-empty pr-bad">${esc(prErr(e))}</div>`; return; }
  const r = ru.rules, ed = prCan('config'), dis = ed ? '' : 'disabled';
  const num = (k, l, help, unit, o = {}) => `<div class="att-row"><div><label for="bs-${k}">${l}</label><small>${help}</small></div><div class="att-u"><input id="bs-${k}" data-k="${k}" type="number" step="${o.step || 0.25}" min="${o.min === undefined ? 0 : o.min}" max="${o.max || 24}" value="${r[k]}" ${dis}><span>${unit}</span></div></div>`;
  const sw = (k, l, help) => `<div class="att-row"><div><span class="att-l">${l}</span><small>${help}</small></div><label class="att-sw"><input type="checkbox" data-k="${k}" ${r[k] ? 'checked' : ''} ${dis} aria-label="${esc(l)}"><span></span></label></div>`;
  const sec = (ic, t, p, b) => `<div class="card pr-card att-sec"><div class="att-sh"><i>${ic}</i><div><h3>${t}</h3><p>${p}</p></div></div><div class="att-rows">${b}</div></div>`;
  host.innerHTML = (ed ? '' : '<div class="pr-empty" style="margin-bottom:12px">You can view these settings but not change them.</div>') + '<div class="att-sum" id="bs-sum"></div>' +
    sec('&#8377;', 'Batha', 'Who sees the Batha tab and what the employee must do to punch.',
      sw('enabled', 'Batha in the employee app', 'Employees who have a batha amount set in Employee Onboarding see a Batha tab, next to Home. Switch off to hide it for everyone.') +
      sw('photo_required', 'Photo proof is compulsory', 'The phone camera opens at every batha punch in and out. The punch is refused without a photo. You can view the photos under Day by day.') +
      sw('location_required', 'Location is compulsory', 'A batha punch is refused when the phone cannot give its location. When off, the location is still saved if the phone shares it.')) +
    sec('&#9201;', 'Hours and amount', 'How the hours between batha punch in and punch out decide the batha.',
      num('min_hours', 'Least hours for batha', 'Worked less than this = no batha. Use 0 to always pay at least half.', 'hours', { max: 24 }) +
      num('half_up_to_hours', 'Half batha up to', 'Worked up to and including this many hours = half batha. More than this = full batha.', 'hours', { min: 0.5, max: 24 })) +
    (ed ? '<div class="att-bar"><span class="d" id="bs-d"></span><button type="button" class="btn btn-primary" id="bs-save">Save settings</button></div>' : '');
  const val = () => { const o = {}; host.querySelectorAll('[data-k]').forEach(el => { o[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value === '' ? '' : Number(el.value); }); return o; };
  const sum = () => { const o = val(); prQ('bs-sum').innerHTML = `<b>How batha is worked out:</b> ${o.min_hours > 0 ? `less than <b>${o.min_hours} h</b> = no batha &middot; ` : ''}<b>${o.min_hours} to ${o.half_up_to_hours} h</b> = half batha &middot; <b>more than ${o.half_up_to_hours} h</b> = full batha. Each employee's half and full amounts are set in <b>Employee Onboarding</b>. ${o.photo_required ? 'A photo is compulsory.' : 'A photo is optional.'}`; const dd = prQ('bs-d'); if (dd) dd.textContent = 'Unsaved changes'; };
  sum(); const dd = prQ('bs-d'); if (dd) dd.textContent = '';
  host.querySelectorAll('[data-k]').forEach(el => { el.oninput = sum; el.onchange = sum; });
  const sv = prQ('bs-save'); if (sv) sv.onclick = async () => { sv.disabled = true; try { await BathaAPI.saveSettings(val()); showToast('Batha settings saved'); const x = prQ('bs-d'); if (x) x.textContent = 'Saved'; } catch (e) { showToast(prErr(e), true); } sv.disabled = false; };
}

(function batStyles() {
  if (document.getElementById('bt-css')) return;
  const st = document.createElement('style'); st.id = 'bt-css';
  st.textContent = `.att-fl{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:flex-end;margin-bottom:14px}.att-fl label{display:flex;flex-direction:column;gap:4px;font-size:12px;font-weight:700;color:#5B6678}.att-fl input,.att-fl select{min-height:40px;padding:6px 10px;border:1px solid #CBD2DC;border-radius:8px;font:inherit;font-weight:400;color:#101828;background:#fff}.att-qk{display:flex;gap:6px;flex-wrap:wrap}
.att-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px;margin-bottom:14px}.att-tiles div{background:#fff;border:1px solid #DDE3EC;border-radius:12px;padding:12px 14px;font-size:12.5px;color:#5B6678}.att-tiles b{display:block;font-size:22px;color:#101828;margin-bottom:2px}.att-tiles .hi{background:#FFF8EC;border-color:#F3D9A8}.att-tiles .hi b{color:#8A4B00}
.att-bp{display:grid;grid-template-columns:1fr auto;gap:8px 12px;align-items:center;padding:10px 0;border-top:1px solid #EDF0F5}.att-bp .att-bimg{grid-column:1 / -1}`;
  document.head.appendChild(st);
})();
