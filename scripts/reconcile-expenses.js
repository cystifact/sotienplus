/**
 * Reconcile expense records between KiotViet and SoTienPlus, month by month.
 *
 * The two systems are NOT meant to hold the same set of expenses:
 *   - before the cutoff (SOTIENPLUS_CUTOFF_DATE): every KiotViet payment is imported;
 *   - from the cutoff on: only supplier payments ("Tiền trả NCC") are imported — other expenses
 *     are typed into SoTienPlus and pushed the other way, into KiotViet, by the RPA worker.
 * Comparing everything blindly would report hundreds of false gaps, so this applies that rule and
 * only reports what genuinely fails to line up.
 *
 *   node scripts/reconcile-expenses.js [startDate] [endDate]
 */
const admin = require('firebase-admin');

const START = process.argv[2] || '2026-01-01';
// Vietnam time, not the machine's: on a UTC box "today" is a day behind after 17:00 — the very
// bug this script exists to detect.
const END =
  process.argv[3] ||
  new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' })).toLocaleDateString('en-CA');
// Keep in step with SOTIENPLUS_CUTOFF_DATE in src/lib/kiotviet-sync-config.ts.
const CUTOFF = '2026-02-15';

admin.initializeApp({
  credential: admin.credential.cert(require('../sotienplus-service-account-key.json')),
});
const db = admin.firestore();

const isSupplierPayment = (name) => /ncc|nhà cung cấp|nha cung cap/i.test(name || '');

const fmt = (n) => new Intl.NumberFormat('vi-VN').format(n);
const dayOf = (transDate) => (/^(\d{4}-\d{2}-\d{2})/.exec(transDate || '') || [])[1] || null;
const monthOf = (date) => (date || '').slice(0, 7);

async function fetchKiotViet() {
  const cfg = (await db.collection('settings').doc('kiotviet').get()).data();
  const body = new URLSearchParams({
    scopes: 'PublicApi.Access',
    grant_type: 'client_credentials',
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
  });
  const token = await (
    await fetch('https://id.kiotviet.vn/connect/token', { method: 'POST', body })
  ).json();
  const headers = {
    Authorization: `Bearer ${token.access_token}`,
    Retailer: cfg.retailerCode,
  };

  const rows = [];
  let total = 1;
  for (let i = 0; i < total; i += 100) {
    const res = await (
      await fetch(
        `https://public.kiotapi.com/cashflow?StartDate=${START}&EndDate=${END}&pageSize=100&currentItem=${i}`,
        { headers }
      )
    ).json();
    total = res.total;
    rows.push(...(res.data || []));
    process.stdout.write(`\rTải KiotViet: ${rows.length}/${total}`);
  }
  console.log('');
  // Payments only, and only the ones KiotViet still considers valid. status=1 is a voided
  // voucher — the import deliberately asks for status=0, so counting cancelled entries here
  // would report them as "missing from SoTienPlus" when they are missing on purpose.
  return rows.filter((r) => r.amount < 0 && r.status === 0);
}

async function main() {
  const kvAll = await fetchKiotViet();

  // Only the entries SoTienPlus is supposed to hold.
  const kvExpected = kvAll.filter((e) => {
    const d = dayOf(e.transDate);
    if (!d || d < START || d > END) return false;
    return d < CUTOFF || isSupplierPayment(e.cashGroup);
  });

  const snap = await db
    .collection('expense_records')
    .where('date', '>=', START)
    .where('date', '<=', END)
    .get();

  const sgtByCode = new Map();
  for (const doc of snap.docs) {
    const d = doc.data();
    if (d.isActive === false) continue;
    if (d.kiotVietCashflowCode) sgtByCode.set(d.kiotVietCashflowCode, { id: doc.id, ...d });
  }

  const months = new Map();
  const bucket = (m) =>
    months.get(m) ||
    months.set(m, { kvCount: 0, kvSum: 0, sgtCount: 0, sgtSum: 0, missing: [], wrongAmount: [], wrongDate: [] }).get(m);

  for (const e of kvExpected) {
    const day = dayOf(e.transDate);
    const b = bucket(monthOf(day));
    const amount = Math.abs(e.amount);
    b.kvCount++;
    b.kvSum += amount;

    const found = sgtByCode.get(e.code);
    if (!found) {
      b.missing.push({ code: e.code, day, amount, group: e.cashGroup });
      continue;
    }
    b.sgtCount++;
    b.sgtSum += found.amount;
    if (found.amount !== amount) b.wrongAmount.push({ code: e.code, kv: amount, sgt: found.amount });
    if (found.date !== day) b.wrongDate.push({ code: e.code, kv: day, sgt: found.date });
  }

  // Records SoTienPlus holds against a KiotViet code that no longer exists (deleted/cancelled there).
  const kvCodes = new Set(kvAll.map((e) => e.code));
  const orphans = [];
  for (const [code, r] of sgtByCode) {
    if (!kvCodes.has(code)) orphans.push({ code, date: r.date, amount: r.amount, name: r.expenseTypeName });
  }

  console.log(`\nĐỐI CHIẾU PHIẾU CHI  ${START} → ${END}`);
  console.log(`(từ ${CUTOFF} chỉ đối chiếu phiếu "Tiền trả NCC" — đúng theo thiết kế của app)\n`);
  console.log('Tháng   | KV sl |        KV tiền | SGT sl |       SGT tiền | Thiếu | Sai tiền | Sai ngày');
  console.log('-'.repeat(96));

  let totalMissing = 0, totalWrongAmount = 0, totalWrongDate = 0;
  for (const m of [...months.keys()].sort()) {
    const b = months.get(m);
    totalMissing += b.missing.length;
    totalWrongAmount += b.wrongAmount.length;
    totalWrongDate += b.wrongDate.length;
    const flag = b.missing.length || b.wrongAmount.length || b.wrongDate.length ? '' : '  OK';
    console.log(
      `${m} | ${String(b.kvCount).padStart(5)} | ${fmt(b.kvSum).padStart(14)} | ` +
        `${String(b.sgtCount).padStart(6)} | ${fmt(b.sgtSum).padStart(14)} | ` +
        `${String(b.missing.length).padStart(5)} | ${String(b.wrongAmount.length).padStart(8)} | ` +
        `${String(b.wrongDate.length).padStart(8)}${flag}`
    );
  }

  const show = (title, rows, fn) => {
    if (!rows.length) return;
    console.log(`\n--- ${title} (${rows.length}) ---`);
    rows.slice(0, 30).forEach((r) => console.log('  ' + fn(r)));
    if (rows.length > 30) console.log(`  ... còn ${rows.length - 30} dòng`);
  };

  for (const m of [...months.keys()].sort()) {
    const b = months.get(m);
    show(`${m} — CÓ ở KiotViet, THIẾU ở SoTienPlus`, b.missing,
      (r) => `${r.code.padEnd(11)} ${r.day}  ${fmt(r.amount).padStart(14)}đ  ${r.group || ''}`);
    show(`${m} — LỆCH SỐ TIỀN`, b.wrongAmount,
      (r) => `${r.code.padEnd(11)} KV ${fmt(r.kv)}đ  vs  SGT ${fmt(r.sgt)}đ`);
    show(`${m} — LỆCH NGÀY`, b.wrongDate,
      (r) => `${r.code.padEnd(11)} KV ${r.kv}  vs  SGT ${r.sgt}`);
  }

  show('CÓ ở SoTienPlus nhưng KHÔNG còn ở KiotViet (đã xóa/hủy bên KV?)', orphans,
    (r) => `${r.code.padEnd(11)} ${r.date}  ${fmt(r.amount).padStart(14)}đ  ${r.name || ''}`);

  console.log(
    `\nTỔNG: thiếu ${totalMissing} | sai tiền ${totalWrongAmount} | sai ngày ${totalWrongDate} | mồ côi ${orphans.length}`
  );
  console.log(totalMissing + totalWrongAmount + totalWrongDate + orphans.length === 0
    ? '=> HAI BÊN KHỚP HOÀN TOÀN.'
    : '=> CÓ CHÊNH LỆCH, xem chi tiết ở trên.');
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
