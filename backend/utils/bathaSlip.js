/** Batha slips as one PDF (a page or more per employee). Kept apart from the salary pay slip: batha is paid separately. */
const path = require('path');
const { lib } = require('./reports');
const pdfText = s => String(s == null ? '' : s).replace(/[^ -~\u00a0-\u00ff]/g, '?');
const rs = n => 'Rs. ' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const dmy = d => `${d.slice(8, 10)}-${d.slice(5, 7)}-${d.slice(0, 4)}`;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], FULLMON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const short = d => `${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}`;
const clock = iso => { if (!iso) return '--'; const d = new Date(new Date(iso).getTime() + 19800000); let h = d.getUTCHours(); const m = String(d.getUTCMinutes()).padStart(2, '0'), ap = h >= 12 ? 'PM' : 'AM'; h = h % 12 || 12; return `${h}:${m} ${ap}`; };
const hrs = h => `${Math.floor(h)}h ${String(Math.round((h % 1) * 60)).padStart(2, '0')}m`;
const WORD = { none: 'No batha', half: 'Half', full: 'Full', open: 'Not punched out' };

function periodTitle(s) { return s.kind === 'Monthly' ? `${FULLMON[Number(s.from.slice(5, 7)) - 1]} ${s.from.slice(0, 4)}` : `${dmy(s.from)} to ${dmy(s.to)}`; }

async function build(slips, company) {
  const PDFDocument = lib('pdfkit');
  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: 'Batha slip', Author: company } });
  const chunks = []; doc.on('data', c => chunks.push(c));
  const done = new Promise((ok, no) => { doc.on('end', () => ok(Buffer.concat(chunks))); doc.on('error', no); });
  const W = doc.page.width - 80, INK = '#1B2433', STEEL = '#5B6678', LINE = '#E3E7EE', HAZ = '#C2570A', BOTTOM = doc.page.height - 60;
  slips.forEach((s, idx) => {
    if (idx) doc.addPage();
    let y = 40;
    const header = cont => {
      try { doc.image(path.join(__dirname, '../../frontend/img/logo.png'), 40, y - 2, { width: 38 }); } catch { /* optional */ }
      doc.font('Helvetica-Bold').fontSize(16).fillColor(HAZ).text(pdfText(company.toUpperCase()), 88, y + 2, { lineBreak: false });
      doc.font('Helvetica-Bold').fontSize(13).fillColor(INK).text(`${s.kind === 'Period' ? '' : s.kind.toUpperCase() + ' '}BATHA SLIP${cont ? ' (continued)' : ''}`, 40, y, { width: W, align: 'right' });
      doc.font('Helvetica').fontSize(10).fillColor(STEEL).text(pdfText(periodTitle(s)), 40, y + 17, { width: W, align: 'right' });
      y += 50; doc.moveTo(40, y).lineTo(40 + W, y).lineWidth(1.5).strokeColor(HAZ).stroke(); y += 12;
    };
    header(false);
    const kv = (x, yy, k, v, w) => { doc.font('Helvetica').fontSize(8).fillColor(STEEL).text(k, x, yy, { width: w, lineBreak: false }); doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK).text(pdfText(v || '-'), x, yy + 11, { width: w, lineBreak: false, ellipsis: true }); };
    const cw = W / 3; kv(40, y, 'Employee', s.name, cw - 8); kv(40 + cw, y, 'Employee ID', s.emp_code, cw - 8); kv(40 + 2 * cw, y, 'Designation', s.designation, cw - 8); y += 30;
    kv(40, y, 'Site', s.site, cw - 8); kv(40 + cw, y, 'Half day rate', rs(s.half_rate), cw - 8); kv(40 + 2 * cw, y, 'Full day rate', rs(s.full_rate), cw - 8); y += 34;
    // summary band
    doc.rect(40, y, W, 24).fill('#F3F5F9');
    doc.font('Helvetica-Bold').fontSize(9).fillColor(INK).text(`Half days ${s.half}   |   Full days ${s.full}   |   Hours ${s.hours}   |   Total ${rs(s.amount)}`, 48, y + 8, { width: W - 16, lineBreak: false }); y += 36;
    const th = (cols, yy) => { doc.rect(40, yy, W, 20).fill(INK); doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#FFFFFF'); cols.forEach(c => doc.text(c.t, c.x, yy + 6, { width: c.w, align: c.r ? 'right' : 'left', lineBreak: false })); };
    // week-wise (month and period slips)
    if (s.weeks.length > 1) {
      const wc = [{ t: 'WEEK', x: 48, w: 150 }, { t: 'HALF', x: 200, w: 60, r: 1 }, { t: 'FULL', x: 262, w: 60, r: 1 }, { t: 'HOURS', x: 324, w: 80, r: 1 }, { t: 'AMOUNT', x: 410, w: 125, r: 1 }];
      th(wc, y); y += 20;
      s.weeks.forEach(w => {
        if (y > BOTTOM - 40) { doc.addPage(); y = 40; header(true); th(wc, y); y += 20; }
        doc.font('Helvetica').fontSize(9.5).fillColor(INK).text(`${short(w.from)} to ${short(w.to)}`, 48, y + 5, { width: 150, lineBreak: false });
        [[200, 60, w.half], [262, 60, w.full], [324, 80, hrs(w.hours)], [410, 125, w.amount ? rs(w.amount) : '-']].forEach(([x, wd, v]) => doc.text(String(v), x, y + 5, { width: wd, align: 'right', lineBreak: false }));
        doc.moveTo(40, y + 18).lineTo(40 + W, y + 18).lineWidth(0.5).strokeColor(LINE).stroke(); y += 18;
      });
      y += 14;
    }
    // day by day
    const dc = [{ t: 'DATE', x: 48, w: 70 }, { t: 'IN', x: 122, w: 66 }, { t: 'OUT', x: 190, w: 66 }, { t: 'HOURS', x: 258, w: 62, r: 1 }, { t: 'BATHA', x: 330, w: 100 }, { t: 'AMOUNT', x: 440, w: 95, r: 1 }];
    if (y > BOTTOM - 60) { doc.addPage(); y = 40; header(true); }
    th(dc, y); y += 20;
    s.days.forEach(r => {
      if (y > BOTTOM - 24) { doc.addPage(); y = 40; header(true); th(dc, y); y += 20; }
      doc.font('Helvetica').fontSize(9.5).fillColor(INK);
      [[48, 70, dmy(r.date), 0], [122, 66, clock(r.in), 0], [190, 66, clock(r.out), 0], [258, 62, r.status === 'open' ? '-' : hrs(r.hours), 1], [330, 100, WORD[r.status] || r.status, 0], [440, 95, r.amount ? rs(r.amount) : '-', 1]].forEach(([x, wd, v, right]) => doc.text(pdfText(v), x, y + 5, { width: wd, align: right ? 'right' : 'left', lineBreak: false }));
      doc.moveTo(40, y + 18).lineTo(40 + W, y + 18).lineWidth(0.5).strokeColor(LINE).stroke(); y += 18;
    });
    if (y > BOTTOM - 70) { doc.addPage(); y = 40; header(true); }
    y += 12; doc.rect(40, y, W, 40).fill(INK);
    doc.font('Helvetica').fontSize(9).fillColor('#D5DBE5').text('TOTAL BATHA', 52, y + 8, { lineBreak: false });
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#FFFFFF').text(rs(s.amount), 40, y + 12, { width: W - 12, align: 'right', lineBreak: false });
    doc.font('Helvetica').fontSize(8).fillColor('#D5DBE5').text(`${s.half} half day${s.half === 1 ? '' : 's'}  +  ${s.full} full day${s.full === 1 ? '' : 's'}`, 52, y + 24, { lineBreak: false });
    y += 54; doc.font('Helvetica').fontSize(8).fillColor(STEEL).text('Batha is the daily allowance and is paid separately from salary. This is a computer generated slip and needs no signature.', 40, y, { width: W });
  });
  doc.end(); return done;
}
module.exports = { build };
