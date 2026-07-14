/**
 * Put back the dates recorded in a backup file written by fix-kv-import-dates.js.
 *
 *   node scripts/restore-kv-dates.js scripts/backup-kv-dates-1234567890.json
 *
 * Restores `oldDate` onto every record listed. Use only if the repair turned out to be wrong —
 * afterwards the data is back to being a day late, so the KiotViet sync must stay off.
 */
const fs = require('fs');
const admin = require('firebase-admin');

const file = process.argv[2];
if (!file) {
  console.error('Thiếu tên file sao lưu.\n  node scripts/restore-kv-dates.js <file.json>');
  process.exit(1);
}

admin.initializeApp({
  credential: admin.credential.cert(require('../sotienplus-service-account-key.json')),
});
const db = admin.firestore();

async function main() {
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(`Khôi phục ${rows.length} bản ghi về ngày cũ...`);

  let done = 0;
  while (done < rows.length) {
    const batch = db.batch();
    for (const r of rows.slice(done, done + 400)) {
      batch.update(db.collection(r.collection).doc(r.id), {
        date: r.oldDate,
        updatedAt: new Date(),
      });
    }
    await batch.commit();
    done += 400;
    process.stdout.write(`\r  ${Math.min(done, rows.length)}/${rows.length}`);
  }

  console.log('\nXong.');
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
