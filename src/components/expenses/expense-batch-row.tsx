'use client';

import React, { useRef, useState, useCallback } from 'react';
import { X, AlertTriangle, MessageSquare, Link2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Combobox } from '@/components/ui/combobox';
import { NumberInput } from '@/components/ui/number-input';
import { cn, formatCurrency } from '@/lib/utils';
import type { ExpenseBatchRow as ExpenseBatchRowState } from './use-expense-form';

interface ComboboxOption {
  label: string;
  value: string;
}

interface ExpenseBatchRowProps {
  row: ExpenseBatchRowState;
  index: number;
  expenseTypeOptions: ComboboxOption[];
  showRemove: boolean;
  isViewOnly: boolean;
  onExpenseTypeChange: (rowId: string, expenseTypeId: string) => void;
  onUpdate: (rowId: string, field: 'expenseTypeName' | 'amount' | 'notes', value: string | number) => void;
  onRemove: (rowId: string) => void;
  onAcknowledgeDuplicate: (rowId: string) => void;
  onAddRow?: () => void;
  canAddRow?: boolean;
  /** XuongPro link — only rendered for expense types configured in settings. */
  showSupplier?: boolean;
  supplierOptions?: ComboboxOption[];
  /** Current debt per supplier, so the amount can be checked against what is actually owed. */
  supplierDebts?: Record<string, number>;
  suppliersLoading?: boolean;
  onSupplierChange?: (rowId: string, supplierId: string) => void;
  onMethodChange?: (rowId: string, method: 'cash' | 'transfer') => void;
}

export const ExpenseBatchRow = React.memo(function ExpenseBatchRow({
  row,
  index,
  expenseTypeOptions,
  showRemove,
  isViewOnly,
  onExpenseTypeChange,
  onUpdate,
  onRemove,
  onAcknowledgeDuplicate,
  onAddRow,
  canAddRow,
  showSupplier,
  supplierOptions,
  supplierDebts,
  suppliersLoading,
  onSupplierChange,
  onMethodChange,
}: ExpenseBatchRowProps) {
  const supplierDebt = row.xpSupplierId ? supplierDebts?.[row.xpSupplierId] : undefined;
  const amountRef = useRef<HTMLInputElement>(null);
  const [showNotes, setShowNotes] = useState(true);

  const handleExpenseTypeChange = useCallback(
    (id: string) => {
      onExpenseTypeChange(row.id, id);
      if (id) {
        // Focus amount input after selecting expense type
        setTimeout(() => amountRef.current?.focus(), 50);
      }
    },
    [row.id, onExpenseTypeChange]
  );

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === 'Enter' && !isViewOnly && canAddRow && onAddRow) {
        e.preventDefault();
        onAddRow();
      }
    },
    [isViewOnly, canAddRow, onAddRow]
  );

  return (
    <div className={cn(
      "rounded-lg border p-3 space-y-2",
      index % 2 === 0 ? "bg-card" : "bg-muted/30"
    )}>
      {/* Expense type line with inline index and remove button */}
      <div>
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-xs font-medium text-muted-foreground">#{index + 1}</span>
          </div>
          <div className="flex-1 min-w-0">
            <Combobox
              options={expenseTypeOptions}
              value={row.expenseTypeId}
              onChange={handleExpenseTypeChange}
              placeholderText="Chọn loại chi..."
              disabled={isViewOnly}
            />
          </div>
          {showRemove && !isViewOnly && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0"
              onClick={() => onRemove(row.id)}
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
        {row.errors.expenseType && (
          <p className="text-xs text-destructive mt-1">{row.errors.expenseType}</p>
        )}
      </div>

      {/* Amount and Notes in one row */}
      <div className="space-y-2">
        <div className="flex items-start gap-2">
          <div className="flex-1 min-w-0">
            <NumberInput
              ref={amountRef}
              value={row.amount}
              onChange={(v) => onUpdate(row.id, 'amount', v)}
              placeholder="Số tiền"
              min={0}
              disabled={isViewOnly}
              onKeyDown={handleKeyDown}
            />
          </div>
          {(showNotes || isViewOnly) && (
            <div className="flex-1 min-w-0">
              <Input
                value={row.notes}
                onChange={(e) => onUpdate(row.id, 'notes', e.target.value)}
                placeholder="Ghi chú"
                className="text-sm"
                disabled={isViewOnly}
                onKeyDown={handleKeyDown}
              />
            </div>
          )}
        </div>
        {row.errors.amount && (
          <p className="text-xs text-destructive">{row.errors.amount}</p>
        )}
      </div>

      {/* XuongPro supplier link — only for expense types configured in settings */}
      {showSupplier && (
        <div className="rounded-md border border-dashed border-emerald-300 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 p-2 space-y-2">
          <div className="flex items-center gap-1.5">
            <Link2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span className="text-xs font-medium text-emerald-700 dark:text-emerald-300">
              Tạo phiếu thanh toán XuongPro
            </span>
          </div>

          {suppliersLoading ? (
            <p className="text-xs text-muted-foreground">Đang tải nhà cung cấp...</p>
          ) : supplierOptions && supplierOptions.length > 0 ? (
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex-1 min-w-0">
                <Combobox
                  options={supplierOptions}
                  value={row.xpSupplierId}
                  onChange={(id) => onSupplierChange?.(row.id, id)}
                  placeholderText="Chọn NCC (bỏ trống nếu không tạo)..."
                  disabled={isViewOnly}
                />
              </div>
              {row.xpSupplierId && (
                <div className="flex gap-1 shrink-0">
                  {(['transfer', 'cash'] as const).map((m) => (
                    <Button
                      key={m}
                      type="button"
                      size="sm"
                      variant={row.xpMethod === m ? 'default' : 'outline'}
                      className="h-9 min-h-[44px] sm:min-h-0 text-xs px-3"
                      disabled={isViewOnly}
                      onClick={() => onMethodChange?.(row.id, m)}
                    >
                      {m === 'transfer' ? 'Chuyển khoản' : 'Tiền mặt'}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">
              Chưa lấy được danh sách nhà cung cấp từ XuongPro.
            </p>
          )}

          {/* Current debt, so the amount can be matched against what is actually owed. */}
          {row.xpSupplierId && supplierDebt !== undefined && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">Dư nợ hiện tại:</span>
              <span
                className={cn(
                  'text-sm font-semibold tabular-nums',
                  supplierDebt > 0 ? 'text-red-600' : supplierDebt < 0 ? 'text-green-600' : 'text-muted-foreground'
                )}
              >
                {formatCurrency(supplierDebt)}
              </span>

              {supplierDebt > 0 && !isViewOnly && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 text-xs px-2"
                  onClick={() => onUpdate(row.id, 'amount', supplierDebt)}
                >
                  Trả hết
                </Button>
              )}

              {row.amount > 0 && supplierDebt > 0 && row.amount < supplierDebt && (
                <span className="text-xs text-muted-foreground">
                  → còn lại {formatCurrency(supplierDebt - row.amount)}
                </span>
              )}
              {/* Only meaningful against a debt we actually owe. With a credit balance
                  (negative debt) every payment is "over", and the difference would read as
                  amount + |credit| — nonsense. */}
              {row.amount > 0 && supplierDebt > 0 && row.amount > supplierDebt && (
                <span className="flex items-center gap-1 text-xs text-orange-600">
                  <AlertTriangle className="h-3 w-3" />
                  Trả vượt {formatCurrency(row.amount - supplierDebt)}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* Duplicate warning */}
      {row.duplicateWarning && !row.duplicateAcknowledged && (
        <div className="flex items-start gap-2 p-2 bg-yellow-50 dark:bg-yellow-950/30 border border-yellow-200 dark:border-yellow-800 rounded text-xs">
          <AlertTriangle className="h-4 w-4 text-yellow-500 flex-shrink-0 mt-0.5" />
          <div className="flex-1">
            <p className="font-medium">Phát hiện bản ghi trùng</p>
            {row.duplicateWarning.map((d, i) => (
              <p key={i} className="text-muted-foreground">
                — {d.createdByName}
              </p>
            ))}
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-6 text-xs shrink-0"
            onClick={() => onAcknowledgeDuplicate(row.id)}
          >
            Vẫn thêm
          </Button>
        </div>
      )}
    </div>
  );
});
