import { z } from 'zod';
import { router, protectedProcedure, requirePermission } from '../trpc';
import { getAdminDb } from '@/lib/firebase-admin';
import { TRPCError } from '@trpc/server';
import { FieldValue } from 'firebase-admin/firestore';
import { addMonthsISO } from '@/lib/utils';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày không hợp lệ').refine(
  (s) => !isNaN(new Date(s).getTime()),
  'Ngày không hợp lệ'
);

function serializeTimestamps<T extends Record<string, any>>(data: T) {
  return {
    ...data,
    createdAt: data.createdAt?.toDate?.()?.toISOString() || null,
    updatedAt: data.updatedAt?.toDate?.()?.toISOString() || null,
  };
}

export const loansRouter = router({
  list: protectedProcedure
    .use(requirePermission('loans', 'view'))
    .query(async () => {
      const db = getAdminDb();
      const snapshot = await db.collection('loans').orderBy('nextDueDate', 'asc').get();
      return snapshot.docs.map((doc) => ({
        id: doc.id,
        ...serializeTimestamps(doc.data()),
      }));
    }),

  get: protectedProcedure
    .use(requirePermission('loans', 'view'))
    .input(z.object({ id: z.string() }))
    .query(async ({ input }) => {
      const db = getAdminDb();
      const doc = await db.collection('loans').doc(input.id).get();
      if (!doc.exists) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Khoản vay không tồn tại' });
      }
      return { id: doc.id, ...serializeTimestamps(doc.data()!) };
    }),

  create: protectedProcedure
    .use(requirePermission('loans', 'create'))
    .input(
      z.object({
        contractCode: z.string().min(1).max(50),
        borrowerName: z.string().max(200).optional(),
        bankName: z.string().max(100).optional(),
        accountNumber: z.string().max(50).optional(),
        currentBalance: z.number().min(0),
        startDate: isoDate.optional(),
        termMonths: z.number().int().positive().max(600).optional(),
        interestRatePercent: z.number().min(0).max(100).optional(),
        nextDueDate: isoDate,
        notes: z.string().max(500).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getAdminDb();
      const docRef = db.collection('loans').doc(input.contractCode);
      const existing = await docRef.get();
      if (existing.exists) {
        throw new TRPCError({ code: 'CONFLICT', message: 'Mã hợp đồng này đã tồn tại' });
      }

      const now = FieldValue.serverTimestamp();
      await docRef.set({
        contractCode: input.contractCode,
        borrowerName: input.borrowerName || null,
        bankName: input.bankName || null,
        accountNumber: input.accountNumber || null,
        currentBalance: input.currentBalance,
        startDate: input.startDate || null,
        termMonths: input.termMonths || null,
        interestRatePercent: input.interestRatePercent ?? null,
        nextDueDate: input.nextDueDate,
        notes: input.notes || null,
        isActive: true,
        createdBy: ctx.userData!.id,
        updatedBy: ctx.userData!.id,
        createdAt: now,
        updatedAt: now,
      });

      return { id: docRef.id };
    }),

  update: protectedProcedure
    .use(requirePermission('loans', 'edit'))
    .input(
      z.object({
        id: z.string(),
        borrowerName: z.string().max(200).optional(),
        bankName: z.string().max(100).optional(),
        accountNumber: z.string().max(50).optional(),
        currentBalance: z.number().min(0).optional(),
        startDate: isoDate.optional(),
        termMonths: z.number().int().positive().max(600).optional(),
        interestRatePercent: z.number().min(0).max(100).optional(),
        nextDueDate: isoDate.optional(),
        notes: z.string().max(500).optional(),
        isActive: z.boolean().optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getAdminDb();
      const { id, ...updateData } = input;
      const docRef = db.collection('loans').doc(id);
      const doc = await docRef.get();
      if (!doc.exists) {
        throw new TRPCError({ code: 'NOT_FOUND', message: 'Khoản vay không tồn tại' });
      }

      const firestoreUpdate: Record<string, any> = {
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: ctx.userData!.id,
      };
      if (updateData.borrowerName !== undefined) firestoreUpdate.borrowerName = updateData.borrowerName || null;
      if (updateData.bankName !== undefined) firestoreUpdate.bankName = updateData.bankName || null;
      if (updateData.accountNumber !== undefined) firestoreUpdate.accountNumber = updateData.accountNumber || null;
      if (updateData.currentBalance !== undefined) firestoreUpdate.currentBalance = updateData.currentBalance;
      if (updateData.startDate !== undefined) firestoreUpdate.startDate = updateData.startDate || null;
      if (updateData.termMonths !== undefined) firestoreUpdate.termMonths = updateData.termMonths;
      if (updateData.interestRatePercent !== undefined) firestoreUpdate.interestRatePercent = updateData.interestRatePercent;
      if (updateData.nextDueDate !== undefined) firestoreUpdate.nextDueDate = updateData.nextDueDate;
      if (updateData.notes !== undefined) firestoreUpdate.notes = updateData.notes || null;
      if (updateData.isActive !== undefined) firestoreUpdate.isActive = updateData.isActive;

      await docRef.update(firestoreUpdate);
      return { success: true };
    }),

  renameContractCode: protectedProcedure
    .use(requirePermission('loans', 'edit'))
    .input(z.object({ id: z.string(), newContractCode: z.string().min(1).max(50) }))
    .mutation(async ({ ctx, input }) => {
      const newId = input.newContractCode.trim();
      if (newId === input.id) return { id: input.id };

      const db = getAdminDb();
      const oldRef = db.collection('loans').doc(input.id);
      const newRef = db.collection('loans').doc(newId);
      const now = FieldValue.serverTimestamp();

      await db.runTransaction(async (txn) => {
        const [oldDoc, newDocCheck, txSnapshot] = await Promise.all([
          txn.get(oldRef),
          txn.get(newRef),
          txn.get(db.collection('loan_transactions').where('loanId', '==', input.id)),
        ]);

        if (!oldDoc.exists) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Khoản vay không tồn tại' });
        }
        if (newDocCheck.exists) {
          throw new TRPCError({ code: 'CONFLICT', message: 'Mã hợp đồng này đã tồn tại' });
        }

        txn.set(newRef, {
          ...oldDoc.data(),
          contractCode: newId,
          updatedAt: now,
          updatedBy: ctx.userData!.id,
        });
        for (const txDoc of txSnapshot.docs) {
          txn.update(txDoc.ref, { loanId: newId, updatedAt: now });
        }
        txn.delete(oldRef);
      });

      return { id: newId };
    }),

  // Total ever disbursed = currentBalance + everything already repaid — this is what a
  // settled loan's "Dư nợ" figure should show instead of whatever balance happened to be
  // left when it was closed (which may just be one partial installment, not the full amount).
  getTotalRepaid: protectedProcedure
    .use(requirePermission('loans', 'view'))
    .input(z.object({ loanIds: z.array(z.string()).min(1).max(500) }))
    .query(async ({ input }) => {
      const db = getAdminDb();
      const totals: Record<string, number> = {};
      const chunkSize = 30; // Firestore 'in' query limit
      for (let i = 0; i < input.loanIds.length; i += chunkSize) {
        const chunk = input.loanIds.slice(i, i + chunkSize);
        const snapshot = await db.collection('loan_transactions').where('loanId', 'in', chunk).get();
        for (const doc of snapshot.docs) {
          const data = doc.data();
          if (data.type !== 'repayment' || data.isActive === false) continue;
          totals[data.loanId] = (totals[data.loanId] || 0) + (data.amount || 0);
        }
      }
      return totals;
    }),

  listTransactions: protectedProcedure
    .use(requirePermission('loans', 'view'))
    .input(z.object({ loanId: z.string() }))
    .query(async ({ input }) => {
      const db = getAdminDb();
      const snapshot = await db
        .collection('loan_transactions')
        .where('loanId', '==', input.loanId)
        .orderBy('date', 'desc')
        .get();
      return snapshot.docs
        .filter((doc) => doc.data().isActive !== false)
        .map((doc) => ({ id: doc.id, ...serializeTimestamps(doc.data()) }));
    }),

  addTransaction: protectedProcedure
    .use(requirePermission('loans', 'create'))
    .input(
      z.object({
        loanId: z.string().min(1),
        date: isoDate,
        type: z.enum(['disbursement', 'repayment']),
        amount: z.number().positive(),
        counterpartyName: z.string().max(200).optional(),
        bankName: z.string().max(100).optional(),
        accountNumber: z.string().max(50).optional(),
        notes: z.string().max(500).optional(),
        // Only meaningful for a disbursement: refreshes the loan's term/rate/due date
        termMonths: z.number().int().positive().max(600).optional(),
        interestRatePercent: z.number().min(0).max(100).optional(),
      })
    )
    .mutation(async ({ ctx, input }) => {
      const db = getAdminDb();
      const loanRef = db.collection('loans').doc(input.loanId);
      const txRef = db.collection('loan_transactions').doc();
      const now = FieldValue.serverTimestamp();
      let updatedLoan = { currentBalance: 0, nextDueDate: '', termMonths: null as number | null, interestRatePercent: null as number | null };

      await db.runTransaction(async (txn) => {
        const loanDoc = await txn.get(loanRef);
        if (!loanDoc.exists) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Khoản vay không tồn tại' });
        }
        const loanData = loanDoc.data()!;
        const currentBalance: number = loanData.currentBalance || 0;

        if (loanData.isActive === false) {
          throw new TRPCError({ code: 'BAD_REQUEST', message: 'Khoản vay đã tất toán, không thể thêm giao dịch' });
        }

        if (input.type === 'repayment' && input.amount > currentBalance) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: `Số tiền trả nợ (${input.amount.toLocaleString('vi-VN')}) lớn hơn dư nợ hiện tại (${currentBalance.toLocaleString('vi-VN')})`,
          });
        }

        const newBalance = input.type === 'repayment'
          ? currentBalance - input.amount
          : currentBalance + input.amount;

        const loanUpdate: Record<string, any> = {
          currentBalance: newBalance,
          updatedAt: now,
          updatedBy: ctx.userData!.id,
        };

        // A fresh disbursement with a term refreshes the loan's rate/term/due date — snapshot
        // the prior values onto the transaction so deleting it can restore them precisely.
        let previousLoanState: Record<string, any> | null = null;
        if (input.type === 'disbursement' && input.termMonths) {
          previousLoanState = {
            startDate: loanData.startDate ?? null,
            termMonths: loanData.termMonths ?? null,
            interestRatePercent: loanData.interestRatePercent ?? null,
            nextDueDate: loanData.nextDueDate,
          };
          loanUpdate.startDate = input.date;
          loanUpdate.termMonths = input.termMonths;
          loanUpdate.nextDueDate = addMonthsISO(input.date, input.termMonths);
          if (input.interestRatePercent !== undefined) {
            loanUpdate.interestRatePercent = input.interestRatePercent;
          }
        }

        txn.set(txRef, {
          loanId: input.loanId,
          date: input.date,
          type: input.type,
          amount: input.amount,
          counterpartyName: input.counterpartyName || null,
          bankName: input.bankName || null,
          accountNumber: input.accountNumber || null,
          notes: input.notes || null,
          source: 'manual',
          isActive: true,
          previousLoanState,
          createdBy: ctx.userData!.id,
          createdByName: ctx.userData!.displayName,
          createdAt: now,
          updatedAt: now,
        });

        txn.update(loanRef, loanUpdate);

        updatedLoan = {
          currentBalance: newBalance,
          nextDueDate: loanUpdate.nextDueDate ?? loanData.nextDueDate,
          termMonths: loanUpdate.termMonths ?? loanData.termMonths ?? null,
          interestRatePercent: loanUpdate.interestRatePercent ?? loanData.interestRatePercent ?? null,
        };
      });

      return { id: txRef.id, loan: updatedLoan };
    }),

  deleteTransaction: protectedProcedure
    .use(requirePermission('loans', 'delete'))
    .input(z.object({ id: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const db = getAdminDb();
      const txRef = db.collection('loan_transactions').doc(input.id);
      let restoredBalance: number | null = null;

      await db.runTransaction(async (txn) => {
        const txDoc = await txn.get(txRef);
        if (!txDoc.exists || txDoc.data()?.isActive === false) {
          throw new TRPCError({ code: 'NOT_FOUND', message: 'Giao dịch không tồn tại' });
        }
        const txData = txDoc.data()!;
        const now = FieldValue.serverTimestamp();

        if (txData.loanId) {
          const loanRef = db.collection('loans').doc(txData.loanId);
          const loanDoc = await txn.get(loanRef);
          if (loanDoc.exists) {
            const currentBalance: number = loanDoc.data()!.currentBalance || 0;
            // Reverse the original effect on the balance
            restoredBalance = txData.type === 'repayment'
              ? currentBalance + txData.amount
              : currentBalance - txData.amount;
            const loanUpdate: Record<string, any> = {
              currentBalance: restoredBalance,
              updatedAt: now,
              updatedBy: ctx.userData!.id,
            };
            // This disbursement had refreshed the loan's term/rate/due date — restore what it overwrote
            if (txData.previousLoanState) {
              Object.assign(loanUpdate, txData.previousLoanState);
            }
            txn.update(loanRef, loanUpdate);
          }
        }

        txn.update(txRef, {
          isActive: false,
          updatedAt: now,
        });
      });

      return { success: true, restoredBalance };
    }),
});
