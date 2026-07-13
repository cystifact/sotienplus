import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockUpdate = vi.fn();
const mockGet = vi.fn();

vi.mock('@/lib/firebase-admin', () => ({
  getAdminDb: () => ({
    collection: () => ({
      doc: () => ({ get: mockGet, update: mockUpdate }),
    }),
  }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    serverTimestamp: () => '__ts__',
    increment: (n: number) => ({ __increment: n }),
  },
}));

const createPayment = vi.fn();
const updatePayment = vi.fn();
const deletePayment = vi.fn();
const isNotFound = vi.fn((e: unknown) => (e as { status?: number })?.status === 404);

vi.mock('../xuongpro.service', () => ({
  createPayment: (...args: unknown[]) => createPayment(...args),
  updatePayment: (...args: unknown[]) => updatePayment(...args),
  deletePayment: (...args: unknown[]) => deletePayment(...args),
  isNotFound: (e: unknown) => isNotFound(e),
}));

import { syncExpense, buildExternalRef } from '../xuongpro-sync.service';

function expenseDoc(data: Record<string, unknown>) {
  mockGet.mockResolvedValue({ exists: true, data: () => data });
}

describe('xuongpro-sync', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    isNotFound.mockImplementation((e: unknown) => (e as { status?: number })?.status === 404);
  });

  it('sends the expense id as the idempotency key so retries cannot double-pay', async () => {
    expenseDoc({
      xpSyncAction: 'create',
      xpSupplierId: 'SUP1',
      date: '2026-07-01',
      amount: 1_234_000,
      xpMethod: 'cash',
      expenseTypeName: 'Xưởng',
    });
    createPayment.mockResolvedValue({ paymentId: 'P1', code: 'TT-00013', duplicate: false });

    const result = await syncExpense('EXP1');

    expect(result.ok).toBe(true);
    expect(createPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        externalRef: 'EXP1:0',
        supplierId: 'SUP1',
        amount: 1_234_000,
        method: 'cash',
      })
    );
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ xpStatus: 'success', xpPaymentCode: 'TT-00013', xpSyncAction: null })
    );
  });

  it('keeps the expense and records the failure when XuongPro is down (never throws)', async () => {
    expenseDoc({
      xpSyncAction: 'create',
      xpSupplierId: 'SUP1',
      date: '2026-07-01',
      amount: 500_000,
    });
    createPayment.mockRejectedValue(new Error('XuongPro không phản hồi (quá 10 giây)'));

    const result = await syncExpense('EXP1');

    expect(result.ok).toBe(false);
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        xpStatus: 'failed',
        xpError: 'XuongPro không phản hồi (quá 10 giây)',
        xpRetryCount: { __increment: 1 },
      })
    );
  });

  it('pushes the new amount when an expense is edited', async () => {
    expenseDoc({
      xpSyncAction: 'update',
      xpSupplierId: 'SUP1',
      xpPaymentId: 'P1',
      date: '2026-07-02',
      amount: 1_000_000,
    });
    updatePayment.mockResolvedValue({ paymentId: 'P1', code: 'TT-00013' });

    await syncExpense('EXP1');

    expect(updatePayment).toHaveBeenCalledWith(
      expect.objectContaining({ externalRef: 'EXP1:0', amount: 1_000_000, date: '2026-07-02' })
    );
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('falls back to create when the payment to update does not exist on XuongPro', async () => {
    expenseDoc({
      xpSyncAction: 'update',
      xpSupplierId: 'SUP1',
      date: '2026-07-02',
      amount: 300_000,
    });
    const notFound = Object.assign(new Error('Chưa có phiếu thanh toán tương ứng'), { status: 404 });
    updatePayment.mockRejectedValue(notFound);
    createPayment.mockResolvedValue({ paymentId: 'P9', code: 'TT-00020', duplicate: false });

    const result = await syncExpense('EXP1');

    expect(result.ok).toBe(true);
    expect(createPayment).toHaveBeenCalled();
  });

  it('does not silently create a payment when the update fails for any other reason', async () => {
    expenseDoc({
      xpSyncAction: 'update',
      xpSupplierId: 'SUP1',
      xpPaymentId: 'P1',
      date: '2026-07-02',
      amount: 300_000,
    });
    updatePayment.mockRejectedValue(Object.assign(new Error('Lỗi 500'), { status: 500 }));

    const result = await syncExpense('EXP1');

    expect(result.ok).toBe(false);
    // A blind create here would add a SECOND payment on top of the one already there.
    expect(createPayment).not.toHaveBeenCalled();
  });

  it('clears the link fields after deleting the mirrored payment', async () => {
    expenseDoc({
      xpSyncAction: 'delete',
      xpSupplierId: 'SUP1',
      xpPaymentId: 'P1',
      xpRefSeq: 1,
    });
    deletePayment.mockResolvedValue({ deleted: true });

    const result = await syncExpense('EXP1');

    expect(result.ok).toBe(true);
    expect(deletePayment).toHaveBeenCalledWith('EXP1:1');
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ xpPaymentId: null, xpPaymentCode: null, xpStatus: null })
    );
  });

  it('re-pointing at another supplier uses a fresh externalRef, not the retired one', () => {
    // The old mirror still holds the lock on EXP1:0, so the replacement must not reuse it —
    // otherwise XuongPro would treat the new payment as a duplicate and skip it.
    expect(buildExternalRef('EXP1', 0)).toBe('EXP1:0');
    expect(buildExternalRef('EXP1', 1)).toBe('EXP1:1');
  });

  it('does nothing when there is no pending command', async () => {
    expenseDoc({ xpSyncAction: null, xpSupplierId: 'SUP1' });

    const result = await syncExpense('EXP1');

    expect(result.ok).toBe(true);
    expect(createPayment).not.toHaveBeenCalled();
    expect(updatePayment).not.toHaveBeenCalled();
    expect(deletePayment).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
  });
});
