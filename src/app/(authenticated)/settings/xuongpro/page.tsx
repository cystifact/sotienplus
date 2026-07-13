'use client';

import { useState, useEffect } from 'react';
import { trpc } from '@/lib/trpc';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Loader2, Link2, RefreshCw, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import { useCurrentUserPermissions } from '@/hooks/use-current-user-permissions';

export default function XuongProSettingsPage() {
  const { hasPermission, isLoading } = useCurrentUserPermissions();

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (!hasPermission('expenses', 'xp_sync')) {
    return (
      <div className="text-center py-8 text-muted-foreground">
        Bạn không có quyền truy cập trang này.
      </div>
    );
  }

  return <XuongProContent />;
}

function XuongProContent() {
  const utils = trpc.useUtils();
  const { data: config, isLoading } = trpc.xuongpro.getConfig.useQuery();
  const { data: expenseTypes } = trpc.expenseTypes.list.useQuery();

  const [enabled, setEnabled] = useState(false);
  const [webhookBaseUrl, setWebhookBaseUrl] = useState('');
  const [linkedIds, setLinkedIds] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!loaded && config) {
      setEnabled(config.enabled);
      setWebhookBaseUrl(config.webhookBaseUrl);
      setLinkedIds(config.linkedExpenseTypeIds);
      setLoaded(true);
    }
  }, [config, loaded]);

  const updateMutation = trpc.xuongpro.updateConfig.useMutation({
    onSuccess: () => {
      utils.xuongpro.getConfig.invalidate();
      utils.xuongpro.listSuppliers.invalidate();
      toast.success('Đã lưu cấu hình XuongPro');
    },
    onError: (err) => toast.error(err.message),
  });

  const {
    data: suppliers,
    isFetching: suppliersFetching,
    refetch: refetchSuppliers,
    error: suppliersError,
  } = trpc.xuongpro.listSuppliers.useQuery(
    { refresh: true },
    { enabled: false, retry: false }
  );

  const toggleType = (id: string) => {
    setLinkedIds((prev) => (prev.includes(id) ? prev.filter((t) => t !== id) : [...prev, id]));
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  const types = (expenseTypes as any[]) || [];

  return (
    <div className="space-y-4 max-w-2xl">
      <div className="flex items-center gap-2">
        <Link2 className="w-5 h-5 text-emerald-600" />
        <h1 className="text-xl font-bold">Liên kết XuongPro</h1>
        {config?.enabled ? (
          <Badge variant="outline" className="text-green-600 border-green-300">Đang bật</Badge>
        ) : (
          <Badge variant="outline" className="text-muted-foreground">Đang tắt</Badge>
        )}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Kết nối</CardTitle>
          <CardDescription>
            Khi bật, phiếu chi có chọn nhà cung cấp sẽ tự tạo phiếu thanh toán bên XuongPro,
            để công nợ nhà cung cấp luôn khớp.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <label className="flex items-center gap-2 cursor-pointer">
            <Checkbox checked={enabled} onCheckedChange={(v) => setEnabled(!!v)} />
            <span className="text-sm font-medium">Bật liên kết XuongPro</span>
          </label>

          <div className="space-y-1.5">
            <Label htmlFor="webhookBaseUrl">Địa chỉ Cloud Functions XuongPro</Label>
            <Input
              id="webhookBaseUrl"
              value={webhookBaseUrl}
              onChange={(e) => setWebhookBaseUrl(e.target.value)}
              placeholder="https://asia-southeast1-xuongpro.cloudfunctions.net"
            />
            <p className="text-xs text-muted-foreground">
              Khóa bí mật không nhập ở đây — nó nằm trong biến môi trường máy chủ
              (XUONGPRO_WEBHOOK_SECRET) để không bị lộ ra trình duyệt.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => refetchSuppliers()}
              disabled={suppliersFetching || !enabled}
            >
              {suppliersFetching ? (
                <Loader2 className="w-4 h-4 mr-1 animate-spin" />
              ) : (
                <RefreshCw className="w-4 h-4 mr-1" />
              )}
              Kiểm tra kết nối
            </Button>
            {suppliers && suppliers.length > 0 && (
              <span className="text-xs text-green-600">
                Kết nối OK — {suppliers.length} nhà cung cấp
              </span>
            )}
            {suppliers && suppliers.length === 0 && (
              <span className="flex items-center gap-1 text-xs text-orange-600">
                <AlertCircle className="w-3 h-3" />
                Kết nối được nhưng XuongPro không trả về nhà cung cấp nào.
              </span>
            )}
            {suppliersError && (
              <span className="flex items-center gap-1 text-xs text-red-600">
                <AlertCircle className="w-3 h-3" />
                {suppliersError.message}
              </span>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Loại chi được liên kết</CardTitle>
          <CardDescription>
            Chỉ những loại chi tick ở đây mới hiện ô chọn nhà cung cấp khi thêm phiếu chi.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {types.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Chưa có loại chi nào. Tạo ở mục Loại chi trước.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {types.map((t: any) => (
                <label
                  key={t.id}
                  className="flex items-center gap-2 rounded-md border p-2 cursor-pointer hover:bg-accent/50"
                >
                  <Checkbox
                    checked={linkedIds.includes(t.id)}
                    onCheckedChange={() => toggleType(t.id)}
                  />
                  <span className="text-sm">{t.name}</span>
                </label>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Button
        className="w-full sm:w-auto min-h-[44px]"
        onClick={() =>
          updateMutation.mutate({
            enabled,
            webhookBaseUrl: webhookBaseUrl.trim(),
            linkedExpenseTypeIds: linkedIds,
          })
        }
        disabled={updateMutation.isPending}
      >
        {updateMutation.isPending && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
        Lưu cấu hình
      </Button>
    </div>
  );
}
