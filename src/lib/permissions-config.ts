export type UserRole = 'admin' | 'manager' | 'staff';

export interface Permission {
  module: string;
  action: string;
  granted: boolean;
  label: string;
}

// All available permissions
export const AVAILABLE_PERMISSIONS: Omit<Permission, 'granted'>[] = [
  // Sổ Ghi Tiền
  { module: 'ledger', action: 'view', label: 'Xem sổ ghi tiền' },
  { module: 'ledger', action: 'create', label: 'Thêm bản ghi mới' },
  { module: 'ledger', action: 'edit', label: 'Sửa bản ghi' },
  { module: 'ledger', action: 'edit_any', label: 'Sửa bản ghi của người khác' },
  { module: 'ledger', action: 'delete', label: 'Xóa bản ghi' },
  { module: 'ledger', action: 'check', label: 'Duyệt tiền (tick ✓)' },
  { module: 'ledger', action: 'bulk_check', label: 'Duyệt hàng loạt' },
  { module: 'ledger', action: 'view_total', label: 'Xem tổng tiền' },
  { module: 'ledger', action: 'export', label: 'Xuất Excel' },
  { module: 'ledger', action: 'rpa_sync', label: 'Đồng bộ KiotViet (RPA)' },
  { module: 'ledger', action: 'date_filter', label: 'Đổi ngày / xem ngày khác' },

  // Người Nộp Tiền
  { module: 'collectors', action: 'view', label: 'Xem người nộp tiền' },
  { module: 'collectors', action: 'create', label: 'Thêm người nộp tiền' },
  { module: 'collectors', action: 'edit', label: 'Sửa người nộp tiền' },
  { module: 'collectors', action: 'delete', label: 'Xóa người nộp tiền' },

  // Quản lý Người Dùng
  { module: 'users', action: 'view', label: 'Xem quản lý người dùng' },
  { module: 'users', action: 'create', label: 'Thêm người dùng' },
  { module: 'users', action: 'edit', label: 'Sửa người dùng' },
  { module: 'users', action: 'delete', label: 'Xóa người dùng' },

  // KiotViet
  { module: 'kiotviet', action: 'view', label: 'Xem cài đặt KiotViet' },
  { module: 'kiotviet', action: 'configure', label: 'Cấu hình KiotViet API' },
  { module: 'kiotviet', action: 'sync', label: 'Đồng bộ khách hàng' },

  // Sổ Chi (Expenses)
  { module: 'expenses', action: 'view', label: 'Xem sổ chi' },
  { module: 'expenses', action: 'create', label: 'Thêm chi phí' },
  { module: 'expenses', action: 'edit', label: 'Sửa chi phí' },
  { module: 'expenses', action: 'delete', label: 'Xóa chi phí' },
  { module: 'expenses', action: 'check', label: 'Duyệt chi phí (tick)' },
  { module: 'expenses', action: 'bulk_check', label: 'Duyệt hàng loạt' },
  { module: 'expenses', action: 'view_total', label: 'Xem tổng chi' },
  { module: 'expenses', action: 'export', label: 'Xuất Excel' },
  { module: 'expenses', action: 'import', label: 'Nhập Excel' },
  { module: 'expenses', action: 'rpa_sync', label: 'Đồng bộ KiotViet (RPA)' },
  { module: 'expenses', action: 'xp_sync', label: 'Đồng bộ XuongPro (công nợ NCC)' },
  { module: 'expenses', action: 'date_filter', label: 'Đổi ngày / xem ngày khác' },
  { module: 'expenses', action: 'manage_types', label: 'Quản lý loại chi (chỉ admin)' },

  // Báo Cáo
  { module: 'reports', action: 'view', label: 'Xem báo cáo' },
  { module: 'reports', action: 'import_kiotviet', label: 'Nhập dữ liệu từ KiotViet' },

  // Khoản Vay
  { module: 'loans', action: 'view', label: 'Xem khoản vay' },
  { module: 'loans', action: 'create', label: 'Thêm khoản vay / giao dịch' },
  { module: 'loans', action: 'edit', label: 'Sửa khoản vay' },
  { module: 'loans', action: 'delete', label: 'Xóa giao dịch' },
];

// Helper: create Permission[] with specific grants
function withGrants(grants: Record<string, string[]>): Permission[] {
  return AVAILABLE_PERMISSIONS.map((p) => ({
    ...p,
    granted: grants[p.module]?.includes(p.action) ?? false,
  }));
}

// Role presets
export const ROLE_PERMISSIONS: Record<UserRole, Permission[]> = {
  admin: AVAILABLE_PERMISSIONS.map((p) => ({ ...p, granted: true })),

  manager: withGrants({
    ledger: ['view', 'create', 'edit', 'edit_any', 'delete', 'check', 'bulk_check', 'view_total', 'export', 'rpa_sync', 'date_filter'],
    // manage_types is admin-only: expense types feed the KiotViet mapping and the XuongPro
    // supplier link, so editing them reaches well beyond the settings screen.
    expenses: ['view', 'create', 'edit', 'delete', 'check', 'bulk_check', 'view_total', 'export', 'import', 'rpa_sync', 'xp_sync', 'date_filter'],
    collectors: ['view', 'create', 'edit', 'delete'],
    users: ['view'],
    kiotviet: [],
    reports: ['view'],
    // Personal loan data — not part of the default manager grant; the admin turns it on
    // per-person from Cài đặt > Người dùng for whoever should actually see it.
    loans: [],
  }),

  staff: withGrants({
    ledger: ['view', 'create', 'export'],
    expenses: ['view', 'create', 'export', 'import'],
    collectors: ['view'],
    users: [],
    kiotviet: [],
    reports: ['view'],
    loans: [],
  }),
};

// Module labels for UI
export const MODULE_LABELS: Record<string, string> = {
  ledger: 'Sổ Thu Tiền',
  expenses: 'Sổ Chi Tiền',
  collectors: 'Người Nộp Tiền',
  users: 'Quản Lý Người Dùng',
  kiotviet: 'KiotViet',
  reports: 'Báo Cáo',
  loans: 'Khoản Vay',
};

// Get default permissions for a role
export function getDefaultPermissions(role: UserRole): Permission[] {
  return ROLE_PERMISSIONS[role] || ROLE_PERMISSIONS.staff;
}

// Merge role defaults with user-specific overrides
export function mergePermissions(role: UserRole, userOverrides?: Permission[]): Permission[] {
  const defaults = getDefaultPermissions(role);
  if (!userOverrides || userOverrides.length === 0) {
    return defaults;
  }

  const overrideMap = new Map<string, boolean>();
  for (const p of userOverrides) {
    overrideMap.set(`${p.module}:${p.action}`, p.granted);
  }

  return defaults.map((p) => {
    const key = `${p.module}:${p.action}`;
    const overrideGranted = overrideMap.get(key);
    return overrideGranted !== undefined ? { ...p, granted: overrideGranted } : p;
  });
}

// Check if a permission is granted
export function checkPermission(permissions: Permission[], module: string, action: string): boolean {
  return permissions.some((p) => p.module === module && p.action === action && p.granted);
}

// Group permissions by module (for UI grid)
export function groupByModule(permissions: Permission[]): Record<string, Permission[]> {
  const grouped: Record<string, Permission[]> = {};
  for (const p of permissions) {
    if (!grouped[p.module]) grouped[p.module] = [];
    grouped[p.module].push(p);
  }
  return grouped;
}
