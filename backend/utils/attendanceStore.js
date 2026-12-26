/** Database work shared by the employee app (/api/me) and the admin screens (/api/attendance). */
const supabase = require('../config/supabase');
const P = require('./payroll');
const A = require('./attendance');

const userErr = msg => Object.assign(new Error(msg), { user: true });
const SELF_MARK = 'Punch (app)';

async function monthLocked(month) {
  const { data, error } = await supabase.from('payroll_months').select('status, attendance_locked').eq('month', month).maybeSingle();
  if (error) throw error;
  return !!data && (data.attendance_locked || data.status === 'finalised' || data.status === 'paid');
}
async function payrollConfig() {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', 'payroll_config').maybeSingle();
  if (error) throw error;
  return P.fullConfig(data && data.value);
}
async function sitesWithLocation() {
  const { data, error } = await supabase.from('sites').select('*').limit(500);
  if (error) throw error;
  return data || [];
}
async function punchesBetween(empId, from, to) {
  let q = supabase.from('attendance_punches').select('*'); if (empId !== '*') q = q.eq('employee_id', empId);      // '*' = everybody
  const { data, error } = await q.gte('att_date', from).lte('att_date', to).order('punched_at', { ascending: true }).limit(empId === '*' ? 8000 : 2000);
  if (error) throw error;
  return data || [];
}
async function setAttendance(empId, date, patch, markedBy) {
  const { error } = await supabase.from('payroll_attendance').upsert({ employee_id: empId, att_date: date, ...patch, marked_by_name: markedBy, updated_at: new Date().toISOString() }, { onConflict: 'employee_id,att_date' });
  if (error) throw error;
}
/** After a punch: write the day's result into the payroll attendance, unless the Admin has set that day by hand or the month is locked. */
async function syncDay(emp, date, rules) {
  const punches = await punchesBetween(emp.id, date, date), r = A.dayResult(punches, rules);
  if (!r.status) return { synced: false, result: r };
  if (await monthLocked(date.slice(0, 7))) return { synced: false, locked: true, result: r };
  const { data: have, error } = await supabase.from('payroll_attendance').select('status, marked_by_name, ot_hours').eq('employee_id', emp.id).eq('att_date', date).maybeSingle();
  if (error) throw error;
  if (have && have.marked_by_name !== SELF_MARK) return { synced: false, manual: true, result: r };
  const autoOt = rules.auto_overtime && r.hours > rules.overtime_after_hours ? Math.floor((r.hours - rules.overtime_after_hours) * 2) / 2 : 0;
  await setAttendance(emp.id, date, { status: r.status, ot_hours: autoOt || (have ? have.ot_hours : 0), note: `${r.hours.toFixed(1)} h` + (r.late ? ', late' : '') }, SELF_MARK);
  return { synced: true, result: r };
}

const eachDay = (from, to) => { const out = []; for (let d = new Date(from + 'T00:00:00Z'); d <= new Date(to + 'T00:00:00Z') && out.length < 62; d = new Date(d.getTime() + 86400000)) out.push(d.toISOString().slice(0, 10)); return out; };

/** The effect of an approved request on the attendance. */
async function applyRequest(r, emp, actor, rules) {
  if (r.kind === 'permission') return 'Recorded.';
  const joined = String(emp.joined_on).slice(0, 10), left = emp.left_on ? String(emp.left_on).slice(0, 10) : null;
  if (r.kind === 'leave') {
    const cfg = await payrollConfig(), hol = new Set((cfg.holidays || []).map(h => h.date));
    const days = eachDay(String(r.date_from).slice(0, 10), String(r.date_to).slice(0, 10)).filter(d => d >= joined && (!left || d <= left) && !hol.has(d) && !(cfg.weekly_off || []).includes(new Date(d + 'T00:00:00Z').getUTCDay()));
    if (!days.length) throw userErr('All those days are holidays or weekly off, so there is nothing to mark.');
    for (const m of [...new Set(days.map(d => d.slice(0, 7)))]) if (await monthLocked(m)) throw userErr(`Attendance for ${P.monthName(m)} is locked. Unlock the month first.`);
    for (const d of days) await setAttendance(emp.id, d, { status: 'L', ot_hours: 0, note: 'Leave (approved)' }, actor);
    return `${days.length} day${days.length === 1 ? '' : 's'} marked as paid leave.`;
  }
  const date = String(r.date_from).slice(0, 10);
  if (await monthLocked(date.slice(0, 7))) throw userErr(`Attendance for ${P.monthName(date.slice(0, 7))} is locked. Unlock the month first.`);
  if (r.kind === 'overtime') {
    const { data: have } = await supabase.from('payroll_attendance').select('status, note').eq('employee_id', emp.id).eq('att_date', date).maybeSingle();
    await setAttendance(emp.id, date, { status: have ? have.status : 'P', ot_hours: Number(r.hours) || 0, note: have ? have.note : 'Overtime (approved)' }, actor);
    return `${Number(r.hours)} overtime hour(s) added.`;
  }
  if (r.kind === 'regularise') {
    const at = t => new Date(`${date}T${t}:00+05:30`).toISOString();
    const have = await punchesBetween(emp.id, date, date), rows = [];
    const firstIn = have.filter(p => p.kind === 'in').map(p => +new Date(p.punched_at)).sort((a, b) => a - b)[0];
    if (firstIn === undefined || +new Date(at(r.in_time)) < firstIn) rows.push({ employee_id: emp.id, att_date: date, kind: 'in', punched_at: at(r.in_time), site: emp.site || '', note: `Regularised, approved by ${actor}` });
    if (r.out_time) rows.push({ employee_id: emp.id, att_date: date, kind: 'out', punched_at: at(r.out_time), site: emp.site || '', note: `Regularised, approved by ${actor}` });
    if (rows.length) { const { error } = await supabase.from('attendance_punches').insert(rows); if (error) throw error; }
    const day = A.dayResult(await punchesBetween(emp.id, date, date), rules);
    if (day.status) await setAttendance(emp.id, date, { status: day.status, ot_hours: 0, note: `${day.hours.toFixed(1)} h (regularised)` }, actor);
    return day.status ? `Day marked ${P.STATUS_TEXT[day.status]}.` : 'Punch added.';
  }
  return '';
}
async function decideRequest(id, approve, note, actor, scope) {
  const { data: r, error } = await supabase.from('attendance_requests').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!r) throw userErr('Request not found.');
  if (r.status !== 'pending') throw userErr('This request has already been dealt with.');
  const { data: emp, error: e2 } = await supabase.from('payroll_employees').select('*').eq('id', r.employee_id).maybeSingle();
  if (e2) throw e2;
  if (scope && !scope(emp)) throw userErr('This request is not for your site.');
  let effect = '';
  if (approve) effect = await applyRequest(r, emp, actor, await A.loadRules());
  const { error: e3 } = await supabase.from('attendance_requests').update({ status: approve ? 'approved' : 'rejected', decided_by: actor, decided_at: new Date().toISOString(), decision_note: P.clean(note, 200) }).eq('id', id);
  if (e3) throw e3;
  return { request: r, employee: emp, effect };
}
/** The Admin cancels an approved request so the employee can apply again. The marks it made are taken back. */
async function revokeRequest(id, note, actor, scope) {
  const { data: r, error } = await supabase.from('attendance_requests').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  if (!r) throw userErr('Request not found.');
  if (r.status !== 'approved') throw userErr('Only an approved request can be cancelled.');
  const { data: emp, error: e2 } = await supabase.from('payroll_employees').select('*').eq('id', r.employee_id).maybeSingle();
  if (e2) throw e2;
  if (scope && !scope(emp)) throw userErr('This request is not for your site.');
  const from = String(r.date_from).slice(0, 10), to = String(r.date_to).slice(0, 10);
  for (const m of [...new Set(eachDay(from, to).map(d => d.slice(0, 7)))]) if (await monthLocked(m)) throw userErr(`Attendance for ${P.monthName(m)} is locked. Unlock the month first.`);
  let effect = 'Cancelled.';
  if (r.kind === 'leave') {
    const { error: e } = await supabase.from('payroll_attendance').delete().eq('employee_id', emp.id).eq('status', 'L').eq('note', 'Leave (approved)').gte('att_date', from).lte('att_date', to);
    if (e) throw e; effect = 'The leave days were cleared.';
  } else if (r.kind === 'overtime') {
    const { error: e } = await supabase.from('payroll_attendance').update({ ot_hours: 0 }).eq('employee_id', emp.id).eq('att_date', from);
    if (e) throw e; effect = 'The overtime hours were taken off.';
  } else if (r.kind === 'regularise') {
    const { error: e } = await supabase.from('attendance_punches').delete().eq('employee_id', emp.id).eq('att_date', from).like('note', 'Regularised%');
    if (e) throw e;
    const { data: row } = await supabase.from('payroll_attendance').select('note').eq('employee_id', emp.id).eq('att_date', from).maybeSingle();
    if (row && String(row.note || '').includes('(regularised)')) { const { error: e4 } = await supabase.from('payroll_attendance').delete().eq('employee_id', emp.id).eq('att_date', from); if (e4) throw e4; }
    const sync = await syncDay(emp, from, await A.loadRules()); effect = sync.synced ? 'The added punches were removed and the day was worked out again.' : 'The added punches were removed.';
  }
  const { error: e3 } = await supabase.from('attendance_requests').update({ status: 'cancelled', decided_by: actor, decided_at: new Date().toISOString(), decision_note: P.clean('Approval cancelled by Admin. ' + (note || ''), 200) }).eq('id', id);
  if (e3) throw e3;
  return { request: r, employee: emp, effect };
}
module.exports = { revokeRequest, userErr, SELF_MARK, monthLocked, payrollConfig, sitesWithLocation, punchesBetween, syncDay, applyRequest, decideRequest, eachDay, setAttendance };
