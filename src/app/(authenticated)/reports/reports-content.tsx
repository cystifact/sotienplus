'use client';

import { useState, useCallback } from 'react';
import { trpc } from '@/lib/trpc';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Loader2, BarChart3, Upload, ChevronRight, Home } from 'lucide-react';
import { toast } from 'sonner';
import { formatNumber, cn } from '@/lib/utils';
import { useCurrentUserPermissions } from '@/hooks/use-current-user-permissions';
import { SOTIENPLUS_CUTOFF_DATE } from '@/lib/kiotviet-sync-config';

function getVietnamNow() {
  const s = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' });
  const [y, m] = s.split('-').map(Number);
  return { year: y, month: m };
}

const _now = getVietnamNow();

function buildMonthOptions() {
  const options: { value: string; label: string }[] = [];
  for (let y = 2025; y <= _now.year; y++) {
    const maxMonth = y === _now.year ? _now.month : 12;
    for (let m = 1; m <= maxMonth; m++) {
      const value = `${y}-${String(m).padStart(2, '0')}`;
      options.push({ value, label: `Tháng ${m}/${y}` });
    }
  }
  return options.reverse();
}

function buildYearOptions() {
  const options: number[] = [];
  for (let y = 2025; y <= _now.year; y++) {
    options.push(y);
  }
  return options.reverse();
}

const monthOptions = buildMonthOptions();
const yearOptions = buildYearOptions();

/** Format large numbers compactly for mobile: 9.161.440.344 → 9,16tỷ, 233.128.447 → 233,1tr */
function formatCompact(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return sign + (abs / 1_000_000_000).toFixed(2).replace('.', ',') + 'tỷ';
  }
  if (abs >= 1_000_000) {
    return sign + (abs / 1_000_000).toFixed(1).replace('.', ',') + 'tr';
  }
  if (abs >= 1_000) {
    return sign + (abs / 1_000).toFixed(0) + 'k';
  }
  return String(value);
}

export default function ReportsContent() {
  const currentMonth = `${_now.year}-${String(_now.month).padStart(2, '0')}`;

  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [selectedYear, setSelectedYear] = useState(_now.year);
  const [viewMode, setViewMode] = useState<'month' | 'year'>('month');
  const [importStart, setImportStart] = useState('2025-01-01');
  const [importEnd, setImportEnd] = useState('2026-02-14');

  // Expense detail dialog
  const [detailMonth, setDetailMonth] = useState('');
  const [detailCategory, setDetailCategory] = useState<string | undefined>(undefined);
  const [detailOpen, setDetailOpen] = useState(false);
  const [expandedGroup, setExpandedGroup] = useState<string | null>(null);

  const { role } = useCurrentUserPermissions();
  const isAdmin = role === 'admin';
  const trpcUtils = trpc.useUtils();

  // Format "2026-02-15" → "15/02/2026" for user-facing labels.
  const formatCutoff = (iso: string) => {
    const [y, m, d] = iso.split('-');
    return `${d}/${m}/${y}`;
  };
  const cutoffLabel = formatCutoff(SOTIENPLUS_CUTOFF_DATE);

  const monthlyQuery = trpc.reports.monthlySummary.useQuery(
    { month: selectedMonth },
    { enabled: viewMode === 'month' }
  );

  const yearlyQuery = trpc.reports.yearlyOverview.useQuery(
    { year: selectedYear },
    { enabled: viewMode === 'year' }
  );

  const expenseDetailQuery = trpc.reports.expenseDetail.useQuery(
    { month: detailMonth, category: detailCategory },
    { enabled: detailOpen && !!detailMonth }
  );

  const importMutation = trpc.reports.importFromKiotViet.useMutation({
    onSuccess: async (data) => {
      const totalNew = data.importedIncome + data.importedExpenses;
      const totalUpdated = data.updatedIncome + data.updatedExpenses;
      const totalDeleted = data.deletedIncome + data.deletedExpenses;
      toast.success(
        `Sync xong! Mới: ${totalNew}, Cập nhật: ${totalUpdated}, Xoá: ${totalDeleted}, Trùng: ${data.skippedDuplicates}`
      );
      await Promise.all([
        trpcUtils.reports.monthlySummary.invalidate(),
        trpcUtils.reports.yearlyOverview.invalidate(),
        trpcUtils.reports.expenseDetail.invalidate(),
      ]);
    },
    onError: (err) => {
      toast.error(`Import lỗi: ${err.message}`);
    },
  });

  const cleanupMutation = trpc.reports.cleanupPostCutoffKvImports.useMutation({
    onSuccess: async (data) => {
      toast.success(
        `Dọn xong! Xoá ${data.deletedIncome} thu + ${data.deletedExpenses} chi (từ ${formatCutoff(data.cutoff)}). Giữ ${data.keptSupplierPayments} phiếu NCC.`
      );
      await Promise.all([
        trpcUtils.reports.monthlySummary.invalidate(),
        trpcUtils.reports.yearlyOverview.invalidate(),
        trpcUtils.reports.expenseDetail.invalidate(),
      ]);
    },
    onError: (err) => {
      toast.error(`Dọn lỗi: ${err.message}`);
    },
  });

  const openExpenseDetail = useCallback((month: string, category?: string) => {
    setDetailMonth(month);
    setDetailCategory(category);
    setExpandedGroup(null);
    setDetailOpen(true);
  }, []);

  const formatMonth = (month: string) => {
    const [y, m] = month.split('-');
    return `${parseInt(m)}/${y}`;
  };

  return (
    <div className="container-optimized py-4 pb-20 md:pb-4 space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-lg md:text-xl font-bold flex items-center gap-2 shrink-0">
          <BarChart3 className="h-5 w-5 hidden md:block" />
          Báo cáo
        </h1>
        <div className="flex items-center gap-2">
          {/* Month/Year selector — inline with header on mobile */}
          {viewMode === 'month' ? (
            <Select value={selectedMonth} onValueChange={setSelectedMonth}>
              <SelectTrigger className="w-[150px] md:w-[200px] h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {monthOptions.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <Select value={String(selectedYear)} onValueChange={(v) => setSelectedYear(Number(v))}>
              <SelectTrigger className="w-[120px] md:w-[200px] h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {yearOptions.map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    Năm {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <div className="flex">
            <Button
              variant={viewMode === 'month' ? 'default' : 'outline'}
              size="sm"
              className="rounded-r-none h-9 text-xs md:text-sm"
              onClick={() => setViewMode('month')}
            >
              Tháng
            </Button>
            <Button
              variant={viewMode === 'year' ? 'default' : 'outline'}
              size="sm"
              className="rounded-l-none h-9 text-xs md:text-sm"
              onClick={() => setViewMode('year')}
            >
              Năm
            </Button>
          </div>
        </div>
      </div>

      {/* Monthly view */}
      {viewMode === 'month' && (
        <>
          {monthlyQuery.isLoading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : monthlyQuery.data ? (
            <>
              {/* Summary cards */}
              <div className={cn(
                'grid gap-2 md:gap-3',
                monthlyQuery.data.personalExpenses.total > 0 ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-3'
              )}>
                <Card>
                  <CardContent className="pt-3 pb-2 px-3 md:pt-4 md:pb-3 md:px-4">
                    <p className="text-[10px] md:text-xs text-muted-foreground mb-0.5">Tổng thu</p>
                    <p className="text-sm md:text-lg font-bold text-green-600 leading-tight">
                      <span className="md:hidden">{formatCompact(monthlyQuery.data.income.total)}</span>
                      <span className="hidden md:inline">{formatNumber(monthlyQuery.data.income.total)}đ</span>
                    </p>
                    <p className="text-[10px] md:text-xs text-muted-foreground">
                      {monthlyQuery.data.income.count} bản ghi
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="pt-3 pb-2 px-3 md:pt-4 md:pb-3 md:px-4">
                    <p className="text-[10px] md:text-xs text-muted-foreground mb-0.5">Chi kinh doanh</p>
                    <button
                      className="text-sm md:text-lg font-bold text-red-600 leading-tight hover:underline text-left"
                      onClick={() => openExpenseDetail(selectedMonth)}
                    >
                      <span className="md:hidden">{formatCompact(monthlyQuery.data.expenses.total)}</span>
                      <span className="hidden md:inline">{formatNumber(monthlyQuery.data.expenses.total)}đ</span>
                    </button>
                    <p className="text-[10px] md:text-xs text-muted-foreground">
                      {monthlyQuery.data.expenses.count} bản ghi
                    </p>
                  </CardContent>
                </Card>
                {monthlyQuery.data.personalExpenses.total > 0 && (
                  <Card className="border-dashed">
                    <CardContent className="pt-3 pb-2 px-3 md:pt-4 md:pb-3 md:px-4">
                      <p className="text-[10px] md:text-xs text-muted-foreground mb-0.5 flex items-center gap-1">
                        <Home className="h-3 w-3" />Chi gia đình
                      </p>
                      <button
                        className="text-sm md:text-lg font-bold text-orange-600 leading-tight hover:underline text-left"
                        onClick={() => openExpenseDetail(selectedMonth, 'Gia Đình')}
                      >
                        <span className="md:hidden">{formatCompact(monthlyQuery.data.personalExpenses.total)}</span>
                        <span className="hidden md:inline">{formatNumber(monthlyQuery.data.personalExpenses.total)}đ</span>
                      </button>
                      <p className="text-[10px] md:text-xs text-muted-foreground">
                        {monthlyQuery.data.personalExpenses.count} bản ghi
                      </p>
                    </CardContent>
                  </Card>
                )}
                <Card>
                  <CardContent className="pt-3 pb-2 px-3 md:pt-4 md:pb-3 md:px-4">
                    <p className="text-[10px] md:text-xs text-muted-foreground mb-0.5">Lãi ròng</p>
                    <p className={cn(
                      'text-sm md:text-lg font-bold leading-tight',
                      monthlyQuery.data.net >= 0 ? 'text-blue-600' : 'text-red-600'
                    )}>
                      <span className="md:hidden">{monthlyQuery.data.net >= 0 ? '+' : ''}{formatCompact(monthlyQuery.data.net)}</span>
                      <span className="hidden md:inline">{monthlyQuery.data.net >= 0 ? '+' : ''}{formatNumber(monthlyQuery.data.net)}đ</span>
                    </p>
                  </CardContent>
                </Card>
              </div>

              {/* Expense breakdown by category */}
              {monthlyQuery.data.expenses.byCategory.length > 0 && (
                <Card>
                  <CardContent className="pt-3 md:pt-4 px-0">
                    <h3 className="font-semibold mb-2 px-3 md:px-4 text-sm md:text-base">Chi phí theo loại</h3>
                    <div>
                      {monthlyQuery.data.expenses.byCategory.map((cat) => (
                        <button
                          key={cat.name}
                          type="button"
                          className="flex w-full items-center justify-between py-2.5 md:py-3 px-3 md:px-4 text-left border-b last:border-b-0 hover:bg-accent/50 transition-colors active:bg-accent/70"
                          onClick={() => openExpenseDetail(selectedMonth, cat.name)}
                        >
                          <div className="flex-1 min-w-0 mr-2">
                            <p className="font-medium text-sm truncate">{cat.name}</p>
                            <p className="text-[10px] md:text-xs text-muted-foreground">{cat.count} phiếu chi</p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-semibold text-sm">{formatNumber(cat.amount)}đ</p>
                            <p className="text-[10px] md:text-xs text-muted-foreground">
                              {monthlyQuery.data!.expenses.total > 0
                                ? ((cat.amount / monthlyQuery.data!.expenses.total) * 100).toFixed(1)
                                : '0'}%
                            </p>
                          </div>
                          <ChevronRight className="h-4 w-4 text-muted-foreground ml-1 shrink-0" />
                        </button>
                      ))}
                    </div>
                  </CardContent>
                </Card>
              )}
            </>
          ) : null}
        </>
      )}

      {/* Yearly view — mobile card layout, desktop table */}
      {viewMode === 'year' && (
        <>
          {yearlyQuery.isLoading ? (
            <div className="flex justify-center py-10">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
          ) : yearlyQuery.data ? (
            <>
              {/* Mobile: card list */}
              <div className="space-y-2 md:hidden">
                {yearlyQuery.data.months.map((m) => {
                  if (m.income === 0 && m.expenses === 0) return null;
                  return (
                    <button
                      key={m.month}
                      className="w-full text-left"
                      onClick={() => { setSelectedMonth(m.month); setViewMode('month'); }}
                    >
                      <Card className="hover:bg-accent/30 transition-colors active:bg-accent/50">
                        <CardContent className="py-3 px-3">
                          <div className="flex items-center justify-between mb-1.5">
                            <span className="font-semibold text-sm">Tháng {parseInt(m.month.split('-')[1])}</span>
                            <span className={cn(
                              'font-bold text-sm',
                              m.net >= 0 ? 'text-blue-600' : 'text-red-600'
                            )}>
                              {m.net > 0 ? '+' : ''}{formatCompact(m.net)}
                            </span>
                          </div>
                          <div className="flex justify-between text-xs text-muted-foreground">
                            <span>Thu: <span className="text-green-600 font-medium">{formatCompact(m.income)}</span></span>
                            <span>Chi: <span className="text-red-600 font-medium">{formatCompact(m.expenses)}</span></span>
                          </div>
                        </CardContent>
                      </Card>
                    </button>
                  );
                })}
                {/* Total card */}
                <Card className="border-2">
                  <CardContent className="py-3 px-3">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-bold text-sm">Tổng năm {selectedYear}</span>
                      <span className={cn(
                        'font-bold text-sm',
                        yearlyQuery.data.months.reduce((s, m) => s + m.net, 0) >= 0 ? 'text-blue-600' : 'text-red-600'
                      )}>
                        {formatCompact(yearlyQuery.data.months.reduce((s, m) => s + m.net, 0))}
                      </span>
                    </div>
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>Thu: <span className="text-green-600 font-medium">{formatCompact(yearlyQuery.data.months.reduce((s, m) => s + m.income, 0))}</span></span>
                      <span>Chi: <span className="text-red-600 font-medium">{formatCompact(yearlyQuery.data.months.reduce((s, m) => s + m.expenses, 0))}</span></span>
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Desktop: table */}
              <Card className="hidden md:block">
                <CardContent className="pt-4">
                  <h3 className="font-semibold mb-3">Tổng quan năm {selectedYear}</h3>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Tháng</TableHead>
                        <TableHead className="text-right">Thu</TableHead>
                        <TableHead className="text-right">Chi</TableHead>
                        <TableHead className="text-right">Lãi ròng</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {yearlyQuery.data.months.map((m) => (
                        <TableRow
                          key={m.month}
                          className="cursor-pointer hover:bg-accent/50"
                          onClick={() => { setSelectedMonth(m.month); setViewMode('month'); }}
                        >
                          <TableCell className="font-medium">T{parseInt(m.month.split('-')[1])}</TableCell>
                          <TableCell className="text-right text-green-600">
                            {m.income > 0 ? formatNumber(m.income) + 'đ' : '-'}
                          </TableCell>
                          <TableCell className="text-right text-red-600">
                            {m.expenses > 0 ? formatNumber(m.expenses) + 'đ' : '-'}
                          </TableCell>
                          <TableCell className={cn('text-right font-medium', m.net >= 0 ? 'text-blue-600' : 'text-red-600')}>
                            {m.income === 0 && m.expenses === 0 ? '-' : `${m.net >= 0 ? '+' : ''}${formatNumber(m.net)}đ`}
                          </TableCell>
                        </TableRow>
                      ))}
                      <TableRow className="font-bold border-t-2">
                        <TableCell>Tổng</TableCell>
                        <TableCell className="text-right text-green-600">
                          {formatNumber(yearlyQuery.data.months.reduce((s, m) => s + m.income, 0))}đ
                        </TableCell>
                        <TableCell className="text-right text-red-600">
                          {formatNumber(yearlyQuery.data.months.reduce((s, m) => s + m.expenses, 0))}đ
                        </TableCell>
                        <TableCell className={cn('text-right', yearlyQuery.data.months.reduce((s, m) => s + m.net, 0) >= 0 ? 'text-blue-600' : 'text-red-600')}>
                          {formatNumber(yearlyQuery.data.months.reduce((s, m) => s + m.net, 0))}đ
                        </TableCell>
                      </TableRow>
                    </TableBody>
                  </Table>
                </CardContent>
              </Card>
            </>
          ) : null}
        </>
      )}

      {/* Import section — admin only */}
      {isAdmin && (
        <Card>
          <CardContent className="pt-3 md:pt-4">
            <h3 className="font-semibold mb-3 flex items-center gap-2 text-sm md:text-base">
              <Upload className="h-4 w-4" />
              Nhập từ KiotViet
            </h3>
            <div className="flex flex-col sm:flex-row sm:items-end gap-2 sm:gap-3">
              <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-3">
                <div>
                  <label className="text-[10px] md:text-xs text-muted-foreground">Từ ngày</label>
                  <input
                    type="date"
                    value={importStart}
                    onChange={(e) => setImportStart(e.target.value)}
                    className="block mt-1 border rounded px-2 py-1.5 text-sm w-full"
                  />
                </div>
                <div>
                  <label className="text-[10px] md:text-xs text-muted-foreground">Đến ngày</label>
                  <input
                    type="date"
                    value={importEnd}
                    onChange={(e) => setImportEnd(e.target.value)}
                    className="block mt-1 border rounded px-2 py-1.5 text-sm w-full"
                  />
                </div>
              </div>
              <Button
                onClick={() => importMutation.mutate({ startDate: importStart, endDate: importEnd })}
                disabled={importMutation.isPending}
                size="sm"
                className="w-full sm:w-auto"
              >
                {importMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Đang nhập...
                  </>
                ) : (
                  'Nhập dữ liệu'
                )}
              </Button>
            </div>
            {importMutation.data && (
              <p className="mt-2 text-xs md:text-sm text-muted-foreground">
                Thu: {importMutation.data.importedIncome}, Chi: {importMutation.data.importedExpenses},
                Trùng: {importMutation.data.skippedDuplicates}
              </p>
            )}

            {/* One-time cleanup: remove KV imports after cutoff that duplicate manual entries */}
            <div className="mt-4 pt-3 border-t">
              <p className="text-[10px] md:text-xs text-muted-foreground mb-2">
                Dọn các phiếu KiotViet import từ {cutoffLabel} trở đi không phải "Tiền trả NCC"
                (trùng với bản ghi bạn đã nhập tay). Không ảnh hưởng phiếu NCC.
              </p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  if (confirm(`Soft-delete tất cả bản ghi KiotViet import từ ${cutoffLabel} trở đi (trừ phiếu NCC)?\n\nKhông thể undo từ UI.`)) {
                    cleanupMutation.mutate();
                  }
                }}
                disabled={cleanupMutation.isPending}
                className="w-full sm:w-auto"
              >
                {cleanupMutation.isPending ? (
                  <>
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                    Đang dọn...
                  </>
                ) : (
                  'Dọn dữ liệu trùng'
                )}
              </Button>
              {cleanupMutation.data && (
                <p className="mt-2 text-xs md:text-sm text-muted-foreground">
                  Xoá: {cleanupMutation.data.deletedIncome} thu + {cleanupMutation.data.deletedExpenses} chi.
                  Giữ lại {cleanupMutation.data.keptSupplierPayments} phiếu NCC.
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {/* Expense Detail Dialog — full screen on mobile */}
      <Dialog open={detailOpen} onOpenChange={setDetailOpen}>
        <DialogContent className="p-0 w-[calc(100%-2rem)] md:w-full max-w-lg md:max-w-2xl rounded-xl flex flex-col max-h-[80vh] md:max-h-[85vh] [&>button:last-child]:hidden">
          <DialogHeader className="px-4 md:px-6 py-3 md:py-4 border-b shrink-0">
            <DialogTitle className="flex items-center justify-between pt-1 gap-2">
              <div className="min-w-0">
                <p className="text-base md:text-lg font-semibold truncate">{detailCategory || 'Tất cả chi phí'}</p>
                <p className="text-xs font-normal text-muted-foreground">
                  Tháng {detailMonth ? formatMonth(detailMonth) : ''}
                </p>
              </div>
              {expenseDetailQuery.data && (
                <span className="text-base md:text-lg font-bold text-red-600 shrink-0">
                  {formatNumber(expenseDetailQuery.data.groups.reduce((s, g) => s + g.total, 0))}đ
                </span>
              )}
            </DialogTitle>
          </DialogHeader>

          <div className="flex-1 overflow-y-auto">
            {expenseDetailQuery.isLoading && (
              <div className="flex justify-center py-12">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            )}

            {expenseDetailQuery.data && expenseDetailQuery.data.groups.length === 0 && (
              <div className="rounded-md bg-muted m-4 p-8 text-center text-muted-foreground text-sm">
                Không có phiếu chi nào.
              </div>
            )}

            {expenseDetailQuery.data && expenseDetailQuery.data.groups.length === 1 && (
              <div className="divide-y">
                {expenseDetailQuery.data.groups[0].entries.map((entry: any) => (
                  <div key={entry.id} className="flex items-start justify-between px-4 md:px-6 py-2.5">
                    <div className="min-w-0 flex-1 mr-3">
                      <p className="text-sm truncate">{entry.notes || 'Không có ghi chú'}</p>
                      <p className="text-[10px] md:text-xs text-muted-foreground">
                        {entry.date ? entry.date.substring(8, 10) + '/' + entry.date.substring(5, 7) : ''}
                      </p>
                    </div>
                    <span className="font-medium text-sm shrink-0">{formatNumber(entry.amount)}đ</span>
                  </div>
                ))}
              </div>
            )}

            {expenseDetailQuery.data && expenseDetailQuery.data.groups.length > 1 && (
              <div className="divide-y">
                {expenseDetailQuery.data.groups.map((group) => {
                  const isExpanded = expandedGroup === group.category;
                  return (
                    <div key={group.category}>
                      <button
                        type="button"
                        className="flex w-full items-center justify-between px-4 md:px-6 py-2.5 text-left hover:bg-accent/50 transition-colors active:bg-accent/70"
                        onClick={() => setExpandedGroup(isExpanded ? null : group.category)}
                      >
                        <div className="min-w-0 flex-1 mr-3">
                          <p className="text-sm truncate font-medium">{group.category}</p>
                          <p className="text-[10px] md:text-xs text-muted-foreground">
                            {group.entries.length} khoản
                          </p>
                        </div>
                        <span className="font-semibold text-sm shrink-0 mr-1">{formatNumber(group.total)}đ</span>
                        <ChevronRight className={cn('h-4 w-4 text-muted-foreground shrink-0 transition-transform', isExpanded && 'rotate-90')} />
                      </button>
                      {isExpanded && (
                        <div className="divide-y bg-muted/30">
                          {group.entries.map((entry: any) => (
                            <div key={entry.id} className="flex items-start justify-between pl-7 pr-4 md:pl-9 md:pr-6 py-2">
                              <div className="min-w-0 flex-1 mr-3">
                                <p className="text-sm truncate">{entry.notes || 'Không có ghi chú'}</p>
                                <p className="text-[10px] md:text-xs text-muted-foreground">
                                  {entry.date ? entry.date.substring(8, 10) + '/' + entry.date.substring(5, 7) : ''}
                                </p>
                              </div>
                              <span className="font-medium text-sm shrink-0">{formatNumber(entry.amount)}đ</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
