import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createHmac } from 'crypto';

const mockConfigGet = vi.fn();

vi.mock('@/lib/firebase-admin', () => ({
  getAdminDb: () => ({
    collection: () => ({ doc: () => ({ get: mockConfigGet }) }),
  }),
}));

import {
  createPayment,
  deletePayment,
  listSuppliers,
  isNotFound,
  clearConfigCache,
} from '../xuongpro.service';

const SECRET = 'test-secret';

function configured(enabled = true) {
  mockConfigGet.mockResolvedValue({
    exists: true,
    data: () => ({
      enabled,
      webhookBaseUrl: 'https://asia-southeast1-xuongpro.cloudfunctions.net/',
      linkedExpenseTypeIds: ['t1'],
    }),
  });
}

describe('xuongpro adapter', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The config is cached for a minute, so without this a test that flips `enabled` would
    // still see the previous test's value.
    clearConfigCache();
    process.env.XUONGPRO_WEBHOOK_SECRET = SECRET;
    configured();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('signs the exact bytes it sends, so XuongPro can verify the HMAC', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ paymentId: 'P1', code: 'TT-00001', duplicate: false }),
    });
    vi.stubGlobal('fetch', fetchMock);

    await createPayment({
      externalRef: 'EXP1:0',
      supplierId: 'SUP1',
      date: '2026-07-01',
      amount: 100_000,
      method: 'cash',
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://asia-southeast1-xuongpro.cloudfunctions.net/extCreatePayment');

    const timestamp = init.headers['x-timestamp'];
    const expected = createHmac('sha256', SECRET).update(`${timestamp}.${init.body}`).digest('hex');
    expect(init.headers['x-signature']).toBe(expected);
    expect(init.headers['x-api-key']).toBe(SECRET);
    // The signature covers the body verbatim — re-serialising it server-side would not match.
    expect(JSON.parse(init.body)).toMatchObject({ externalRef: 'EXP1:0', amount: 100_000 });
  });

  it('surfaces the 404 so the caller can create instead of update', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 404,
        text: async () => JSON.stringify({ error: 'Chưa có phiếu thanh toán tương ứng' }),
      })
    );

    const error = await deletePayment('EXP1:0').catch((e) => e);
    expect(isNotFound(error)).toBe(true);
  });

  it('reports a timeout in Vietnamese rather than hanging the expense save', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' }))
    );

    await expect(listSuppliers()).rejects.toThrow('XuongPro không phản hồi (quá 10 giây)');
  });

  it('refuses to call XuongPro when the link is switched off', async () => {
    configured(false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(listSuppliers()).rejects.toThrow('Liên kết XuongPro đang tắt');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses to call XuongPro when the secret is missing', async () => {
    delete process.env.XUONGPRO_WEBHOOK_SECRET;
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(listSuppliers()).rejects.toThrow('Chưa cấu hình XUONGPRO_WEBHOOK_SECRET');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
