'use client';

import { useEffect, useMemo, useState } from 'react';
import { trpc } from '@/lib/trpc';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { NumberInput } from '@/components/ui/number-input';
import { ViDateInput } from '@/components/ui/vi-date-input';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { PlusCircle, AlertTriangle, Trash2, Landmark, ChevronDown, ChevronUp, ChevronsUpDown, CalendarRange } from 'lucide-react';
import { toast } from 'sonner';
import { useCurrentUserPermissions } from '@/hooks/use-current-user-permissions';
import { addMonthsISO, cn, estimateInterest, formatCurrency, formatDate, getTodayISO } from '@/lib/utils';

interface LoanData {
  id: string;
  contractCode: string;
  borrowerName?: string | null;
  bankName?: string | null;
  accountNumber?: string | null;
  currentBalance: number;
  nextDueDate: string;
  startDate?: string | null;
  termMonths?: number | null;
  interestRatePercent?: number | null;
  notes?: string | null;
  isActive: boolean;
}

interface LoanTransactionData {
  id: string;
  loanId: string | null;
  date: string;
  type: 'disbursement' | 'repayment';
  amount: number;
  counterpartyName?: string | null;
  bankName?: string | null;
  accountNumber?: string | null;
  notes?: string | null;
  source: 'import' | 'manual';
}

function formatMonthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split('-');
  return `Tháng ${Number(m)}/${y}`;
}

function daysUntil(dateStr: string): number {
  const today = new Date(getTodayISO());
  const due = new Date(dateStr);
  return Math.round((due.getTime() - today.getTime()) / 86400000);
}

function DueBadge({ dateStr }: { dateStr: string }) {
  const days = daysUntil(dateStr);
  if (days < 0) {
    return <Badge variant="destructive" className="whitespace-nowrap">Quá hạn {Math.abs(days)} ngày</Badge>;
  }
  if (days <= 7) {
    return (
      <Badge className="whitespace-nowrap bg-amber-100 text-amber-800 hover:bg-amber-100">
        Còn {days} ngày
      </Badge>
    );
  }
  return <Badge variant="secondary" className="whitespace-nowrap">Còn {days} ngày</Badge>;
}

const LOANS_PROFILE_STORAGE_KEY = 'sotienplus-loans-profile';
const CLOSED_PAGE_SIZE = 10;

/** Groups loans into "who owes whom" portfolios — a personal loan under one bank is a
 * completely different book from a company loan under another bank. */
function profileKeyOf(l: Pick<LoanData, 'borrowerName' | 'bankName'>): string {
  return `${l.borrowerName || 'Chưa đặt tên'}||${l.bankName || 'Chưa rõ ngân hàng'}`;
}

type SortColumn = 'contractCode' | 'currentBalance' | 'interestRatePercent' | 'monthlyInterest' | 'nextDueDate' | 'notes';
type SortState = { column: SortColumn; dir: 'asc' | 'desc' };

function monthlyInterestOf(l: LoanData, today: string): number | null {
  return l.interestRatePercent ? estimateInterest(l.currentBalance, l.interestRatePercent, today).amount : null;
}

/** Missing values (no rate, no note) always sort to the bottom, regardless of direction —
 * only the non-missing values actually swap order between asc/desc. */
function sortLoans(
  loans: LoanData[],
  sort: SortState,
  today: string,
  amountOf: (l: LoanData) => number = (l) => l.currentBalance
): LoanData[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...loans].sort((a, b) => {
    switch (sort.column) {
      case 'contractCode':
        return sign * a.contractCode.localeCompare(b.contractCode);
      case 'currentBalance':
        return sign * (amountOf(a) - amountOf(b));
      case 'nextDueDate':
        return sign * a.nextDueDate.localeCompare(b.nextDueDate);
      case 'interestRatePercent': {
        const av = a.interestRatePercent ?? null;
        const bv = b.interestRatePercent ?? null;
        if (av === null && bv === null) return 0;
        if (av === null) return 1;
        if (bv === null) return -1;
        return sign * (av - bv);
      }
      case 'monthlyInterest': {
        const av = monthlyInterestOf(a, today);
        const bv = monthlyInterestOf(b, today);
        if (av === null && bv === null) return 0;
        if (av === null) return 1;
        if (bv === null) return -1;
        return sign * (av - bv);
      }
      case 'notes': {
        const av = a.notes || '';
        const bv = b.notes || '';
        if (!av && !bv) return 0;
        if (!av) return 1;
        if (!bv) return -1;
        return sign * av.localeCompare(bv);
      }
      default:
        return 0;
    }
  });
}

export default function LoansPage() {
  const { hasPermission, isLoading } = useCurrentUserPermissions();

  if (isLoading) {
    return (
      <div className="flex items-center justify-center py-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
      </div>
    );
  }

  if (!hasPermission('loans', 'view')) {
    return (
      <div className="text-center py-8 text-muted-foreground">
        Bạn không có quyền truy cập trang này.
      </div>
    );
  }

  return (
    <LoansContent
      canCreate={hasPermission('loans', 'create')}
      canEdit={hasPermission('loans', 'edit')}
      canDelete={hasPermission('loans', 'delete')}
    />
  );
}

function LoansContent({ canCreate, canEdit, canDelete }: { canCreate: boolean; canEdit: boolean; canDelete: boolean }) {
  const utils = trpc.useUtils();
  const { data: loans, isLoading } = trpc.loans.list.useQuery();

  const [selectedLoan, setSelectedLoan] = useState<LoanData | null>(null);
  const [newLoanOpen, setNewLoanOpen] = useState(false);
  const [dueSoonDialogOpen, setDueSoonDialogOpen] = useState(false);
  const [sort, setSort] = useState<SortState>({ column: 'nextDueDate', dir: 'asc' });

  const handleSort = (column: SortColumn) => {
    setSort((prev) => prev.column === column
      ? { column, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
      : { column, dir: 'asc' });
  };
  const [profileKey, setProfileKey] = useState<string | null>(null);

  const allLoans = (loans as LoanData[] | undefined) || [];
  const profiles = useMemo(() => {
    const map = new Map<string, { key: string; label: string }>();
    for (const l of allLoans) {
      const key = profileKeyOf(l);
      if (!map.has(key)) {
        map.set(key, { key, label: `${l.borrowerName || 'Chưa đặt tên'} · ${l.bankName || 'Chưa rõ ngân hàng'}` });
      }
    }
    return Array.from(map.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [allLoans]);

  // Pick the current portfolio once loans load: whatever was last viewed (persisted per
  // browser), falling back to the first one — never blend two portfolios together.
  useEffect(() => {
    if (profileKey || profiles.length === 0) return;
    let saved: string | null = null;
    try { saved = localStorage.getItem(LOANS_PROFILE_STORAGE_KEY); } catch { /* ignore */ }
    setProfileKey(profiles.some((p) => p.key === saved) ? saved! : profiles[0].key);
  }, [profiles, profileKey]);

  const handleProfileChange = (key: string) => {
    setProfileKey(key);
    try { localStorage.setItem(LOANS_PROFILE_STORAGE_KEY, key); } catch { /* ignore */ }
  };

  const typedLoans = useMemo(
    () => profileKey ? allLoans.filter((l) => profileKeyOf(l) === profileKey) : [],
    [allLoans, profileKey]
  );
  const activeLoans = useMemo(() => typedLoans.filter((l) => l.isActive), [typedLoans]);
  const closedLoans = useMemo(() => typedLoans.filter((l) => !l.isActive), [typedLoans]);

  const totalBalance = useMemo(
    () => activeLoans.reduce((sum, l) => sum + (l.currentBalance || 0), 0),
    [activeLoans]
  );
  const dueSoon = useMemo(
    () => activeLoans.filter((l) => daysUntil(l.nextDueDate) <= 7).sort((a, b) => daysUntil(a.nextDueDate) - daysUntil(b.nextDueDate)),
    [activeLoans]
  );

  const monthlyBreakdown = useMemo(() => {
    const byMonth = new Map<string, LoanData[]>();
    for (const l of activeLoans) {
      const month = l.nextDueDate.slice(0, 7); // YYYY-MM
      const arr = byMonth.get(month) || [];
      arr.push(l);
      byMonth.set(month, arr);
    }
    return Array.from(byMonth.entries())
      .map(([month, monthLoans]) => ({
        month,
        label: formatMonthLabel(month),
        totalBalance: monthLoans.reduce((sum, l) => sum + l.currentBalance, 0),
        loans: [...monthLoans].sort((a, b) => a.nextDueDate.localeCompare(b.nextDueDate)),
      }))
      .sort((a, b) => a.month.localeCompare(b.month));
  }, [activeLoans]);
  const [expandedMonths, setExpandedMonths] = useState<Set<string>>(new Set());
  const toggleMonth = (month: string) => {
    setExpandedMonths((prev) => {
      const next = new Set(prev);
      if (next.has(month)) next.delete(month); else next.add(month);
      return next;
    });
  };

  const today = getTodayISO();
  const loansWithRate = useMemo(() => activeLoans.filter((l) => !!l.interestRatePercent), [activeLoans]);
  const interestEstimate = useMemo(
    () => loansWithRate.reduce((sum, l) => sum + estimateInterest(l.currentBalance, l.interestRatePercent!, today).amount, 0),
    [loansWithRate, today]
  );
  const missingRateCount = activeLoans.length - loansWithRate.length;

  const [closedExpanded, setClosedExpanded] = useState(false);
  const [closedPage, setClosedPage] = useState(0);
  useEffect(() => { setClosedPage(0); }, [profileKey]);

  const closedLoanIds = useMemo(() => closedLoans.map((l) => l.id), [closedLoans]);
  const { data: totalRepaidMap } = trpc.loans.getTotalRepaid.useQuery(
    { loanIds: closedLoanIds },
    { enabled: closedExpanded && closedLoanIds.length > 0 }
  );
  // A settled loan's "Dư nợ" is meaningless (it's whatever balance happened to be left when
  // closed) — show the total ever disbursed instead: currentBalance + everything repaid.
  const closedAmountOf = useMemo(() => {
    const map = totalRepaidMap || {};
    return (l: LoanData) => l.currentBalance + (map[l.id] || 0);
  }, [totalRepaidMap]);

  const closedSorted = useMemo(
    () => sortLoans(closedLoans, sort, today, closedAmountOf),
    [closedLoans, sort, today, closedAmountOf]
  );
  const closedTotalPages = Math.max(1, Math.ceil(closedSorted.length / CLOSED_PAGE_SIZE));
  const closedPageClamped = Math.min(closedPage, closedTotalPages - 1);
  const closedPageItems = useMemo(
    () => closedSorted.slice(closedPageClamped * CLOSED_PAGE_SIZE, closedPageClamped * CLOSED_PAGE_SIZE + CLOSED_PAGE_SIZE),
    [closedSorted, closedPageClamped]
  );

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <h1 className="text-lg sm:text-2xl font-bold flex items-center gap-2">
          <Landmark className="w-5 h-5 sm:w-6 sm:h-6" />
          Khoản vay
        </h1>
        <div className="flex items-center gap-2">
          {profileKey && profiles.length > 0 && (
            <Select value={profileKey} onValueChange={handleProfileChange}>
              <SelectTrigger className="w-[220px] h-9">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {profiles.map((p) => (
                  <SelectItem key={p.key} value={p.key}>{p.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {canCreate && (
            <Button size="sm" onClick={() => setNewLoanOpen(true)}>
              <PlusCircle className="w-4 h-4 mr-1" />
              Thêm khoản vay
            </Button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <Card className="col-span-2 sm:col-span-1">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Tổng dư nợ</p>
            <p className="text-lg sm:text-xl font-bold text-primary">{formatCurrency(totalBalance)}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Đang vay</p>
            <p className="text-lg sm:text-xl font-bold">{activeLoans.length} khoản</p>
          </CardContent>
        </Card>
        <Card
          role="button"
          tabIndex={0}
          onClick={() => setDueSoonDialogOpen(true)}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setDueSoonDialogOpen(true); }}
          className="cursor-pointer hover:bg-accent/50 transition-colors"
        >
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Sắp đến hạn (≤7 ngày)</p>
            <p className={cn('text-lg sm:text-xl font-bold', dueSoon.length > 0 && 'text-amber-600')}>
              {dueSoon.length} khoản
            </p>
          </CardContent>
        </Card>
        <Card className="col-span-2 sm:col-span-1">
          <CardContent className="p-4">
            <p className="text-xs text-muted-foreground">Lãi ước tính kỳ này</p>
            <p className="text-lg sm:text-xl font-bold">{formatCurrency(interestEstimate)}</p>
            {missingRateCount > 0 && (
              <p className="text-[11px] text-muted-foreground">{missingRateCount} khoản chưa có lãi suất</p>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={dueSoonDialogOpen} onOpenChange={setDueSoonDialogOpen}>
        <DialogContent className="max-w-lg w-[calc(100%-2rem)] sm:w-full rounded-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              Lịch trả nợ sắp tới
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-2">
            <p className="text-sm font-medium text-amber-800">Sắp đến hạn trong 7 ngày ({dueSoon.length})</p>
            {dueSoon.length > 0 ? (
              <div className="space-y-1">
                {dueSoon.map((l) => (
                  <button
                    key={l.id}
                    onClick={() => { setSelectedLoan(l); setDueSoonDialogOpen(false); }}
                    className="flex w-full flex-col sm:flex-row sm:items-center sm:justify-between gap-1 sm:gap-2 text-sm py-1 text-left hover:underline"
                  >
                    <span className="truncate">
                      HĐ ...{l.contractCode.slice(-6)} — {formatCurrency(l.currentBalance)}
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      {formatDate(l.nextDueDate)}
                      <DueBadge dateStr={l.nextDueDate} />
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Không có khoản nào sắp đến hạn.</p>
            )}
          </div>

          <div className="border-t pt-3 space-y-2">
            <p className="text-sm font-medium flex items-center gap-2">
              <CalendarRange className="w-4 h-4" />
              Tổng hợp theo tháng đến hạn
            </p>
            {monthlyBreakdown.length > 0 ? (
              <div className="space-y-1.5">
                {monthlyBreakdown.map((g) => {
                  const expanded = expandedMonths.has(g.month);
                  return (
                    <div key={g.month} className="rounded-lg border">
                      <button
                        type="button"
                        onClick={() => toggleMonth(g.month)}
                        className="flex w-full items-center justify-between gap-2 p-2.5 text-sm hover:bg-accent/50"
                      >
                        <span className="flex items-center gap-2">
                          {expanded ? <ChevronUp className="w-3.5 h-3.5 shrink-0" /> : <ChevronDown className="w-3.5 h-3.5 shrink-0" />}
                          <span className="font-medium">{g.label}</span>
                          <span className="text-muted-foreground text-xs">({g.loans.length} khoản)</span>
                        </span>
                        <span className="font-semibold shrink-0">{formatCurrency(g.totalBalance)}</span>
                      </button>
                      {expanded && (
                        <div className="border-t px-2.5 py-1.5 space-y-1">
                          {g.loans.map((l) => (
                            <button
                              key={l.id}
                              onClick={() => { setSelectedLoan(l); setDueSoonDialogOpen(false); }}
                              className="flex w-full flex-col sm:flex-row sm:items-center sm:justify-between gap-1 text-xs py-1 text-left hover:underline"
                            >
                              <span className="truncate">
                                HĐ ...{l.contractCode.slice(-6)} — {formatCurrency(l.currentBalance)}
                              </span>
                              <span className="flex items-center gap-2 shrink-0">
                                {formatDate(l.nextDueDate)}
                                <DueBadge dateStr={l.nextDueDate} />
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Chưa có khoản vay nào.</p>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {isLoading ? (
        <div className="flex items-center justify-center py-8">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
        </div>
      ) : activeLoans.length === 0 && closedLoans.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-muted-foreground">
            Chưa có khoản vay nào
          </CardContent>
        </Card>
      ) : (
        <>
          <LoanTable loans={activeLoans} onRowClick={setSelectedLoan} sort={sort} onSort={handleSort} />
          {closedLoans.length > 0 && (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => setClosedExpanded((v) => !v)}
                className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-foreground"
              >
                {closedExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                Đã tất toán ({closedLoans.length})
              </button>
              {closedExpanded && (
                <>
                  <LoanTable
                    loans={closedPageItems}
                    onRowClick={setSelectedLoan}
                    sort={sort}
                    onSort={handleSort}
                    muted
                    closed
                    amountOf={closedAmountOf}
                  />
                  {closedTotalPages > 1 && (
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <p className="text-xs text-muted-foreground">
                        Trang {closedPageClamped + 1}/{closedTotalPages}
                      </p>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={closedPageClamped === 0}
                          onClick={() => setClosedPage((p) => Math.max(0, p - 1))}
                        >
                          Trước
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={closedPageClamped >= closedTotalPages - 1}
                          onClick={() => setClosedPage((p) => p + 1)}
                        >
                          Sau
                        </Button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}

      {selectedLoan && (
        <LoanDetailDialog
          loan={selectedLoan}
          onClose={() => setSelectedLoan(null)}
          canEdit={canEdit}
          canCreate={canCreate}
          canDelete={canDelete}
          onUpdated={() => utils.loans.list.invalidate()}
        />
      )}

      {newLoanOpen && (
        <NewLoanDialog
          defaultBorrowerName={typedLoans[0]?.borrowerName || ''}
          defaultBankName={typedLoans[0]?.bankName || ''}
          onClose={() => setNewLoanOpen(false)}
          onCreated={() => {
            utils.loans.list.invalidate();
            setNewLoanOpen(false);
          }}
        />
      )}
    </div>
  );
}

function SortableHead({
  column, sort, onSort, children, className,
}: {
  column: SortColumn;
  sort: SortState;
  onSort: (column: SortColumn) => void;
  children: React.ReactNode;
  className?: string;
}) {
  const active = sort.column === column;
  return (
    <TableHead className={cn('font-semibold', className)}>
      <button
        type="button"
        onClick={() => onSort(column)}
        className={cn(
          'inline-flex items-center gap-1 hover:text-foreground',
          className?.includes('text-right') && 'flex-row-reverse'
        )}
      >
        {children}
        {active ? (
          sort.dir === 'asc' ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />
        ) : (
          <ChevronsUpDown className="w-3.5 h-3.5 text-muted-foreground/50" />
        )}
      </button>
    </TableHead>
  );
}

function LoanTable({
  loans, onRowClick, sort, onSort, muted, closed, amountOf,
}: {
  loans: LoanData[];
  onRowClick: (l: LoanData) => void;
  sort: SortState;
  onSort: (column: SortColumn) => void;
  muted?: boolean;
  /** Closed loans show the total ever disbursed instead of the "Dư nợ" (outstanding balance)
   * column, since a settled loan's balance is just whatever was left when it was closed. */
  closed?: boolean;
  amountOf?: (l: LoanData) => number;
}) {
  const today = getTodayISO();
  const getAmount = amountOf ?? ((l: LoanData) => l.currentBalance);
  const monthlyInterest = (l: LoanData) => monthlyInterestOf(l, today);
  const sortedLoans = useMemo(() => sortLoans(loans, sort, today, getAmount), [loans, sort, today, getAmount]);

  return (
    <>
      <div className="hidden md:block">
        <Table>
          <TableHeader>
            <TableRow className="bg-primary/10">
              <SortableHead column="contractCode" sort={sort} onSort={onSort}>Mã hợp đồng</SortableHead>
              <SortableHead column="currentBalance" sort={sort} onSort={onSort} className="text-right">{closed ? 'Tổng tiền vay' : 'Dư nợ'}</SortableHead>
              <SortableHead column="interestRatePercent" sort={sort} onSort={onSort} className="text-right">Lãi suất</SortableHead>
              <SortableHead column="monthlyInterest" sort={sort} onSort={onSort} className="text-right">Lãi ước tính/tháng</SortableHead>
              <SortableHead column="nextDueDate" sort={sort} onSort={onSort}>Ngày đến hạn</SortableHead>
              <SortableHead column="notes" sort={sort} onSort={onSort}>Ghi chú</SortableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sortedLoans.map((l) => (
              <TableRow
                key={l.id}
                className={cn('cursor-pointer hover:bg-accent/50', muted && 'opacity-60')}
                onClick={() => onRowClick(l)}
              >
                <TableCell className="font-mono text-sm">{l.contractCode}</TableCell>
                <TableCell className="text-right font-medium">{formatCurrency(getAmount(l))}</TableCell>
                <TableCell className="text-right text-sm">{l.interestRatePercent ? `${l.interestRatePercent}%` : '-'}</TableCell>
                <TableCell className="text-right text-sm">
                  {monthlyInterest(l) !== null ? formatCurrency(monthlyInterest(l)!) : '-'}
                </TableCell>
                <TableCell>
                  <div className="flex items-center gap-2">
                    {formatDate(l.nextDueDate)}
                    {l.isActive && <DueBadge dateStr={l.nextDueDate} />}
                  </div>
                </TableCell>
                <TableCell className="text-sm text-muted-foreground truncate max-w-[200px]">{l.notes || '-'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <div className="md:hidden space-y-2">
        {sortedLoans.map((l) => (
          <Card
            key={l.id}
            className={cn('cursor-pointer hover:bg-accent/50 transition-colors', muted && 'opacity-60')}
            onClick={() => onRowClick(l)}
          >
            <CardContent className="p-3 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-xs truncate">{l.contractCode}</p>
                {l.isActive && <DueBadge dateStr={l.nextDueDate} />}
              </div>
              <div className="flex items-center justify-between gap-2">
                <p className="font-bold text-primary">{formatCurrency(getAmount(l))}</p>
                <p className="text-xs text-muted-foreground">{formatDate(l.nextDueDate)}</p>
              </div>
              {l.interestRatePercent ? (
                <p className="text-xs text-muted-foreground">
                  Lãi {l.interestRatePercent}%/năm · ước tính {formatCurrency(monthlyInterest(l)!)}/tháng
                </p>
              ) : null}
              {l.notes && <p className="text-xs text-muted-foreground truncate">{l.notes}</p>}
            </CardContent>
          </Card>
        ))}
      </div>
    </>
  );
}

function LoanDetailDialog({
  loan, onClose, canEdit, canCreate, canDelete, onUpdated,
}: {
  loan: LoanData;
  onClose: () => void;
  canEdit: boolean;
  canCreate: boolean;
  canDelete: boolean;
  onUpdated: () => void;
}) {
  const utils = trpc.useUtils();
  const { data: transactions, isLoading: txLoading } = trpc.loans.listTransactions.useQuery({ loanId: loan.id });

  const [contractCode, setContractCode] = useState(loan.contractCode);
  const [borrowerName, setBorrowerName] = useState(loan.borrowerName || '');
  const [bankName, setBankName] = useState(loan.bankName || '');
  const [nextDueDate, setNextDueDate] = useState(loan.nextDueDate);
  const [notes, setNotes] = useState(loan.notes || '');
  const [balanceOverride, setBalanceOverride] = useState<number | undefined>(undefined);
  const [isActive, setIsActive] = useState(loan.isActive);
  const [termMonths, setTermMonths] = useState<number | undefined>(loan.termMonths ?? undefined);
  const [interestRatePercent, setInterestRatePercent] = useState<number | undefined>(loan.interestRatePercent ?? undefined);
  // Tracks the persisted balance shown in this already-open dialog — addTransaction/deleteTransaction
  // change it server-side, but the `loan` prop is a snapshot from when the dialog was opened.
  const [liveBalance, setLiveBalance] = useState(loan.currentBalance);

  const [txForm, setTxForm] = useState({
    date: getTodayISO(),
    type: 'repayment' as 'repayment' | 'disbursement',
    amount: undefined as number | undefined,
    counterpartyName: '',
    bankName: '',
    accountNumber: '',
    notes: '',
    termMonths: undefined as number | undefined,
    interestRatePercent: undefined as number | undefined,
  });

  const [deleteTxId, setDeleteTxId] = useState<string | null>(null);

  const updateMutation = trpc.loans.update.useMutation({
    onSuccess: () => {
      utils.loans.list.invalidate();
      onUpdated();
      toast.success('Đã cập nhật khoản vay');
      onClose();
    },
    onError: (err) => toast.error(err.message),
  });

  const renameMutation = trpc.loans.renameContractCode.useMutation({
    onError: (err) => toast.error(err.message),
  });

  const addTxMutation = trpc.loans.addTransaction.useMutation({
    onSuccess: (result) => {
      utils.loans.listTransactions.invalidate({ loanId: loan.id });
      utils.loans.list.invalidate();
      setLiveBalance(result.loan.currentBalance);
      setBalanceOverride(undefined);
      setNextDueDate(result.loan.nextDueDate);
      setTermMonths(result.loan.termMonths ?? undefined);
      setInterestRatePercent(result.loan.interestRatePercent ?? undefined);
      setTxForm({ date: getTodayISO(), type: 'repayment', amount: undefined, counterpartyName: '', bankName: '', accountNumber: '', notes: '', termMonths: undefined, interestRatePercent: undefined });
      toast.success('Đã ghi nhận giao dịch');
    },
    onError: (err) => toast.error(err.message),
  });

  const deleteTxMutation = trpc.loans.deleteTransaction.useMutation({
    onSuccess: (result) => {
      utils.loans.listTransactions.invalidate({ loanId: loan.id });
      utils.loans.list.invalidate();
      if (result.restoredBalance !== null) {
        setLiveBalance(result.restoredBalance);
        setBalanceOverride(undefined);
      }
      setDeleteTxId(null);
      toast.success('Đã xóa giao dịch');
    },
    onError: (err) => toast.error(err.message),
  });

  const handleSaveInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedCode = contractCode.trim();
    if (!trimmedCode) {
      toast.error('Mã hợp đồng không được để trống');
      return;
    }

    let targetId = loan.id;
    if (trimmedCode !== loan.contractCode) {
      try {
        const result = await renameMutation.mutateAsync({ id: loan.id, newContractCode: trimmedCode });
        targetId = result.id;
        utils.loans.list.invalidate();
        toast.success(`Đã đổi mã hợp đồng thành ${trimmedCode}`);
        onClose(); // the dialog's identity (loan.id) changed — reopen from the list to continue editing
        return;
      } catch {
        return; // renameMutation's onError already toasted
      }
    }

    updateMutation.mutate({
      id: targetId,
      borrowerName: borrowerName || undefined,
      bankName: bankName || undefined,
      nextDueDate,
      notes: notes || undefined,
      isActive,
      termMonths,
      interestRatePercent,
      ...(balanceOverride !== undefined ? { currentBalance: balanceOverride } : {}),
    });
  };

  const handleAddTransaction = (e: React.FormEvent) => {
    e.preventDefault();
    if (!txForm.amount || txForm.amount <= 0) {
      toast.error('Vui lòng nhập số tiền');
      return;
    }
    addTxMutation.mutate({
      loanId: loan.id,
      date: txForm.date,
      type: txForm.type,
      amount: txForm.amount,
      counterpartyName: txForm.counterpartyName || undefined,
      bankName: txForm.bankName || undefined,
      accountNumber: txForm.accountNumber || undefined,
      notes: txForm.notes || undefined,
      ...(txForm.type === 'disbursement' ? {
        termMonths: txForm.termMonths || undefined,
        interestRatePercent: txForm.interestRatePercent,
      } : {}),
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="max-w-2xl w-[calc(100%-2rem)] sm:w-full rounded-lg max-h-[85vh] overflow-y-auto"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle className="font-mono text-base">HĐ {loan.contractCode}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSaveInfo} className="space-y-4">
          <div className="space-y-2">
            <Label>Mã hợp đồng</Label>
            <Input
              value={contractCode}
              onChange={(e) => setContractCode(e.target.value)}
              disabled={!canEdit}
              className="font-mono"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>Người/đơn vị đứng vay</Label>
              <Input
                value={borrowerName}
                onChange={(e) => setBorrowerName(e.target.value)}
                disabled={!canEdit}
                placeholder="Tên cá nhân hoặc công ty"
              />
            </div>
            <div className="space-y-2">
              <Label>Ngân hàng</Label>
              <Input
                value={bankName}
                onChange={(e) => setBankName(e.target.value)}
                disabled={!canEdit}
                placeholder="Vietinbank, Vietcombank..."
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>Dư nợ hiện tại</Label>
              <NumberInput
                value={balanceOverride !== undefined ? balanceOverride : liveBalance}
                onChange={setBalanceOverride}
                disabled={!canEdit}
              />
            </div>
            <div className="space-y-2">
              <Label>Ngày đến hạn</Label>
              <ViDateInput value={nextDueDate} onChange={setNextDueDate} disabled={!canEdit} />
            </div>
            <div className="space-y-2">
              <Label>Thời hạn (tháng)</Label>
              <NumberInput value={termMonths} onChange={setTermMonths} disabled={!canEdit} />
            </div>
            <div className="space-y-2">
              <Label>Lãi suất (%/năm)</Label>
              <NumberInput value={interestRatePercent} onChange={setInterestRatePercent} allowDecimals disabled={!canEdit} />
            </div>
          </div>
          {!!interestRatePercent && (
            <p className="text-xs text-muted-foreground">
              → Lãi ước tính kỳ này ({(() => { const p = estimateInterest(liveBalance, interestRatePercent, getTodayISO()); return `${formatDate(p.periodStart)} – ${formatDate(p.periodEnd)}`; })()}):{' '}
              <span className="font-medium text-foreground">
                {formatCurrency(estimateInterest(liveBalance, interestRatePercent, getTodayISO()).amount)}
              </span>
            </p>
          )}
          <div className="space-y-2">
            <Label>Ghi chú</Label>
            <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} disabled={!canEdit} rows={2} />
          </div>
          <div className="flex items-center justify-between p-3 bg-muted rounded-lg">
            <div>
              <p className="text-sm font-medium">Trạng thái</p>
              <p className="text-xs text-muted-foreground">{isActive ? 'Đang vay' : 'Đã tất toán'}</p>
            </div>
            {canEdit && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIsActive((v) => !v)}
              >
                {isActive ? 'Đánh dấu đã tất toán' : 'Mở lại'}
              </Button>
            )}
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>Đóng</Button>
            {canEdit && (
              <Button type="submit" disabled={updateMutation.isPending}>Lưu thay đổi</Button>
            )}
          </div>
        </form>

        <div className="border-t pt-4 space-y-3">
          <h3 className="text-sm font-semibold">Lịch sử giao dịch</h3>

          {txLoading ? (
            <div className="flex justify-center py-4">
              <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-primary" />
            </div>
          ) : (transactions as unknown as LoanTransactionData[] | undefined)?.length ? (
            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {(transactions as unknown as LoanTransactionData[]).map((tx) => (
                <div key={tx.id} className="flex items-center justify-between gap-2 text-sm p-2 rounded border">
                  <div className="min-w-0">
                    <p className="font-medium">
                      <span className={tx.type === 'repayment' ? 'text-green-700' : 'text-blue-700'}>
                        {tx.type === 'repayment' ? '− Trả nợ' : '+ Giải ngân'}
                      </span>{' '}
                      {formatCurrency(tx.amount)}
                    </p>
                    <p className="text-xs text-muted-foreground truncate">
                      {formatDate(tx.date)}
                      {tx.counterpartyName ? ` · ${tx.counterpartyName}` : ''}
                      {tx.notes ? ` · ${tx.notes}` : ''}
                    </p>
                  </div>
                  {canDelete && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="shrink-0 text-destructive"
                      onClick={() => setDeleteTxId(tx.id)}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Chưa có giao dịch nào</p>
          )}

          {canCreate && (
            <form onSubmit={handleAddTransaction} className="space-y-3 pt-2 border-t">
              <p className="text-sm font-medium">Thêm giao dịch</p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Loại</Label>
                  <Select value={txForm.type} onValueChange={(v) => setTxForm({ ...txForm, type: v as 'repayment' | 'disbursement' })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="repayment">Trả nợ</SelectItem>
                      <SelectItem value="disbursement">Giải ngân</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-2">
                  <Label>Ngày</Label>
                  <ViDateInput value={txForm.date} onChange={(v) => setTxForm({ ...txForm, date: v })} />
                </div>
              </div>
              <div className="space-y-2">
                <Label>Số tiền</Label>
                <NumberInput
                  value={txForm.amount}
                  onChange={(v) => setTxForm({ ...txForm, amount: v })}
                />
              </div>
              {txForm.type === 'disbursement' && (
                <div className="grid grid-cols-2 gap-3 p-3 bg-muted/50 rounded-lg">
                  <div className="space-y-2">
                    <Label>Thời hạn (tháng)</Label>
                    <NumberInput
                      value={txForm.termMonths}
                      onChange={(v) => setTxForm({ ...txForm, termMonths: v })}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label>Lãi suất (%/năm)</Label>
                    <NumberInput
                      value={txForm.interestRatePercent}
                      onChange={(v) => setTxForm({ ...txForm, interestRatePercent: v })}
                      allowDecimals
                    />
                  </div>
                  {!!txForm.termMonths && (
                    <p className="col-span-2 text-xs text-muted-foreground">
                      → Ngày đến hạn mới: <span className="font-medium">{formatDate(addMonthsISO(txForm.date, txForm.termMonths))}</span>
                    </p>
                  )}
                </div>
              )}
              <div className="space-y-2">
                <Label>Người nhận / ghi chú (tùy chọn)</Label>
                <Input
                  placeholder="Tên người nhận"
                  value={txForm.counterpartyName}
                  onChange={(e) => setTxForm({ ...txForm, counterpartyName: e.target.value })}
                />
              </div>
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={addTxMutation.isPending}>Ghi nhận</Button>
              </div>
            </form>
          )}
        </div>
      </DialogContent>

      <AlertDialog open={!!deleteTxId} onOpenChange={(open) => !open && setDeleteTxId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Xóa giao dịch</AlertDialogTitle>
            <AlertDialogDescription>
              Xóa giao dịch này sẽ hoàn lại dư nợ tương ứng. Bạn có chắc chắn?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Hủy</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteTxId && deleteTxMutation.mutate({ id: deleteTxId })}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              Xóa
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Dialog>
  );
}

function NewLoanDialog({
  defaultBorrowerName, defaultBankName, onClose, onCreated,
}: { defaultBorrowerName: string; defaultBankName: string; onClose: () => void; onCreated: () => void }) {
  const [form, setForm] = useState({
    contractCode: '',
    borrowerName: defaultBorrowerName,
    bankName: defaultBankName,
    accountNumber: '',
    currentBalance: undefined as number | undefined,
    startDate: getTodayISO(),
    termMonths: undefined as number | undefined,
    interestRatePercent: undefined as number | undefined,
    nextDueDate: getTodayISO(),
    dueDateTouched: false,
    notes: '',
  });

  // Auto-derive the due date from start date + term, unless the user has edited it directly
  const applyTerm = (startDate: string, termMonths: number | undefined) => {
    setForm((f) => ({
      ...f,
      startDate,
      termMonths,
      nextDueDate: termMonths && !f.dueDateTouched ? addMonthsISO(startDate, termMonths) : f.nextDueDate,
    }));
  };

  const createMutation = trpc.loans.create.useMutation({
    onSuccess: () => {
      onCreated();
      toast.success('Đã thêm khoản vay');
    },
    onError: (err) => toast.error(err.message),
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.contractCode.trim()) {
      toast.error('Vui lòng nhập mã hợp đồng');
      return;
    }
    createMutation.mutate({
      contractCode: form.contractCode.trim(),
      borrowerName: form.borrowerName || undefined,
      bankName: form.bankName || undefined,
      accountNumber: form.accountNumber || undefined,
      currentBalance: form.currentBalance || 0,
      startDate: form.startDate || undefined,
      termMonths: form.termMonths || undefined,
      interestRatePercent: form.interestRatePercent,
      nextDueDate: form.nextDueDate,
      notes: form.notes || undefined,
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md w-[calc(100%-2rem)] sm:w-full rounded-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Thêm khoản vay mới</DialogTitle>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="contractCode">Mã hợp đồng</Label>
            <Input
              id="contractCode"
              value={form.contractCode}
              onChange={(e) => setForm({ ...form, contractCode: e.target.value })}
              required
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>Người/đơn vị đứng vay</Label>
              <Input
                value={form.borrowerName}
                onChange={(e) => setForm({ ...form, borrowerName: e.target.value })}
                placeholder="Tên cá nhân hoặc công ty"
              />
            </div>
            <div className="space-y-2">
              <Label>Ngân hàng</Label>
              <Input
                value={form.bankName}
                onChange={(e) => setForm({ ...form, bankName: e.target.value })}
                placeholder="Vietinbank..."
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Số tiền giải ngân</Label>
            <NumberInput
              value={form.currentBalance}
              onChange={(v) => setForm({ ...form, currentBalance: v })}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label>Ngày giải ngân</Label>
              <ViDateInput value={form.startDate} onChange={(v) => applyTerm(v, form.termMonths)} />
            </div>
            <div className="space-y-2">
              <Label>Thời hạn (tháng)</Label>
              <NumberInput
                value={form.termMonths}
                onChange={(v) => applyTerm(form.startDate, v)}
              />
            </div>
          </div>
          <div className="space-y-2">
            <Label>Lãi suất (%/năm)</Label>
            <NumberInput
              value={form.interestRatePercent}
              onChange={(v) => setForm({ ...form, interestRatePercent: v })}
              allowDecimals
            />
          </div>
          <div className="space-y-2">
            <Label>Ngày đến hạn</Label>
            <ViDateInput
              value={form.nextDueDate}
              onChange={(v) => setForm({ ...form, nextDueDate: v, dueDateTouched: true })}
            />
          </div>
          <div className="space-y-2">
            <Label>Ghi chú</Label>
            <Textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={2}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={onClose}>Hủy</Button>
            <Button type="submit" disabled={createMutation.isPending}>Thêm</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
