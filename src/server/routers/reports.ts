import { z } from 'zod';
import { router, protectedProcedure, adminProcedure, requirePermission } from '../trpc';
import { getAdminDb } from '@/lib/firebase-admin';
import { fetchCashflowByDateRange } from '../services/kiotviet.service';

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

      const snap = await db.collection('expense_records')
        .where('date', '>=', startDate)
        .where('date', '<=', endDate)
        .get();

      const groups: Record<string, { total: number; entries: any[] }> = {};

      for (const doc of snap.docs) {
        const data = doc.data();
        if (data.isActive === false) continue;
        const typeName = data.expenseTypeName || 'Không phân loại';
        if (input.category && typeName.toLowerCase() !== input.category.toLowerCase()) continue;

        if (!groups[typeName]) groups[typeName] = { total: 0, entries: [] };
        groups[typeName].total += data.amount || 0;
        groups[typeName].entries.push({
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
      const now = new Date();

      // Fetch both receipts and payments
      const [receipts, payments] = await Promise.all([
        fetchCashflowByDateRange(input.startDate, input.endDate, true),
        fetchCashflowByDateRange(input.startDate, input.endDate, false),
      ]);

      // Dedup layer 1: existing KiotViet import codes
      const existingKvCodes = new Set<string>();

      const checkKvDedup = async (collection: string) => {
        const snap = await db.collection(collection)
          .where('importSource', '==', 'kiotviet')
          .select('kiotVietCashflowCode')
          .get();
        for (const doc of snap.docs) {
          const code = doc.data().kiotVietCashflowCode;
          if (code) existingKvCodes.add(code);
        }
      };

      await Promise.all([
        checkKvDedup('cash_records'),
        checkKvDedup('expense_records'),
      ]);

      // Dedup layer 2: match by date+amount+name against manually entered records
      // Build fingerprint sets from existing records in the date range
      const existingIncomeFingerprints = new Set<string>();
      const existingExpenseFingerprints = new Set<string>();

      const [existingIncome, existingExpenses] = await Promise.all([
        db.collection('cash_records')
          .where('date', '>=', input.startDate)
          .where('date', '<=', input.endDate)
          .select('date', 'amount', 'customerName')
          .get(),
        db.collection('expense_records')
          .where('date', '>=', input.startDate)
          .where('date', '<=', input.endDate)
          .select('date', 'amount', 'expenseTypeName', 'notes')
          .get(),
      ]);

      for (const doc of existingIncome.docs) {
        const d = doc.data();
        if (d.date && d.amount && d.customerName) {
          existingIncomeFingerprints.add(`${d.date}|${d.amount}|${d.customerName.trim().toLowerCase()}`);
        }
      }
      for (const doc of existingExpenses.docs) {
        const d = doc.data();
        if (d.date && d.amount) {
          // Match by date+amount+notes (description) since expenseTypeName may differ
          const notes = (d.notes || '').trim().toLowerCase();
          existingExpenseFingerprints.add(`${d.date}|${d.amount}|${notes}`);
        }
      }

      // Import receipts → cash_records
      let importedIncome = 0;
      let skippedIncome = 0;
      const incomeDocs: any[] = [];

      for (const entry of receipts) {
        const code = entry.code;
        if (!code || existingKvCodes.has(code)) { skippedIncome++; continue; }

        const entryDate = parseKiotVietDate(entry.transDate);
        if (!entryDate) continue;

        const amount = entry.amount || 0;
        const customerName = entry.partnerName || '';

        // Check fingerprint dedup against manually entered records
        const fp = `${entryDate}|${amount}|${customerName.trim().toLowerCase()}`;
        if (existingIncomeFingerprints.has(fp)) { skippedIncome++; continue; }

        existingKvCodes.add(code);

        incomeDocs.push({
          date: entryDate,
          customerName: customerName || 'Không rõ',
          amount,
          collectorId: null,
          collectorName: 'KiotViet Import',
          notes: entry.description || '',
          checkActualReceived: true,
          checkKiotVietEntered: true,
          rpaStatus: null,
          importSource: 'kiotviet',
          importedFromKiotViet: true,
          kiotVietCashflowCode: code,
          isActive: true,
          createdAt: now,
          createdBy: ctx.userData!.id,
          createdByName: ctx.userData!.displayName,
          updatedAt: now,
        });
      }

      // Import payments → expense_records
      let importedExpenses = 0;
      let skippedExpenses = 0;
      const expenseDocs: any[] = [];
      const newExpenseTypes = new Set<string>();

      for (const entry of payments) {
        const code = entry.code;
        if (!code || existingKvCodes.has(code)) { skippedExpenses++; continue; }

        const entryDate = parseKiotVietDate(entry.transDate);
        if (!entryDate) continue;

        const amount = Math.abs(entry.amount || 0);
        const notes = (entry.description || '').trim().toLowerCase();

        // Check fingerprint dedup against manually entered records
        const fp = `${entryDate}|${amount}|${notes}`;
        if (existingExpenseFingerprints.has(fp)) { skippedExpenses++; continue; }

        existingKvCodes.add(code);

        // cashGroup is the expense category in KiotViet API
        const typeName = entry.cashGroup || entry.description || 'KiotViet Import';

        expenseDocs.push({
          date: entryDate,
          expenseTypeName: typeName,
          amount,
          notes: entry.description || '',
          checkActualPaid: true,
          checkKiotVietEntered: true,
          rpaStatus: null,
          importedFromExcel: true, // Reuse existing flag to skip RPA
          importSource: 'kiotviet',
          kiotVietCashflowCode: code,
          isActive: true,
          createdAt: now,
          createdBy: ctx.userData!.id,
          createdByName: ctx.userData!.displayName,
          updatedAt: now,
        });

        newExpenseTypes.add(typeName);
      }

      // Auto-create missing expense types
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
            createdBy: ctx.userData!.id,
          });
        }
      }

      // Batch write income docs
      const allIncome = [...incomeDocs];
      for (let i = 0; i < allIncome.length; i += 500) {
        const batch = db.batch();
        const chunk = allIncome.slice(i, i + 500);
        for (const doc of chunk) {
          batch.set(db.collection('cash_records').doc(), doc);
        }
        await batch.commit();
        importedIncome += chunk.length;
      }

      // Batch write expense docs
      const allExpenses = [...expenseDocs];
      for (let i = 0; i < allExpenses.length; i += 500) {
        const batch = db.batch();
        const chunk = allExpenses.slice(i, i + 500);
        for (const doc of chunk) {
          batch.set(db.collection('expense_records').doc(), doc);
        }
        await batch.commit();
        importedExpenses += chunk.length;
      }

      return {
        importedIncome,
        importedExpenses,
        skippedDuplicates: skippedIncome + skippedExpenses,
        totalFetched: { receipts: receipts.length, payments: payments.length },
      };
    }),
});

/** Parse KiotViet date string to 'YYYY-MM-DD' format */
function parseKiotVietDate(dateStr: string | undefined | null): string | null {
  if (!dateStr) return null;
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return null;
    // Convert to Vietnam timezone
    const vn = new Date(d.toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    const year = vn.getFullYear();
    const month = String(vn.getMonth() + 1).padStart(2, '0');
    const day = String(vn.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  } catch {
    return null;
  }
}
