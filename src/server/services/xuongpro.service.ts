import { createHmac } from 'crypto';
import { getAdminDb } from '@/lib/firebase-admin';

/**
 * Adapter for the XuongPro supplier-payment webhook.
 *
 * XuongPro is a separate Firebase project, so we cannot authenticate as one of its users.
 * Its `ext*` endpoints instead take a shared secret plus an HMAC signature over the body.
 * The secret lives in the Cloud Run env only — it must never reach the browser, so nothing
 * in this file may be imported from a client component.
 */

const REQUEST_TIMEOUT_MS = 10_000;

export interface XuongProConfig {
  enabled: boolean;
  webhookBaseUrl: string;
  /** Expense types whose rows offer a supplier picker. Empty = feature effectively off. */
  linkedExpenseTypeIds: string[];
}

export interface XuongProSupplier {
  id: string;
  code: string;
  name: string;
  totalDebt: number;
}

export interface CreatePaymentInput {
  externalRef: string;
  supplierId: string;
  date: string;
  amount: number;
  method: 'cash' | 'transfer';
  notes?: string;
}

export interface CreatePaymentResult {
  paymentId: string;
  code: string;
  duplicate: boolean;
}

/**
 * Config is read once per outbound call, and the retry sweep makes up to 50 of those in a loop —
 * without this cache that is 50 identical Firestore reads of a document that changes maybe once
 * a month.
 */
const CONFIG_TTL_MS = 60_000;
let configCache: { at: number; value: XuongProConfig } | null = null;

export function clearConfigCache(): void {
  configCache = null;
}

export async function getXuongProConfig(): Promise<XuongProConfig> {
  if (configCache && Date.now() - configCache.at < CONFIG_TTL_MS) {
    return configCache.value;
  }

  const db = getAdminDb();
  const doc = await db.collection('settings').doc('xuongpro').get();

  const value: XuongProConfig = doc.exists
    ? {
        enabled: !!doc.data()!.enabled,
        webhookBaseUrl: doc.data()!.webhookBaseUrl || '',
        linkedExpenseTypeIds: Array.isArray(doc.data()!.linkedExpenseTypeIds)
          ? doc.data()!.linkedExpenseTypeIds
          : [],
      }
    : { enabled: false, webhookBaseUrl: '', linkedExpenseTypeIds: [] };

  configCache = { at: Date.now(), value };
  return value;
}

/**
 * The webhook URL is operator-configurable, and every call carries the shared secret. Without a
 * check, anyone who can edit the setting could point it at a host they control and have the
 * server hand over the secret. Only Google-hosted XuongPro endpoints over HTTPS are accepted.
 */
const ALLOWED_HOST_SUFFIXES = ['.cloudfunctions.net', '.run.app'];

export function assertAllowedWebhookUrl(rawUrl: string): void {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error('Địa chỉ XuongPro không hợp lệ');
  }

  if (url.protocol !== 'https:') {
    throw new Error('Địa chỉ XuongPro phải dùng https');
  }
  if (!ALLOWED_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix))) {
    throw new Error('Địa chỉ XuongPro phải là endpoint Cloud Functions của Google');
  }
}

function getSecret(): string {
  const secret = process.env.XUONGPRO_WEBHOOK_SECRET;
  if (!secret) {
    throw new Error('Chưa cấu hình XUONGPRO_WEBHOOK_SECRET');
  }
  return secret;
}

async function callXuongPro<T>(endpoint: string, body: Record<string, unknown>): Promise<T> {
  const config = await getXuongProConfig();
  if (!config.enabled) throw new Error('Liên kết XuongPro đang tắt');
  if (!config.webhookBaseUrl) throw new Error('Chưa cấu hình địa chỉ XuongPro');
  assertAllowedWebhookUrl(config.webhookBaseUrl);

  const secret = getSecret();
  const raw = JSON.stringify(body);
  const timestamp = Date.now().toString();
  // Must match XuongPro's `${timestamp}.${rawBody}` construction exactly, byte for byte.
  const signature = createHmac('sha256', secret).update(`${timestamp}.${raw}`).digest('hex');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(`${config.webhookBaseUrl.replace(/\/$/, '')}/${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': secret,
        'x-timestamp': timestamp,
        'x-signature': signature,
      },
      body: raw,
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('XuongPro không phản hồi (quá 10 giây)');
    }
    throw new Error(`Không kết nối được XuongPro: ${(error as Error).message}`);
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text();
  let payload: Record<string, unknown> = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    // Non-JSON body (proxy error page, HTML 500) — surface the status instead.
  }

  if (!response.ok) {
    const message = typeof payload.error === 'string' ? payload.error : `Lỗi ${response.status}`;
    const err = new Error(message) as Error & { status?: number };
    err.status = response.status;
    throw err;
  }

  return payload as T;
}

export async function listSuppliers(): Promise<XuongProSupplier[]> {
  const result = await callXuongPro<{ suppliers: XuongProSupplier[] }>('extListSuppliers', {});
  return result.suppliers || [];
}

export async function createPayment(input: CreatePaymentInput): Promise<CreatePaymentResult> {
  return callXuongPro<CreatePaymentResult>('extCreatePayment', { ...input });
}

export async function updatePayment(input: {
  externalRef: string;
  date?: string;
  amount?: number;
  notes?: string;
}): Promise<{ paymentId: string; code: string }> {
  return callXuongPro('extUpdatePayment', { ...input });
}

export async function deletePayment(externalRef: string): Promise<{ deleted: boolean }> {
  return callXuongPro('extDeletePayment', { externalRef });
}

/** XuongPro reports 404 when no mirrored payment exists yet — the caller should create one. */
export function isNotFound(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { status?: number }).status === 404;
}

/**
 * 410 means XuongPro is refusing to create a payment because the expense was already deleted
 * (its tombstone is in place). Retrying will never succeed, and nothing needs to be cleaned up.
 */
export function isGone(error: unknown): boolean {
  return !!error && typeof error === 'object' && (error as { status?: number }).status === 410;
}
