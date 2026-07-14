/**
 * Repair KiotViet-imported records whose date was shifted a day forward.
 *
 * The old parseKiotVietDate treated KiotViet's timezone-less local timestamps as UTC and then
 * added 7 hours, so anything from 17:00 onwards was filed on the following day. Those records
 * must be corrected BEFORE the next sync runs: the sync looks existing records up by date, so a
 * wrongly-dated one would not be recognised and a duplicate would be inserted alongside it.
 *
 * Dry run (default):  node scripts/fix-kv-import-dates.js
 * Apply the changes:  node scripts/fix-kv-import-dates.js --apply
 */
const admin = require('firebase-admin');

const APPLY = process.argv.includes('--apply');
// Narrow by default — pulling years of cashflow 100 rows at a time takes minutes.
// Override: node scripts/fix-kv-import-dates.js 2026-01-01 2026-07-13 [--apply]
const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const START = args[0] || '2026-01-01';
const END = args[1] || '2026-12-31';

admin.initializeApp({
  credential: admin.credential.cert(require('../sotienplus-service-account-key.json')),
});
const db = admin.firestore();

/** The fixed logic: KiotViet already sends the correct calendar day. */
function correctDate(transDate) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(transDate || '');
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

async function kiotVietCashflow() {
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

  const byCode = new Map();
  let total = 1;
  for (let i = 0; i < total; i += 100) {
    const res = await (
      await fetch(
        `https://public.kiotapi.com/cashflow?StartDate=${START}&EndDate=${END}&pageSize=100&currentItem=${i}`,
        { headers }
      )
    ).json();
    total = res.total;
    for (const entry of res.data || []) {
      if (entry.code) byCode.set(entry.code, entry);
    }
    process.stdout.write(`\rKiotViet ${START}..${END}: ${byCode.size}/${total}`);
  }
  console.log('');
  return byCode;
}

async function main() {
  const kv = await kiotVietCashflow();

  const fixes = [];
  for (const collection of ['expense_records', 'cash_records']) {
    const snap = await db.collection(collection).where('importSource', '==', 'kiotviet').get();

    for (const doc of snap.docs) {
      const d = doc.data();
      if (d.isActive === false) continue;

      const entry = kv.get(d.kiotVietCashflowCode);
      if (!entry) continue;

      const should = correctDate(entry.transDate);
      if (!should || should === d.date) continue;

      fixes.push({
        collection,
        ref: doc.ref,
        code: d.kiotVietCashflowCode,
        amount: d.amount,
        from: d.date,
        to: should,
        kvTime: entry.transDate.slice(0, 16),
      });
    }
  }

  console.log(`\nCần sửa: ${fixes.length} bản ghi\n`);
  for (const f of fixes.slice(0, 40)) {
    console.log(
      `  ${f.collection.padEnd(15)} ${f.code.padEnd(11)} ${String(f.amount).padStart(12)}  ` +
        `${f.from} -> ${f.to}   (KV ${f.kvTime})`
    );
  }
  if (fixes.length > 40) console.log(`  ... và ${fixes.length - 40} bản ghi nữa`);

  if (!APPLY) {
    console.log('\nĐây là bản CHẠY THỬ. Chạy lại với --apply để sửa thật.');
    process.exit(0);
  }

  // Write the rollback file BEFORE touching anything. Without it there is no way back to the
  // old dates, and this rewrites over a thousand rows of real bookkeeping.
  const fs = require('fs');
  const backup = `scripts/backup-kv-dates-${Date.now()}.json`;
  fs.writeFileSync(
    backup,
    JSON.stringify(
      fixes.map((f) => ({
        collection: f.collection,
        id: f.ref.id,
        code: f.code,
        amount: f.amount,
        oldDate: f.from,
        newDate: f.to,
      })),
      null,
      2
    )
  );
  console.log(`\nĐã sao lưu ${fixes.length} bản ghi vào: ${backup}`);
  console.log('(Muốn quay lại ngày cũ: node scripts/restore-kv-dates.js <file>)');

  let done = 0;
  while (done < fixes.length) {
    const batch = db.batch();
    for (const f of fixes.slice(done, done + 400)) {
      batch.update(f.ref, { date: f.to, updatedAt: new Date() });
    }
    await batch.commit();
    done += 400;
  }
  console.log(`\nĐã sửa ${fixes.length} bản ghi.`);
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
