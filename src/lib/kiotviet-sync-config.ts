/**
 * Shared constants for KiotViet sync strategy. Used by both server (reports
 * router) and client (reports UI) so the cutoff date can never drift.
 *
 * Before this date, KiotViet is the authoritative source for all cash records
 * (historical backfill). On/after this date, SoTienPlus is authoritative and
 * only supplier payment entries (Chi Tiền Trả NCC) are synced from KiotViet
 * since those are the only records created directly in KiotViet.
 */
export const SOTIENPLUS_CUTOFF_DATE = '2026-02-15';

/**
 * Match KiotViet supplier payment categories. Covers observed variants:
 *   - "Tiền trả NCC"
 *   - "Chi Tiền trả NCC"
 *   - "Trả tiền hàng NCC"
 * Uses word-boundary regex to avoid accidentally matching unrelated category
 * names that happen to contain the letters "ncc".
 */
const SUPPLIER_PAYMENT_REGEX = /(^|[^a-z0-9])ncc([^a-z0-9]|$)/i;

export function isSupplierPaymentCashGroup(raw: string | null | undefined): boolean {
  if (!raw) return false;
  if (raw.toLowerCase().includes('nhà cung cấp')) return true;
  return SUPPLIER_PAYMENT_REGEX.test(raw);
}
