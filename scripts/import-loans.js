/**
 * One-off import: seed the `loans` collection from the bank's current-balance export,
 * and the `loan_transactions` collection from the manually-kept disbursement/repayment log.
 *
 * The `loans` snapshot file is the authoritative current balance (it comes straight from the
 * bank) — this script does NOT recompute balances from the messy manual history log. History
 * rows are imported purely as an audit trail (source: 'import'); going forward, new transactions
 * entered through the app's UI are what actually move each loan's currentBalance.
 *
 * Usage:
 *   node scripts/import-loans.js <path-to-danh-sach-du-no.xlsx> <path-to-lich-su-giai-ngan.xlsx>
 *
 * Idempotent: loans are upserted by contractCode (doc id); historical transactions use a
 * deterministic id (`import-<row index>`) so re-running the script does not duplicate them.
 *
 * Requires: sotienplus-service-account-key.json in project root (same as scripts/seed-admin.js).
 */
const admin = require('firebase-admin');
const path = require('path');
const XLSX = require('xlsx');

const SERVICE_ACCOUNT_PATH = path.join(__dirname, '..', 'sotienplus-service-account-key.json');
const ACCOUNT_NUMBER = '860011211462';

const loansFile = process.argv[2];
const historyFile = process.argv[3];

if (!loansFile || !historyFile) {
  console.error('Usage: node scripts/import-loans.js <danh-sach-du-no.xlsx> <lich-su-giai-ngan.xlsx>');
  process.exit(1);
}

function excelDateToISO(serial) {
  const d = XLSX.SSF.parse_date_code(serial);
  return `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
}

function viDateToISO(str) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(str).trim());
  if (!m) return null;
  const [, d, mo, y] = m;
  return `${y}-${mo.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

function parseLoans(filePath) {
  const wb = XLSX.readFile(filePath);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

  const loans = [];
  for (const row of rows) {
    const [stt, contractCode, balance, dueDateStr] = row;
    if (!contractCode || typeof balance !== 'number') continue;
    if (!/^\d+$/.test(String(contractCode).trim())) continue; // skip header/total rows
    const nextDueDate = viDateToISO(dueDateStr);
    if (!nextDueDate) continue;
    loans.push({
      contractCode: String(contractCode).trim(),
      currentBalance: balance,
      nextDueDate,
    });
  }
  return loans;
}

function parseHistory(filePath, loans) {
  const wb = XLSX.readFile(filePath);
  const ws = wb.Sheets[wb.SheetNames[0]];
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: '' });

  const byLoanSuffix = new Map();
  for (const l of loans) {
    const suffix = l.contractCode.slice(-6);
    if (byLoanSuffix.has(suffix)) {
      console.warn(`WARNING: contract suffix ${suffix} is shared by ${byLoanSuffix.get(suffix)} and ${l.contractCode} — "Mã khoản vay" matching may pick the wrong loan.`);
    }
    byLoanSuffix.set(suffix, l.contractCode);
  }
  const findLoanBySuffix = (code) => {
    const suffix = String(code).trim().padStart(6, '0').slice(-6);
    return byLoanSuffix.get(suffix) || null;
  };

  const transactions = [];
  let lastDate = null;
  let rowIndex = 0;

  for (const row of rows.slice(1)) { // skip header
    const [dateCell, ten, nh, stk, sotien, maKhoanVay] = row;
    const hasAnything = [dateCell, ten, nh, stk, sotien, maKhoanVay].some((c) => c !== '' && c != null);
    if (!hasAnything) continue;

    if (typeof dateCell === 'number') {
      lastDate = excelDateToISO(dateCell);
    }
    if (!lastDate) continue; // no date context yet — can't place this row on a timeline
    if (typeof sotien !== 'number' || sotien === 0) continue;

    const name = String(ten || '').trim();
    const isRepayment = /^trả dư nợ$/i.test(name) || sotien < 0;
    const type = isRepayment ? 'repayment' : 'disbursement';
    const amount = Math.abs(sotien);
    const loanId = maKhoanVay ? findLoanBySuffix(maKhoanVay) : null;
    const counterpartyName = !isRepayment && name && !/^giải ngân$/i.test(name) ? name : null;

    transactions.push({
      id: `import-${rowIndex}`,
      loanId,
      date: lastDate,
      type,
      amount,
      counterpartyName,
      bankName: nh || null,
      accountNumber: stk ? String(stk) : null,
      notes: !counterpartyName && !isRepayment ? 'Giải ngân' : null,
    });
    rowIndex++;
  }
  return transactions;
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');

  const loans = parseLoans(loansFile);
  const transactions = parseHistory(historyFile, loans);

  console.log(`Parsed ${loans.length} loans, ${transactions.length} historical transactions.`);

  if (dryRun) {
    console.log('\n--- Loans ---');
    console.table(loans);
    console.log('\n--- Transactions ---');
    console.table(transactions);
    return;
  }

  const serviceAccount = require(SERVICE_ACCOUNT_PATH);
  admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
  const db = admin.firestore();

  const now = admin.firestore.FieldValue.serverTimestamp();
  const SYSTEM_UID = 'import-script';

  let batch = db.batch();
  let ops = 0;
  const flush = async () => {
    if (ops > 0) await batch.commit();
    batch = db.batch();
    ops = 0;
  };

  for (const loan of loans) {
    const ref = db.collection('loans').doc(loan.contractCode);
    batch.set(ref, {
      contractCode: loan.contractCode,
      accountNumber: ACCOUNT_NUMBER,
      currentBalance: loan.currentBalance,
      nextDueDate: loan.nextDueDate,
      startDate: null,
      termMonths: null,
      interestRatePercent: null,
      notes: null,
      isActive: true,
      createdBy: SYSTEM_UID,
      updatedBy: SYSTEM_UID,
      createdAt: now,
      updatedAt: now,
    }, { merge: false });
    ops++;
    if (ops >= 400) await flush();
  }
  await flush();
  console.log(`Upserted ${loans.length} loans.`);

  let unlinked = 0;
  for (const tx of transactions) {
    if (!tx.loanId) unlinked++;
    const ref = db.collection('loan_transactions').doc(tx.id);
    batch.set(ref, {
      loanId: tx.loanId,
      date: tx.date,
      type: tx.type,
      amount: tx.amount,
      counterpartyName: tx.counterpartyName,
      bankName: tx.bankName,
      accountNumber: tx.accountNumber,
      notes: tx.notes,
      source: 'import',
      isActive: true,
      createdBy: SYSTEM_UID,
      createdByName: 'Nhập từ Excel',
      createdAt: now,
      updatedAt: now,
    }, { merge: false });
    ops++;
    if (ops >= 400) await flush();
  }
  await flush();
  console.log(`Upserted ${transactions.length} historical transactions (${unlinked} not linked to a specific loan).`);

  process.exit(0);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Import failed:', err);
    process.exit(1);
  });
}

module.exports = { parseLoans, parseHistory };
