/**
 * Khi nào phải xóa toàn bộ cache react-query theo đổi user.
 *
 * Lúc mở app, Firebase chưa kịp trả user → `undefined`, vài trăm ms sau mới ra uid. Lần chuyển
 * `undefined → uid` đó KHÔNG phải đổi tài khoản: cache lúc ấy chưa có gì của user cũ, nhưng
 * `queryClient.clear()` lại hủy ngầm (silent cancel) mọi query đang bay — observer của trang
 * đang mở không được báo, kẹt `isLoading` mãi (trang Khoản vay quay vòng không dứt).
 * Chỉ xóa khi thật sự rời một user cũ: đăng xuất (uid → undefined) hoặc đổi sang user khác.
 */
export function shouldClearCacheOnUserChange(
  prevUid: string | undefined,
  currentUid: string | undefined
): boolean {
  return prevUid !== undefined && prevUid !== currentUid;
}
