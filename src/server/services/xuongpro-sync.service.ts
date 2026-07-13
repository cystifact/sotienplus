import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import * as xuongpro from './xuongpro.service';

/**
 * The single place that decides what to push to XuongPro for an expense record.
 *
 * Everything that can trigger a sync — creating an expense, editing it, deleting it, the
 * "Thử lại" button, the scheduled retry — writes the desired command to `xpSyncAction` and
 * then calls `syncExpense`. Keeping one implementation is what stops the retry paths from
 * drifting away from the create path and corrupting supplier debt.
 *
 * State machine:
 *   null    -> pending(create) -> success
 *   success -> pending(update) -> success
 *   success -> pending(delete) -> xp fields cleared
 *   pending -> failed          -> pending (on retry)
 */

export const MAX_RETRIES = 5;

export type XpSyncAction = 'create' | 'update' | 'delete';
export type XpStatus = 'pending' | 'success' | 'failed';

/**
 * The idempotency key sent to XuongPro. It carries a sequence number so that re-pointing an
 * expense at a different supplier (delete old mirror, create a new one) does not collide with
 * the lock the old payment still holds.
 */
export function buildExternalRef(expenseId: string, refSeq: number): string {
  return `${expenseId}:${refSeq}`;
}

interface ExpenseXpFields {
  xpSupplierId?: string | null;
  xpMethod?: 'cash' | 'transfer' | null;
  xpSyncAction?: XpSyncAction | null;
  xpStatus?: XpStatus | null;
  xpPaymentId?: string | null;
  xpRefSeq?: number;
  xpRetryCount?: number;
  date?: string;
  amount?: number;
  notes?: string | null;
  expenseTypeName?: string;
}

/**
 * Push the pending command for one expense to XuongPro and record the outcome.
 *
 * Never throws: a XuongPro outage must not take down expense entry. Failures are persisted as
 * `xpStatus: 'failed'` with the message, which is what the badge and the retry sweep read.
 */
export async function syncExpense(expenseId: string): Promise<{ ok: boolean; error?: string }> {
  const db = getAdminDb();
  const ref = db.collection('expense_records').doc(expenseId);
  const snap = await ref.get();
  if (!snap.exists) return { ok: false, error: 'Phiếu chi không tồn tại' };

  const data = snap.data() as ExpenseXpFields;
  const action = data.xpSyncAction;
  if (!action) return { ok: true };

  const refSeq = data.xpRefSeq ?? 0;
  const externalRef = buildExternalRef(expenseId, refSeq);

  try {
    if (action === 'delete') {
      await xuongpro.deletePayment(externalRef);
      await ref.update({
        xpSyncAction: null,
        xpStatus: null,
        xpError: null,
        xpPaymentId: null,
        xpPaymentCode: null,
        xpSyncAt: FieldValue.serverTimestamp(),
      });
      return { ok: true };
    }

    if (action === 'update') {
      try {
        const result = await xuongpro.updatePayment({
          externalRef,
          date: data.date,
          amount: data.amount,
          notes: buildNote(data),
        });
        await markSuccess(ref, result.paymentId, result.code);
        return { ok: true };
      } catch (error) {
        // No mirror exists yet (e.g. the original create never landed). Create it instead of
        // leaving the payment missing forever.
        if (!xuongpro.isNotFound(error)) throw error;
      }
    }

    if (!data.xpSupplierId) {
      throw new Error('Chưa chọn nhà cung cấp');
    }

    const result = await xuongpro.createPayment({
      externalRef,
      supplierId: data.xpSupplierId,
      date: data.date!,
      amount: data.amount!,
      method: data.xpMethod || 'transfer',
      notes: buildNote(data),
    });
    await markSuccess(ref, result.paymentId, result.code);
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Lỗi không xác định';
    await ref.update({
      xpStatus: 'failed',
      xpError: message,
      xpRetryCount: FieldValue.increment(1),
      xpSyncAt: FieldValue.serverTimestamp(),
    });
    return { ok: false, error: message };
  }
}

function buildNote(data: ExpenseXpFields): string | undefined {
  const parts = [data.expenseTypeName, data.notes].filter(Boolean);
  return parts.length ? parts.join(' - ') : undefined;
}

async function markSuccess(
  ref: FirebaseFirestore.DocumentReference,
  paymentId: string,
  code: string
): Promise<void> {
  await ref.update({
    xpSyncAction: null,
    xpStatus: 'success',
    xpError: null,
    xpPaymentId: paymentId,
    xpPaymentCode: code,
    xpSyncAt: FieldValue.serverTimestamp(),
  });
}

/**
 * Sweep the queue. Sequential on purpose: Firestore caps a single document at roughly one
 * write per second, and a batch of expenses for the same supplier all hit
 * `suppliers/{id}.totalDebt`. Firing them in parallel just makes them contend.
 */
export async function syncPending(limit = 50): Promise<{ processed: number; failed: number }> {
  const db = getAdminDb();
  const snap = await db
    .collection('expense_records')
    .where('xpStatus', 'in', ['pending', 'failed'])
    .where('xpRetryCount', '<', MAX_RETRIES)
    .limit(limit)
    .get();

  let processed = 0;
  let failed = 0;
  for (const doc of snap.docs) {
    const result = await syncExpense(doc.id);
    processed++;
    if (!result.ok) failed++;
  }
  return { processed, failed };
}

/** Queue a command and immediately attempt it. Used by the tRPC mutations. */
export async function queueAndSync(
  expenseId: string,
  action: XpSyncAction,
  extra: Record<string, unknown> = {}
): Promise<{ ok: boolean; error?: string }> {
  const db = getAdminDb();
  await db.collection('expense_records').doc(expenseId).update({
    xpSyncAction: action,
    xpStatus: 'pending',
    xpError: null,
    xpRetryCount: 0,
    xpQueuedAt: FieldValue.serverTimestamp(),
    ...extra,
  });
  return syncExpense(expenseId);
}
