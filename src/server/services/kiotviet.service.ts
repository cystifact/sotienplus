import { getAdminDb } from '@/lib/firebase-admin';

const KIOTVIET_TOKEN_URL = 'https://id.kiotviet.vn/connect/token';
const KIOTVIET_API_URL = 'https://public.kiotapi.com';

export interface KiotVietConfig {
  clientId: string;
  clientSecret: string;
  retailerCode: string;
}

export interface KiotVietCustomer {
  id: number;
  code: string;
  name: string;
  contactNumber?: string;
  address?: string;
  debt?: number;
}

// In-memory token cache
let tokenCache: { token: string; expiresAt: number } | null = null;

async function getKiotVietConfig(): Promise<KiotVietConfig> {
  // Prefer environment variables for secrets
  if (process.env.KIOTVIET_CLIENT_ID && process.env.KIOTVIET_CLIENT_SECRET && process.env.KIOTVIET_RETAILER_CODE) {
    return {
      clientId: process.env.KIOTVIET_CLIENT_ID,
      clientSecret: process.env.KIOTVIET_CLIENT_SECRET,
      retailerCode: process.env.KIOTVIET_RETAILER_CODE,
    };
  }

  // Fall back to Firestore config
  const db = getAdminDb();
  const doc = await db.collection('settings').doc('kiotviet').get();
  if (!doc.exists) {
    throw new Error('KiotViet chưa được cấu hình');
  }
  const data = doc.data()!;
  if (!data.clientId || !data.clientSecret || !data.retailerCode) {
    throw new Error('KiotViet config thiếu thông tin');
  }
  return {
    clientId: data.clientId,
    clientSecret: data.clientSecret,
    retailerCode: data.retailerCode,
  };
}

async function getToken(config: KiotVietConfig): Promise<string> {
  // Return cached token if still valid (with 60s buffer)
  if (tokenCache && Date.now() < tokenCache.expiresAt - 60_000) {
    return tokenCache.token;
  }

  const body = new URLSearchParams({
    scopes: 'PublicApi.Access',
    grant_type: 'client_credentials',
    client_id: config.clientId,
    client_secret: config.clientSecret,
  });

  const response = await fetch(KIOTVIET_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  if (!response.ok) {
    tokenCache = null;
    const errorText = await response.text();
    console.error('[KiotViet] Token fetch error:', errorText);
    throw new Error('Không thể kết nối KiotViet. Kiểm tra lại thông tin đăng nhập.');
  }

  const data = await response.json();
  const expiresIn = data.expires_in || 3600;
  tokenCache = {
    token: data.access_token,
    expiresAt: Date.now() + expiresIn * 1000,
  };
  return data.access_token;
}

export async function fetchAllCustomers(config: KiotVietConfig, token: string): Promise<KiotVietCustomer[]> {
  const customers: KiotVietCustomer[] = [];
  let currentItem = 0;
  const pageSize = 100;
  let hasMore = true;

  while (hasMore) {
    const response = await fetch(
      `${KIOTVIET_API_URL}/customers?pageSize=${pageSize}&currentItem=${currentItem}&includeTotal=true`,
      {
        method: 'GET',
        headers: {
          'Retailer': config.retailerCode,
          'Authorization': `Bearer ${token}`,
        },
      }
    );

    if (!response.ok) {
      const error = await response.text();
      console.error('[KiotViet] Customer fetch error:', error);
      throw new Error('Lỗi khi đồng bộ khách hàng từ KiotViet');
    }

    const data = await response.json();
    const customerData = data.data || [];

    for (const c of customerData) {
      // Skip inactive customers or marketplace customers (e.g. Shopee)
      if (c.isActive === false) continue;
      if (c.code && c.code.startsWith('KHSPE')) continue;

      customers.push({
        id: c.id,
        code: c.code,
        name: c.name,
        contactNumber: c.contactNumber || undefined,
        address: c.address || undefined,
        debt: c.debt || 0,
      });
    }

    hasMore = customerData.length === pageSize;
    currentItem += pageSize;

    if (currentItem > 50000) break;
  }

  return customers;
}

export async function syncCustomers(): Promise<{ synced: number; total: number }> {
  const config = await getKiotVietConfig();
  const token = await getToken(config);
  const customers = await fetchAllCustomers(config, token);

  const db = getAdminDb();
  const now = new Date();

  // Always use chunked batch writes (Firestore limit is 500 per batch)
  const chunks: KiotVietCustomer[][] = [];
  for (let i = 0; i < customers.length; i += 500) {
    chunks.push(customers.slice(i, i + 500));
  }

  for (const chunk of chunks) {
    const batch = db.batch();
    for (const customer of chunk) {
      const docRef = db.collection('customers').doc(String(customer.id));
      batch.set(docRef, {
        kiotVietId: customer.id,
        code: customer.code,
        name: customer.name,
        phone: customer.contactNumber || null,
        address: customer.address || null,
        debt: customer.debt || 0,
        isActive: true,
        lastSyncAt: now,
        updatedAt: now,
      }, { merge: true });
    }
    await batch.commit();
  }

  // Mark customers not in this sync as inactive (they were removed/deactivated in KiotViet)
  const syncedIds = new Set(customers.map((c) => String(c.id)));
  const allCustomersDocs = await db.collection('customers')
    .where('isActive', '==', true)
    .select()
    .get();
  const staleIds = allCustomersDocs.docs
    .filter((doc) => !syncedIds.has(doc.id))
    .map((doc) => doc.ref);

  if (staleIds.length > 0) {
    const staleChunks: FirebaseFirestore.DocumentReference[][] = [];
    for (let i = 0; i < staleIds.length; i += 500) {
      staleChunks.push(staleIds.slice(i, i + 500));
    }
    for (const chunk of staleChunks) {
      const batch = db.batch();
      for (const ref of chunk) {
        batch.update(ref, { isActive: false, updatedAt: now });
      }
      await batch.commit();
    }
  }

  // Update last sync time in settings
  await db.collection('settings').doc('kiotviet').update({
    lastCustomerSync: now,
    lastCustomerCount: customers.length,
  });

  return { synced: customers.length, total: customers.length };
}

/**
 * Lấy tất cả phiếu thu (cashflow) trong KiotViet theo ngày.
 * Trả về mảng entries thô từ API, dùng cho batch matching.
 */
export async function fetchCashflowEntries(
  date: string
): Promise<any[]> {
  const config = await getKiotVietConfig();
  const token = await getToken(config);

  const params = new URLSearchParams({
    isReceipt: 'true',
    startDate: `${date}T00:00:00`,
    endDate: `${date}T23:59:59`,
    status: '0',
    pageSize: '100',
  });

  const response = await fetch(`${KIOTVIET_API_URL}/cashflow?${params}`, {
    method: 'GET',
    headers: {
      Retailer: config.retailerCode,
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`KiotViet cashflow API error (${response.status}): ${errorText.slice(0, 200)}`);
  }

  const data = await response.json();
  return data.data || [];
}

/**
 * Xác minh phiếu thu trong KiotViet Sổ Quỹ (cashflow API).
 * Dùng cho "Xuất bán" — kế toán đã bấm nhận tiền trực tiếp trên KiotViet,
 * ta chỉ cần scan lại để lấy mã phiếu thu.
 */
export async function verifyCashflow(
  customerName: string,
  amount: number,
  date: string
): Promise<{ verified: boolean; cashflowCode: string | null; message: string }> {
  try {
    const config = await getKiotVietConfig();
    const token = await getToken(config);

    const params = new URLSearchParams({
      isReceipt: 'true',
      partnerName: customerName,
      startDate: `${date}T00:00:00`,
      endDate: `${date}T23:59:59`,
      status: '0',
      pageSize: '50',
    });

    const response = await fetch(`${KIOTVIET_API_URL}/cashflow?${params}`, {
      method: 'GET',
      headers: {
        Retailer: config.retailerCode,
        Authorization: `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      return { verified: false, cashflowCode: null, message: `API error (${response.status}): ${errorText.slice(0, 200)}` };
    }

    const data = await response.json();
    const entries: any[] = data.data || [];

    // Tìm phiếu thu khớp amount (sai số ±1 VND)
    for (const entry of entries) {
      const entryAmount = entry.amount ?? 0;
      if (Math.abs(entryAmount - amount) <= 1) {
        return {
          verified: true,
          cashflowCode: entry.code ?? null,
          message: `Khớp: ${entry.partnerName} - ${entryAmount} (phiếu ${entry.code ?? '?'})`,
        };
      }
    }

    return { verified: false, cashflowCode: null, message: `Không tìm thấy phiếu thu ${amount} cho "${customerName}" ngày ${date}. Tìm thấy ${entries.length} phiếu.` };
  } catch (error) {
    return { verified: false, cashflowCode: null, message: `Lỗi verify: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/**
 * Fetch tất cả cashflow entries trong khoảng thời gian, có pagination.
 * Dùng cho import dữ liệu lịch sử từ KiotViet.
 */
export async function fetchCashflowByDateRange(
  startDate: string,  // 'YYYY-MM-DD'
  endDate: string,     // 'YYYY-MM-DD'
  isReceipt: boolean
): Promise<any[]> {
  const config = await getKiotVietConfig();
  const token = await getToken(config);

  const allEntries: any[] = [];
  let currentItem = 0;
  const pageSize = 100;
  let hasMore = true;

  while (hasMore) {
    // Refresh token each page to avoid expiry during long pagination
    const freshToken = await getToken(config);

    const params = new URLSearchParams({
      isReceipt: String(isReceipt),
      startDate: `${startDate}T00:00:00`,
      endDate: `${endDate}T23:59:59`,
      status: '0',
      pageSize: String(pageSize),
      currentItem: String(currentItem),
    });

    const response = await fetch(`${KIOTVIET_API_URL}/cashflow?${params}`, {
      method: 'GET',
      headers: {
        Retailer: config.retailerCode,
        Authorization: `Bearer ${freshToken}`,
      },
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`KiotViet cashflow API error (${response.status}): ${errorText.slice(0, 200)}`);
    }

    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      const body = await response.text();
      throw new Error(`KiotViet trả về không phải JSON (${contentType}): ${body.slice(0, 200)}`);
    }

    const data = await response.json();
    const entries = data.data || [];
    allEntries.push(...entries);

    hasMore = entries.length === pageSize;
    currentItem += pageSize;

    // Safety limit
    if (currentItem > 50000) break;
  }

  return allEntries;
}

export async function testConnection(): Promise<{ success: boolean; error?: string }> {
  try {
    const config = await getKiotVietConfig();
    const token = await getToken(config);

    const response = await fetch(`${KIOTVIET_API_URL}/customers?pageSize=1`, {
      method: 'GET',
      headers: {
        'Retailer': config.retailerCode,
        'Authorization': `Bearer ${token}`,
      },
    });

    if (!response.ok) {
      return { success: false, error: 'Kết nối KiotViet thất bại. Kiểm tra lại cấu hình.' };
    }

    return { success: true };
  } catch (error) {
    return { success: false, error: error instanceof Error ? error.message : 'Lỗi không xác định' };
  }
}
