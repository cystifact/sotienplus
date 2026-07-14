import { z } from 'zod';
import { router, protectedProcedure, adminProcedure, requirePermission } from '../trpc';
import { getAdminDb } from '@/lib/firebase-admin';
import { fetchCashflowByDateRange } from '../services/kiotviet.service';
import { SOTIENPLUS_CUTOFF_DATE, isSupplierPaymentCashGroup } from '@/lib/kiotviet-sync-config';

// Throttle auto-sync per date range to avoid hammering KiotViet when the reports
// page is re-rendered. Key: "start|end", value: timestamp of last successful run.
const autoSyncLastRun = new Map<string, number>();
const AUTO_SYNC_TTL_MS = 5 * 60 * 1000; // 5 minutes

// Sentinel user for auto-sync attribution. The real creator is KiotViet, not the
// viewer who happened to trigger the sync.
const SYSTEM_USER_ID = 'kiotviet-auto-sync';
const SYSTEM_USER_NAME = 'KiotViet Auto-Sync';

export const reportsRouter = router({
  /**
   * Báo cáo thu chi theo tháng.
   */
  monthlySummary: protectedProcedure
    .use(requirePermission('reports', 'view'))
    .input(z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/), // e.g. '2026-01'
    }))
    .query(async ({ input }) => {
      const db = getAdminDb();
      const startDate = `${input.month}-01`;
      // End of month: use next month's 00 day trick
      const [year, month] = input.month.split('-').map(Number);
      const lastDay = new Date(year, month, 0).getDate();
      const endDate = `${input.month}-${String(lastDay).padStart(2, '0')}`;

      // Fire-and-forget KiotViet sync: returns current DB state immediately and
      // lets the sync run in the background so the next load sees fresh data.
      // Uses a system user for attribution (not the viewer). Errors are swallowed
      // inside maybeAutoSyncKiotViet.
      void maybeAutoSyncKiotViet(db, startDate, endDate, SYSTEM_USER_ID, SYSTEM_USER_NAME);

      // Query cash_records (income)
      const incomeSnap = await db.collection('cash_records')
        .where('date', '>=', startDate)
        .where('date', '<=', endDate)
        .get();

      let incomeTotal = 0;
      let incomeCount = 0;
      for (const doc of incomeSnap.docs) {
        const data = doc.data();
        if (data.isActive === false) continue;
        incomeTotal += data.amount || 0;
        incomeCount++;
      }

      // Query expense_records (expenses)
      const expenseSnap = await db.collection('expense_records')
        .where('date', '>=', startDate)
        .where('date', '<=', endDate)
        .get();

      // Separate "Gia Đình" expenses from business expenses
      const PERSONAL_CATEGORY = 'Gia Đình';

      let businessExpenseTotal = 0;
      let businessExpenseCount = 0;
      let personalExpenseTotal = 0;
      let personalExpenseCount = 0;
      const byCategory: Record<string, { amount: number; count: number }> = {};
      const personalByCategory: Record<string, { amount: number; count: number }> = {};

      for (const doc of expenseSnap.docs) {
        const data = doc.data();
        if (data.isActive === false) continue;
        const amount = data.amount || 0;
        const typeName = data.expenseTypeName || 'Không phân loại';
        const isPersonal = typeName.toLowerCase() === PERSONAL_CATEGORY.toLowerCase();

        if (isPersonal) {
          personalExpenseTotal += amount;
          personalExpenseCount++;
          if (!personalByCategory[typeName]) personalByCategory[typeName] = { amount: 0, count: 0 };
          personalByCategory[typeName].amount += amount;
          personalByCategory[typeName].count++;
        } else {
          businessExpenseTotal += amount;
          businessExpenseCount++;
          if (!byCategory[typeName]) byCategory[typeName] = { amount: 0, count: 0 };
          byCategory[typeName].amount += amount;
          byCategory[typeName].count++;
        }
      }

      // Sort by amount descending
      const categorySummary = Object.entries(byCategory)
        .map(([name, { amount, count }]) => ({ name, amount, count }))
        .sort((a, b) => b.amount - a.amount);

      const personalSummary = Object.entries(personalByCategory)
        .map(([name, { amount, count }]) => ({ name, amount, count }))
        .sort((a, b) => b.amount - a.amount);

      return {
        month: input.month,
        income: { total: incomeTotal, count: incomeCount },
        expenses: {
          total: businessExpenseTotal,
          count: businessExpenseCount,
          byCategory: categorySummary,
        },
        personalExpenses: {
          total: personalExpenseTotal,
          count: personalExpenseCount,
          byCategory: personalSummary,
        },
        net: incomeTotal - businessExpenseTotal,
      };
    }),

  /**
   * Chi tiết phiếu chi theo tháng, grouped by category.
   */
  expenseDetail: protectedProcedure
    .use(requirePermission('reports', 'view'))
    .input(z.object({
      month: z.string().regex(/^\d{4}-\d{2}$/),
      category: z.string().optional(), // filter specific category
    }))
    .query(async ({ input }) => {
      const db = getAdminDb();
      const [year, month] = input.month.split('-').map(Number);
      const startDate = `${input.month}-01`;
      const lastDay = new Date(year, month, 0).getDate();
      const endDate = `${input.month}-${String(lastDay).padStart(2, '0')}`;

      // Fire-and-forget: don't block the query (see monthlySummary for rationale).
      void maybeAutoSyncKiotViet(db, startDate, endDate, SYSTEM_USER_ID, SYSTEM_USER_NAME);

      const snap = await db.collection('expense_records')
        .where('date', '>=', startDate)
        .where('date', '<=', endDate)
        .get();

      const groups: Record<string, { total: number; entries: any[] }> = {};

      // When drilling into a single category, group entries by note instead of
      // category (there's only one category at this point, so grouping by it
      // again would be a no-op) — this keeps long lists (e.g. "Gia Đình") readable.
      const groupByNote = !!input.category;

      for (const doc of snap.docs) {
        const data = doc.data();
        if (data.isActive === false) continue;
        const typeName = data.expenseTypeName || 'Không phân loại';
        if (input.category && typeName.toLowerCase() !== input.category.toLowerCase()) continue;

        const groupKey = groupByNote ? (data.notes || 'Không có ghi chú') : typeName;

        if (!groups[groupKey]) groups[groupKey] = { total: 0, entries: [] };
        groups[groupKey].total += data.amount || 0;
        groups[groupKey].entries.push({
          id: doc.id,
          date: data.date,
          amount: data.amount || 0,
          notes: data.notes || '',
          expenseTypeName: typeName,
        });
      }

      // Sort entries within each group by date
      for (const g of Object.values(groups)) {
        g.entries.sort((a: any, b: any) => a.date.localeCompare(b.date));
      }

      // Sort groups by total descending
      const result = Object.entries(groups)
        .map(([category, { total, entries }]) => ({ category, total, entries }))
        .sort((a, b) => b.total - a.total);

      return { groups: result };
    }),

  /**
   * Tổng quan theo năm — summary mỗi tháng.
   */
  yearlyOverview: protectedProcedure
    .use(requirePermission('reports', 'view'))
    .input(z.object({
      year: z.number().min(2020).max(2030),
    }))
    .query(async ({ input }) => {
      const db = getAdminDb();
      const startDate = `${input.year}-01-01`;
      const endDate = `${input.year}-12-31`;

      // Fetch all records for the year in 2 queries
      const [incomeSnap, expenseSnap] = await Promise.all([
        db.collection('cash_records')
          .where('date', '>=', startDate)
          .where('date', '<=', endDate)
          .get(),
        db.collection('expense_records')
          .where('date', '>=', startDate)
          .where('date', '<=', endDate)
          .get(),
      ]);

      // Aggregate by month
      const months: Record<string, { income: number; expenses: number; incomeCount: number; expenseCount: number }> = {};
      for (let m = 1; m <= 12; m++) {
        const key = `${input.year}-${String(m).padStart(2, '0')}`;
        months[key] = { income: 0, expenses: 0, incomeCount: 0, expenseCount: 0 };
      }

      for (const doc of incomeSnap.docs) {
        const data = doc.data();
        if (data.isActive === false) continue;
        const monthKey = (data.date || '').substring(0, 7); // 'YYYY-MM'
        if (months[monthKey]) {
          months[monthKey].income += data.amount || 0;
          months[monthKey].incomeCount++;
        }
      }

      for (const doc of expenseSnap.docs) {
        const data = doc.data();
        if (data.isActive === false) continue;
        const monthKey = (data.date || '').substring(0, 7);
        if (months[monthKey]) {
          months[monthKey].expenses += data.amount || 0;
          months[monthKey].expenseCount++;
        }
      }

      return {
        year: input.year,
        months: Object.entries(months).map(([month, data]) => ({
          month,
          ...data,
          net: data.income - data.expenses,
        })),
      };
    }),

  /**
   * Import dữ liệu lịch sử từ KiotViet vào Firestore.
   * Admin only. Import theo từng tháng để tránh timeout.
   */
  importFromKiotViet: adminProcedure
    .input(z.object({
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }))
    .mutation(async ({ ctx, input }) => {
      const db = getAdminDb();
      const result = await syncKiotVietRange(
        db,
        input.startDate,
        input.endDate,
        ctx.userData!.id,
        ctx.userData!.displayName,
      );
      // Invalidate throttle cache so next report load sees fresh state immediately.
      autoSyncLastRun.clear();
      return result;
    }),

  /**
   * One-time cleanup for records mistakenly imported from KiotViet for dates
   * on/after the SoTienPlus cutoff. Soft-deletes:
   *   - ALL KV-sourced cash_records (income) dated >= cutoff
   *   - KV-sourced expense_records dated >= cutoff whose expenseTypeName is NOT
   *     a supplier payment (Tiền trả NCC, Trả tiền hàng NCC, ...)
   * These duplicate records that the user entered manually in SoTienPlus.
   * Admin only.
   */
  cleanupPostCutoffKvImports: adminProcedure
    .mutation(async ({ ctx }) => {
      const db = getAdminDb();
      const now = new Date();

      // Query KV-sourced docs by importSource only, then filter by date in memory.
      // Avoids needing a Firestore composite index on (importSource, date).
      const [incomeSnap, expenseSnap] = await Promise.all([
        db.collection('cash_records').where('importSource', '==', 'kiotviet').get(),
        db.collection('expense_records').where('importSource', '==', 'kiotviet').get(),
      ]);

      const incomeRefs: FirebaseFirestore.DocumentReference[] = [];
      for (const doc of incomeSnap.docs) {
        const d = doc.data();
        if (d.isActive === false) continue;
        if (!d.date || d.date < SOTIENPLUS_CUTOFF_DATE) continue;
        incomeRefs.push(doc.ref);
      }

      const expenseRefs: FirebaseFirestore.DocumentReference[] = [];
      let keptNcc = 0;
      for (const doc of expenseSnap.docs) {
        const d = doc.data();
        if (d.isActive === false) continue;
        if (!d.date || d.date < SOTIENPLUS_CUTOFF_DATE) continue;
        if (isSupplierPaymentCashGroup(d.expenseTypeName)) {
          keptNcc++;
          continue;
        }
        expenseRefs.push(doc.ref);
      }

      const commitSoftDeletes = async (refs: FirebaseFirestore.DocumentReference[]) => {
        for (let i = 0; i < refs.length; i += 500) {
          const batch = db.batch();
          for (const ref of refs.slice(i, i + 500)) {
            batch.update(ref, {
              isActive: false,
              updatedAt: now,
              cleanupReason: 'post-cutoff non-NCC KiotViet import',
              cleanupBy: ctx.userData!.id,
            });
          }
          await batch.commit();
        }
      };
      await commitSoftDeletes(incomeRefs);
      await commitSoftDeletes(expenseRefs);

      // Invalidate throttle so next report load runs a fresh sync.
      autoSyncLastRun.clear();

      return {
        deletedIncome: incomeRefs.length,
        deletedExpenses: expenseRefs.length,
        keptSupplierPayments: keptNcc,
        cutoff: SOTIENPLUS_CUTOFF_DATE,
      };
    }),
});

/**
 * Import/sync KiotViet cashflow into Firestore for a date range.
 * Idempotent via 2-layer dedup (kiotVietCashflowCode + date|amount|name/notes).
 * Returns the counts from the latest run.
 */
export async function syncKiotVietRange(
  db: FirebaseFirestore.Firestore,
  startDate: string,
  endDate: string,
  userId: string,
  userName: string,
): Promise<{
  importedIncome: number;
  importedExpenses: number;
  updatedIncome: number;
  updatedExpenses: number;
  deletedIncome: number;
  deletedExpenses: number;
  skippedDuplicates: number;
  totalFetched: { receipts: number; payments: number };
}> {
  const now = new Date();

  // Split date range into monthly chunks to avoid API timeout
  const monthChunks: { start: string; end: string }[] = [];
  {
    const startParts = startDate.split('-').map(Number);
    const endParts = endDate.split('-').map(Number);
    let y = startParts[0], m = startParts[1];
    while (y < endParts[0] || (y === endParts[0] && m <= endParts[1])) {
      const chunkStart = y === startParts[0] && m === startParts[1]
        ? startDate
        : `${y}-${String(m).padStart(2, '0')}-01`;
      const lastDay = new Date(y, m, 0).getDate();
      const chunkEnd = y === endParts[0] && m === endParts[1]
        ? endDate
        : `${y}-${String(m).padStart(2, '0')}-${lastDay}`;
      monthChunks.push({ start: chunkStart, end: chunkEnd });
      m++;
      if (m > 12) { m = 1; y++; }
    }
  }

  const rawReceipts: any[] = [];
  const rawPayments: any[] = [];
  for (const chunk of monthChunks) {
    const [r, p] = await Promise.all([
      fetchCashflowByDateRange(chunk.start, chunk.end, true),
      fetchCashflowByDateRange(chunk.start, chunk.end, false),
    ]);
    rawReceipts.push(...r);
    rawPayments.push(...p);
  }

  // Apply SoTienPlus cutoff filter for the processing loops:
  //   - Receipts: pre-cutoff only (post-cutoff income comes from SoTienPlus).
  //   - Payments: pre-cutoff → all; post-cutoff → only supplier payments (Chi Trả NCC).
  // This prevents duplicates of records the user entered manually in SoTienPlus.
  const receipts = rawReceipts.filter((entry) => {
    const d = parseKiotVietDate(entry.transDate);
    return !!d && d < SOTIENPLUS_CUTOFF_DATE;
  });
  const payments = rawPayments.filter((entry) => {
    const d = parseKiotVietDate(entry.transDate);
    if (!d) return false;
    if (d < SOTIENPLUS_CUTOFF_DATE) return true;
    return isSupplierPaymentCashGroup(entry.cashGroup);
  });

  // Raw seen-code sets (pre-filter) — used for soft-delete decisions so that a
  // KV entry whose date was moved INTO post-cutoff isn't mistaken for a deletion
  // and doesn't cause its pre-cutoff Firestore doc to be wrongly soft-deleted.
  // Soft-delete only kicks in if a code truly no longer appears anywhere in KV.
  const rawSeenReceiptCodes = new Set<string>();
  for (const e of rawReceipts) if (e.code) rawSeenReceiptCodes.add(e.code);
  const rawSeenPaymentCodes = new Set<string>();
  for (const e of rawPayments) if (e.code) rawSeenPaymentCodes.add(e.code);

  // Load all existing records in range. We need full docs (not .select) so we can
  // diff fields and update when KV entries were edited.
  const [existingIncomeSnap, existingExpenseSnap] = await Promise.all([
    db.collection('cash_records')
      .where('date', '>=', startDate)
      .where('date', '<=', endDate)
      .get(),
    db.collection('expense_records')
      .where('date', '>=', startDate)
      .where('date', '<=', endDate)
      .get(),
  ]);

  // KV-sourced docs in range, keyed by cashflow code — used for update + soft-delete.
  type ExistingDoc = { ref: FirebaseFirestore.DocumentReference; data: any };
  const existingKvIncomeByCode = new Map<string, ExistingDoc>();
  const existingKvExpenseByCode = new Map<string, ExistingDoc>();

  // Fingerprints from MANUALLY entered (non-KV) docs — dedupe layer for new inserts.
  const existingIncomeFingerprints = new Set<string>();
  const existingExpenseFingerprints = new Set<string>();

  for (const doc of existingIncomeSnap.docs) {
    const d = doc.data();
    if (d.importSource === 'kiotviet' && d.kiotVietCashflowCode) {
      // Only manage (update / soft-delete) pre-cutoff KV income. Post-cutoff
      // income docs are owned by the SoTienPlus user workflow — sync leaves them
      // alone even if they happen to have a kiotVietCashflowCode.
      if (d.date && d.date < SOTIENPLUS_CUTOFF_DATE) {
        existingKvIncomeByCode.set(d.kiotVietCashflowCode, { ref: doc.ref, data: d });
      }
    } else if (d.date && d.amount && d.customerName) {
      existingIncomeFingerprints.add(`${d.date}|${d.amount}|${d.customerName.trim().toLowerCase()}`);
    }
  }
  for (const doc of existingExpenseSnap.docs) {
    const d = doc.data();
    if (d.importSource === 'kiotviet' && d.kiotVietCashflowCode) {
      // Manage if pre-cutoff (historical) OR a supplier payment (KV-only category).
      const isPreCutoff = d.date && d.date < SOTIENPLUS_CUTOFF_DATE;
      const isSupplierPayment = isSupplierPaymentCashGroup(d.expenseTypeName);
      if (isPreCutoff || isSupplierPayment) {
        existingKvExpenseByCode.set(d.kiotVietCashflowCode, { ref: doc.ref, data: d });
      }
    } else if (d.date && d.amount) {
      const notes = (d.notes || '').trim().toLowerCase();
      existingExpenseFingerprints.add(`${d.date}|${d.amount}|${notes}`);
    }
  }

  // Global KV code set (across ALL dates) — prevents re-inserting a code that
  // exists in a doc whose date was moved outside the current range.
  const globalKvCodes = new Set<string>();
  const loadGlobalKvCodes = async (collection: string) => {
    const snap = await db.collection(collection)
      .where('importSource', '==', 'kiotviet')
      .select('kiotVietCashflowCode')
      .get();
    for (const doc of snap.docs) {
      const code = doc.data().kiotVietCashflowCode;
      if (code) globalKvCodes.add(code);
    }
  };
  await Promise.all([loadGlobalKvCodes('cash_records'), loadGlobalKvCodes('expense_records')]);

  // --- Process receipts: insert new / update changed ---
  let importedIncome = 0;
  let updatedIncome = 0;
  let skippedIncome = 0;
  const incomeDocs: any[] = [];
  const incomeUpdates: { ref: FirebaseFirestore.DocumentReference; data: any }[] = [];

  for (const entry of receipts) {
    const code = entry.code;
    if (!code) continue;

    const entryDate = parseKiotVietDate(entry.transDate);
    if (!entryDate) continue;

    const amount = entry.amount || 0;
    const customerName = entry.partnerName || '';
    const resolvedCustomer = customerName || 'Không rõ';
    const entryNotes = entry.description || '';

    const existing = existingKvIncomeByCode.get(code);
    if (existing) {
      const d = existing.data;
      const changed =
        d.date !== entryDate ||
        d.amount !== amount ||
        (d.customerName || '') !== resolvedCustomer ||
        (d.notes || '') !== entryNotes ||
        d.isActive === false;
      if (changed) {
        incomeUpdates.push({
          ref: existing.ref,
          data: {
            date: entryDate,
            amount,
            customerName: resolvedCustomer,
            notes: entryNotes,
            isActive: true,
            updatedAt: now,
          },
        });
      }
      continue;
    }

    // Code exists in DB but the doc is OUTSIDE the current date range — typically
    // the user moved the entry's date in KiotViet. Find the orphan doc by code
    // and update it in place (including its date) instead of inserting a dup.
    if (globalKvCodes.has(code)) {
      const orphanSnap = await db.collection('cash_records')
        .where('kiotVietCashflowCode', '==', code)
        .limit(1)
        .get();
      if (!orphanSnap.empty) {
        const orphanRef = orphanSnap.docs[0].ref;
        incomeUpdates.push({
          ref: orphanRef,
          data: {
            date: entryDate,
            amount,
            customerName: resolvedCustomer,
            notes: entryNotes,
            isActive: true,
            updatedAt: now,
          },
        });
        continue;
      }
      // Code in set but no doc found (shouldn't happen) — fall through to insert.
    }

    // Fingerprint dedup against manually entered records.
    const fp = `${entryDate}|${amount}|${customerName.trim().toLowerCase()}`;
    if (existingIncomeFingerprints.has(fp)) { skippedIncome++; continue; }

    globalKvCodes.add(code);

    incomeDocs.push({
      date: entryDate,
      customerName: resolvedCustomer,
      amount,
      collectorId: null,
      collectorName: 'KiotViet Import',
      notes: entryNotes,
      checkActualReceived: true,
      checkKiotVietEntered: true,
      rpaStatus: null,
      importSource: 'kiotviet',
      importedFromKiotViet: true,
      kiotVietCashflowCode: code,
      isActive: true,
      createdAt: now,
      createdBy: userId,
      createdByName: userName,
      updatedAt: now,
    });
  }

  // --- Process payments ---
  let importedExpenses = 0;
  let updatedExpenses = 0;
  let skippedExpenses = 0;
  const expenseDocs: any[] = [];
  const expenseUpdates: { ref: FirebaseFirestore.DocumentReference; data: any }[] = [];
  const newExpenseTypes = new Set<string>();

  for (const entry of payments) {
    const code = entry.code;
    if (!code) continue;

    const entryDate = parseKiotVietDate(entry.transDate);
    if (!entryDate) continue;

    const amount = Math.abs(entry.amount || 0);
    const entryNotes = entry.description || '';
    const notesLower = entryNotes.trim().toLowerCase();
    const typeName = entry.cashGroup || entry.description || 'KiotViet Import';

    const existing = existingKvExpenseByCode.get(code);
    if (existing) {
      const d = existing.data;
      const changed =
        d.date !== entryDate ||
        d.amount !== amount ||
        (d.expenseTypeName || '') !== typeName ||
        (d.notes || '') !== entryNotes ||
        d.isActive === false;
      if (changed) {
        expenseUpdates.push({
          ref: existing.ref,
          data: {
            date: entryDate,
            amount,
            expenseTypeName: typeName,
            notes: entryNotes,
            isActive: true,
            updatedAt: now,
          },
        });
        newExpenseTypes.add(typeName);
      }
      continue;
    }

    // Out-of-range orphan: KV entry's date was moved. Update in place.
    if (globalKvCodes.has(code)) {
      const orphanSnap = await db.collection('expense_records')
        .where('kiotVietCashflowCode', '==', code)
        .limit(1)
        .get();
      if (!orphanSnap.empty) {
        const orphanRef = orphanSnap.docs[0].ref;
        expenseUpdates.push({
          ref: orphanRef,
          data: {
            date: entryDate,
            amount,
            expenseTypeName: typeName,
            notes: entryNotes,
            isActive: true,
            updatedAt: now,
          },
        });
        newExpenseTypes.add(typeName);
        continue;
      }
    }

    const fp = `${entryDate}|${amount}|${notesLower}`;
    if (existingExpenseFingerprints.has(fp)) { skippedExpenses++; continue; }

    globalKvCodes.add(code);

    expenseDocs.push({
      date: entryDate,
      expenseTypeName: typeName,
      amount,
      notes: entryNotes,
      checkActualPaid: true,
      checkKiotVietEntered: true,
      rpaStatus: null,
      importedFromExcel: true, // Reuse existing flag to skip RPA
      importSource: 'kiotviet',
      kiotVietCashflowCode: code,
      isActive: true,
      createdAt: now,
      createdBy: userId,
      createdByName: userName,
      updatedAt: now,
    });

    newExpenseTypes.add(typeName);
  }

  // --- Soft-delete: KV docs in range whose code is no longer returned by KV ---
  let deletedIncome = 0;
  let deletedExpenses = 0;
  const incomeDeletes: FirebaseFirestore.DocumentReference[] = [];
  const expenseDeletes: FirebaseFirestore.DocumentReference[] = [];

  // Use the RAW seen sets (pre-cutoff filter) so a date-moved entry isn't mistaken
  // for a deletion. If a code still appears anywhere in the KV response, we leave
  // the existing Firestore doc alone — update/insert logic handles the rest.
  for (const [code, existing] of existingKvIncomeByCode) {
    if (rawSeenReceiptCodes.has(code)) continue;
    if (existing.data.isActive === false) continue;
    incomeDeletes.push(existing.ref);
  }
  for (const [code, existing] of existingKvExpenseByCode) {
    if (rawSeenPaymentCodes.has(code)) continue;
    if (existing.data.isActive === false) continue;
    expenseDeletes.push(existing.ref);
  }

  // Auto-create missing expense types
  if (newExpenseTypes.size > 0) {
    const existingTypesSnap = await db.collection('expense_types').get();
    const existingTypeNames = new Set(existingTypesSnap.docs.map(d => d.data().name));
    for (const typeName of newExpenseTypes) {
      if (!existingTypeNames.has(typeName)) {
        await db.collection('expense_types').add({
          name: typeName,
          sortOrder: 999,
          isActive: true,
          createdAt: now,
          updatedAt: now,
          createdBy: userId,
        });
      }
    }
  }

  // Batch write: inserts, updates, soft-deletes. Firestore batches max 500 ops.
  const commitBatches = async (
    ops: Array<{ type: 'set' | 'update'; ref: FirebaseFirestore.DocumentReference; data: any }>,
  ) => {
    for (let i = 0; i < ops.length; i += 500) {
      const batch = db.batch();
      for (const op of ops.slice(i, i + 500)) {
        if (op.type === 'set') batch.set(op.ref, op.data);
        else batch.update(op.ref, op.data);
      }
      await batch.commit();
    }
  };

  const incomeOps: Array<{ type: 'set' | 'update'; ref: FirebaseFirestore.DocumentReference; data: any }> = [
    ...incomeDocs.map(d => ({ type: 'set' as const, ref: db.collection('cash_records').doc(), data: d })),
    ...incomeUpdates.map(u => ({ type: 'update' as const, ref: u.ref, data: u.data })),
    ...incomeDeletes.map(ref => ({ type: 'update' as const, ref, data: { isActive: false, updatedAt: now } })),
  ];
  const expenseOps: Array<{ type: 'set' | 'update'; ref: FirebaseFirestore.DocumentReference; data: any }> = [
    ...expenseDocs.map(d => ({ type: 'set' as const, ref: db.collection('expense_records').doc(), data: d })),
    ...expenseUpdates.map(u => ({ type: 'update' as const, ref: u.ref, data: u.data })),
    ...expenseDeletes.map(ref => ({ type: 'update' as const, ref, data: { isActive: false, updatedAt: now } })),
  ];

  await commitBatches(incomeOps);
  await commitBatches(expenseOps);

  importedIncome = incomeDocs.length;
  importedExpenses = expenseDocs.length;
  updatedIncome = incomeUpdates.length;
  updatedExpenses = expenseUpdates.length;
  deletedIncome = incomeDeletes.length;
  deletedExpenses = expenseDeletes.length;

  return {
    importedIncome,
    importedExpenses,
    updatedIncome,
    updatedExpenses,
    deletedIncome,
    deletedExpenses,
    skippedDuplicates: skippedIncome + skippedExpenses,
    totalFetched: { receipts: receipts.length, payments: payments.length },
  };
}

/**
 * Throttled wrapper for report auto-sync. Runs syncKiotVietRange at most once per
 * date range per AUTO_SYNC_TTL_MS. Swallows errors so report never fails if KV is down.
 */
async function maybeAutoSyncKiotViet(
  db: FirebaseFirestore.Firestore,
  startDate: string,
  endDate: string,
  userId: string,
  userName: string,
): Promise<void> {
  const key = `${startDate}|${endDate}`;
  const last = autoSyncLastRun.get(key) || 0;
  if (Date.now() - last < AUTO_SYNC_TTL_MS) return;
  // Optimistically set the timestamp so parallel requests don't all run the sync.
  autoSyncLastRun.set(key, Date.now());
  try {
    await syncKiotVietRange(db, startDate, endDate, userId, userName);
  } catch (err) {
    console.error('[reports.maybeAutoSyncKiotViet] sync failed:', err);
    // Roll back so the next request can retry.
    autoSyncLastRun.delete(key);
  }
}

/**
 * Parse a KiotViet date string to 'YYYY-MM-DD'.
 *
 * KiotViet sends local Vietnam time with no timezone marker ("2026-03-04T17:07:57.4470000").
 * The previous version fed that to `new Date()` — which, on a UTC server, reads it as 17:07 UTC —
 * and then shifted it into Asia/Ho_Chi_Minh, adding a further 7 hours. Anything from 17:00 onwards
 * rolled over into the next day, so evening payments were filed a day late.
 *
 * The string already carries the right calendar day, so take it as written.
 */
function parseKiotVietDate(dateStr: string | undefined | null): string | null {
  if (!dateStr) return null;

  const literal = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr);
  if (literal) return `${literal[1]}-${literal[2]}-${literal[3]}`;

  // Fallback for any other shape (e.g. "04/03/2026"): interpret in Vietnam time.
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return null;
    return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  } catch {
    return null;
  }
}
