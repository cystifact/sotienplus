import { FieldValue } from 'firebase-admin/firestore';
import { getAdminDb } from '@/lib/firebase-admin';
import * as xuongpro from './xuongpro.service';
import { clearSuppliersCache } from '../routers/xuongpro';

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
      await finishIfStillCurrent(ref, action, {
        xpSyncAction: null,
        xpStatus: null,
        xpError: null,
        xpPaymentId: null,
        xpPaymentCode: null,
        xpSyncAt: FieldValue.serverTimestamp(),
      });
      // After the write, matching markSuccess: the debt has moved, so the cached list is stale.
      clearSuppliersCache();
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
        await markSuccess(ref, action, result.paymentId, result.code);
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
    await markSuccess(ref, action, result.paymentId, result.code);
    return { ok: true };
  } catch (error) {
    if (xuongpro.isGone(error)) {
      // XuongPro refused because the expense was already deleted there. There is nothing to
      // create and nothing to clean up — retrying forever would just fill the queue.
      await finishIfStillCurrent(ref, action, {
        xpSyncAction: null,
        xpStatus: null,
        xpError: null,
        xpPaymentId: null,
        xpPaymentCode: null,
        xpSyncAt: FieldValue.serverTimestamp(),
      });
      return { ok: true };
    }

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
  action: XpSyncAction,
  paymentId: string,
  code: string
): Promise<void> {
  await finishIfStillCurrent(ref, action, {
    xpSyncAction: null,
    xpStatus: 'success',
    xpError: null,
    xpPaymentId: paymentId,
    xpPaymentCode: code,
    xpSyncAt: FieldValue.serverTimestamp(),
  });
  // The payment moved the supplier's debt, so the cached list now shows the old figure — and
  // that figure is what the next expense row offers as "Trả hết".
  clearSuppliersCache();
}

/**
 * Clear the command only if it is still the one we just carried out.
 *
 * A sync can be slow, and the user may queue a newer command while it runs (edit an expense,
 * then delete it). Blindly writing `xpSyncAction: null` on completion would erase that newer
 * command, leaving a payment in XuongPro that nothing will ever go back and remove.
 */
async function finishIfStillCurrent(
  ref: FirebaseFirestore.DocumentReference,
  action: XpSyncAction,
  updates: Record<string, unknown>
): Promise<void> {
  const db = getAdminDb();
  await db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    if (!snap.exists) return;

    const current = (snap.data() as ExpenseXpFields).xpSyncAction;
    if (current !== action) {
      // A newer command landed while we were talking to XuongPro. Record the payment identity
      // we learned, but leave the pending command alone for the next sync to handle.
      const { xpPaymentId, xpPaymentCode } = updates as { xpPaymentId?: string; xpPaymentCode?: string };
      if (xpPaymentId) {
        tx.update(ref, { xpPaymentId, xpPaymentCode: xpPaymentCode ?? null });
      }
      return;
    }

    tx.update(ref, updates);
  });
}

/**
 * Sweep the queue. Sequential on purpose: Firestore caps a single document at roughly one
 * write per second, and a batch of expenses for the same supplier all hit
 * `suppliers/{id}.totalDebt`. Firing them in parallel just makes them contend.
 */
export async function syncPending(
  limit = 50,
  timeBudgetMs = 45_000
): Promise<{ processed: number; failed: number; remaining: number }> {
  const db = getAdminDb();
  const snap = await db
    .collection('expense_records')
    .where('xpStatus', 'in', ['pending', 'failed'])
    .where('xpRetryCount', '<', MAX_RETRIES)
    .limit(limit)
    .get();

  const startedAt = Date.now();
  let processed = 0;
  let failed = 0;

  for (const doc of snap.docs) {
    // Stop before the platform kills us mid-item. A few slow items must not starve the rest of
    // the queue forever: whatever is left keeps its pending command for the next run.
    if (Date.now() - startedAt > timeBudgetMs) break;

    const result = await syncExpense(doc.id);
    processed++;
    if (!result.ok) failed++;
  }

  return { processed, failed, remaining: snap.size - processed };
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
