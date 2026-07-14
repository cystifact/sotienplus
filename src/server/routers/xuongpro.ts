import { z } from 'zod';
import { router, protectedProcedure, requirePermission } from '../trpc';
import { getAdminDb } from '@/lib/firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { TRPCError } from '@trpc/server';
import {
  listSuppliers,
  getXuongProConfig,
  clearConfigCache,
  assertAllowedWebhookUrl,
} from '../services/xuongpro.service';

/**
 * Supplier list cache. Suppliers change rarely and the picker is opened on every expense row,
 * so a short TTL keeps us from hammering the XuongPro webhook. Note each Cloud Run instance
 * holds its own copy — a brand-new supplier can take up to the TTL to appear everywhere.
 */
// Short: the list carries each supplier's debt, and that debt changes every time an expense is
// saved. A stale figure here is what makes someone pay the wrong amount.
const CACHE_TTL_MS = 60 * 1000;
let suppliersCache: { at: number; data: Awaited<ReturnType<typeof listSuppliers>> } | null = null;

/**
 * Drop the cached supplier list. Called after a payment lands, because the cached entry still
 * carries the debt as it was before — and that figure is what the next expense row shows.
 */
export function clearSuppliersCache(): void {
  suppliersCache = null;
}

export const xuongproRouter = router({
  /** Config the expense form needs (which expense types offer a supplier picker). */
  getConfig: protectedProcedure
    .use(requirePermission('expenses', 'view'))
    .query(async () => {
      // Deliberately does not return the webhook secret — that stays server-side only.
      return getXuongProConfig();
    }),

  listSuppliers: protectedProcedure
    .use(requirePermission('expenses', 'view'))
    .input(z.object({ refresh: z.boolean().optional() }).optional())
    .query(async ({ input }) => {
      const config = await getXuongProConfig();
      if (!config.enabled) {
        // An empty list here reads as "connected, no suppliers", which is how a connection test
        // against an unsaved config looked like a success. Say what is actually wrong.
        if (input?.refresh) {
          throw new TRPCError({
            code: 'PRECONDITION_FAILED',
            message: 'Liên kết XuongPro chưa được bật. Hãy tick "Bật liên kết" rồi bấm "Lưu cấu hình" trước.',
          });
        }
        return [];
      }

      if (!input?.refresh && suppliersCache && Date.now() - suppliersCache.at < CACHE_TTL_MS) {
        return suppliersCache.data;
      }

      try {
        const data = await listSuppliers();
        suppliersCache = { at: Date.now(), data };
        return data;
      } catch (error) {
        // Serve stale rather than breaking expense entry when XuongPro is unreachable.
        if (suppliersCache) return suppliersCache.data;
        throw new TRPCError({
          code: 'BAD_GATEWAY',
          message: error instanceof Error ? error.message : 'Không lấy được danh sách nhà cung cấp',
        });
      }
    }),

  updateConfig: protectedProcedure
    .use(requirePermission('expenses', 'xp_sync'))
    .input(
      z.object({
        enabled: z.boolean(),
        webhookBaseUrl: z.string().max(500),
        linkedExpenseTypeIds: z.array(z.string().max(100)).max(100),
      })
    )
    .mutation(async ({ ctx, input }) => {
      // Reject a hostile URL at write time, not just at call time — the secret travels to
      // whatever host this points at.
      if (input.webhookBaseUrl) {
        try {
          assertAllowedWebhookUrl(input.webhookBaseUrl);
        } catch (error) {
          throw new TRPCError({
            code: 'BAD_REQUEST',
            message: error instanceof Error ? error.message : 'Địa chỉ XuongPro không hợp lệ',
          });
        }
      }

      const db = getAdminDb();
      await db.collection('settings').doc('xuongpro').set(
        {
          ...input,
          updatedAt: FieldValue.serverTimestamp(),
          updatedBy: ctx.userData!.id,
        },
        { merge: true }
      );
      suppliersCache = null;
      clearConfigCache();
      return { success: true };
    }),
});
