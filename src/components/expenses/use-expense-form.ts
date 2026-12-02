'use client';

import { useReducer, useMemo, useCallback, useEffect } from 'react';
import { trpc } from '@/lib/trpc';
import { toast } from 'sonner';
import { getTodayISO } from '@/lib/utils';

// --- Types ---

export interface ExpenseBatchRow {
  id: string;
  expenseTypeId: string;
  expenseTypeName: string;
  amount: number;
  notes: string;
  /** XuongPro supplier to mirror this row to as a TT payment. Empty = no link. */
  xpSupplierId: string;
  xpMethod: 'cash' | 'transfer';
  errors: Record<string, string>;
  duplicateWarning: { id: string; createdByName: string }[] | null;
  duplicateAcknowledged: boolean;
}

interface FormState {
  date: string;
  rows: ExpenseBatchRow[];
}

type FormAction =
  | { type: 'SET_DATE'; date: string }
  | { type: 'ADD_ROW' }
  | { type: 'REMOVE_ROW'; rowId: string }
  | { type: 'UPDATE_ROW'; rowId: string; field: 'expenseTypeName' | 'amount' | 'notes'; value: string | number }
  | { type: 'SET_ROW_SUPPLIER'; rowId: string; xpSupplierId: string }
  | { type: 'SET_ROW_METHOD'; rowId: string; xpMethod: 'cash' | 'transfer' }
  | { type: 'SET_EXPENSE_TYPE'; rowId: string; expenseTypeId: string; expenseTypeName: string }
  | { type: 'SET_ROW_ERRORS'; errors: { rowId: string; errors: Record<string, string> }[] }
  | { type: 'SET_ROW_DUPLICATE'; rowId: string; duplicates: { id: string; createdByName: string }[] }
  | { type: 'ACKNOWLEDGE_DUPLICATE'; rowId: string }
  | { type: 'CLEAR_DUPLICATES' }
  | { type: 'RESET'; defaultDate: string }
  | { type: 'LOAD_EDIT'; record: any; defaultDate: string };

// --- Helpers ---

let rowCounter = 0;
function createEmptyRow(): ExpenseBatchRow {
  return {
    id: `row-${++rowCounter}-${Date.now()}`,
    expenseTypeId: '',
    expenseTypeName: '',
    amount: 0,
    notes: '',
    xpSupplierId: '',
    xpMethod: 'transfer',
    errors: {},
    duplicateWarning: null,
    duplicateAcknowledged: false,
  };
}

function createInitialState(defaultDate: string): FormState {
  return {
    date: defaultDate || getTodayISO(),
    rows: [createEmptyRow()],
  };
}

// --- Reducer ---

function formReducer(state: FormState, action: FormAction): FormState {
  switch (action.type) {
    case 'SET_DATE':
      return { ...state, date: action.date };

    case 'ADD_ROW':
      return { ...state, rows: [...state.rows, createEmptyRow()] };

    case 'REMOVE_ROW':
      if (state.rows.length <= 1) return state;
      return { ...state, rows: state.rows.filter((r) => r.id !== action.rowId) };

    case 'UPDATE_ROW':
      return {
        ...state,
        rows: state.rows.map((r) =>
          r.id === action.rowId
            ? {
                ...r,
                [action.field]: action.value,
                errors: { ...r.errors, [action.field]: '' },
              }
            : r
        ),
      };

    case 'SET_EXPENSE_TYPE':
      return {
        ...state,
        rows: state.rows.map((r) =>
          r.id === action.rowId
            ? {
                ...r,
                expenseTypeId: action.expenseTypeId,
                expenseTypeName: action.expenseTypeName,
                errors: { ...r.errors, expenseType: '' },
              }
            : r
        ),
      };

    case 'SET_ROW_SUPPLIER':
      return {
        ...state,
        rows: state.rows.map((r) =>
          r.id === action.rowId ? { ...r, xpSupplierId: action.xpSupplierId } : r
        ),
      };

    case 'SET_ROW_METHOD':
      return {
        ...state,
        rows: state.rows.map((r) =>
          r.id === action.rowId ? { ...r, xpMethod: action.xpMethod } : r
        ),
      };

    case 'SET_ROW_ERRORS':
      return {
        ...state,
        rows: state.rows.map((r) => {
          const match = action.errors.find((e) => e.rowId === r.id);
          return match ? { ...r, errors: match.errors } : r;
        }),
      };

    case 'SET_ROW_DUPLICATE':
      return {
        ...state,
        rows: state.rows.map((r) =>
          r.id === action.rowId
            ? { ...r, duplicateWarning: action.duplicates, duplicateAcknowledged: false }
            : r
        ),
      };

    case 'ACKNOWLEDGE_DUPLICATE':
      return {
        ...state,
        rows: state.rows.map((r) =>
          r.id === action.rowId ? { ...r, duplicateAcknowledged: true } : r
        ),
      };

    case 'CLEAR_DUPLICATES':
      return {
        ...state,
        rows: state.rows.map((r) => ({
          ...r,
          duplicateWarning: null,
          duplicateAcknowledged: false,
        })),
      };

    case 'RESET':
      return createInitialState(action.defaultDate);

    case 'LOAD_EDIT':
      return {
        date: action.record.date || action.defaultDate || getTodayISO(),
        rows: [
          {
            id: 'edit-row',
            expenseTypeId: action.record.expenseTypeId || '',
            expenseTypeName: action.record.expenseTypeName || '',
            amount: action.record.amount || 0,
            notes: action.record.notes || '',
            xpSupplierId: action.record.xpSupplierId || '',
            xpMethod: action.record.xpMethod || 'transfer',
            errors: {},
            duplicateWarning: null,
            duplicateAcknowledged: false,
          },
        ],
      };

    default:
      return state;
  }
}

// --- Hook ---

interface UseExpenseFormOptions {
  editRecord: any | null;
  defaultDate?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canEdit: boolean;
}

export function useExpenseForm({
  editRecord,
  defaultDate,
  open,
  onOpenChange,
  canEdit,
}: UseExpenseFormOptions) {
  const effectiveDefault = defaultDate || getTodayISO();
  const [state, dispatch] = useReducer(formReducer, effectiveDefault, createInitialState);

  const isEditMode = !!editRecord;
  const isViewOnly = isEditMode && !canEdit;

  const utils = trpc.useUtils();
  const { data: expenseTypes } = trpc.expenseTypes.list.useQuery(undefined, {
    enabled: open,
    staleTime: 10 * 60 * 1000,
  });

  const { data: xpConfig } = trpc.xuongpro.getConfig.useQuery(undefined, {
    enabled: open,
    staleTime: 10 * 60 * 1000,
  });

  const xpEnabled = !!xpConfig?.enabled && (xpConfig?.linkedExpenseTypeIds?.length ?? 0) > 0;

  const { data: xpSuppliers, isLoading: xpSuppliersLoading } = trpc.xuongpro.listSuppliers.useQuery(
    undefined,
    { enabled: open && xpEnabled, staleTime: 5 * 60 * 1000, retry: false }
  );

  const bulkCreateMutation = trpc.expenseRecords.bulkCreate.useMutation({
    onSuccess: (data) => {
      utils.expenseRecords.list.invalidate();
      utils.expenseRecords.dailySummary.invalidate();
      // The payment just moved the supplier's debt — refetch it so the next row does not show
      // the figure from before.
      utils.xuongpro.listSuppliers.invalidate();
      toast.success(`Đã thêm ${data.ids.length} bản ghi thành công`);
      handleClose();
    },
    onError: (err) => toast.error(err.message),
  });

  const updateMutation = trpc.expenseRecords.update.useMutation({
    onSuccess: () => {
      utils.expenseRecords.list.invalidate();
      utils.expenseRecords.dailySummary.invalidate();
      // The payment just moved the supplier's debt — refetch it so the next row does not show
      // the figure from before.
      utils.xuongpro.listSuppliers.invalidate();
      toast.success('Cập nhật thành công');
      handleClose();
    },
    onError: (err) => toast.error(err.message),
  });

  // Populate form when editing or reset when creating
  useEffect(() => {
    if (!open) return;
    if (editRecord) {
      dispatch({ type: 'LOAD_EDIT', record: editRecord, defaultDate: effectiveDefault });
    } else {
      dispatch({ type: 'RESET', defaultDate: effectiveDefault });
    }
  }, [editRecord, open, effectiveDefault]);

  // Update date if defaultDate changes (create mode only)
  useEffect(() => {
    if (!editRecord && defaultDate) {
      dispatch({ type: 'SET_DATE', date: defaultDate });
    }
  }, [defaultDate, editRecord]);

  const expenseTypeOptions = useMemo(() => {
    if (!expenseTypes) return [];
    return (expenseTypes as any[]).map((t: any) => ({
      label: t.name,
      value: t.id,
    }));
  }, [expenseTypes]);

  const xpSupplierOptions = useMemo(() => {
    if (!xpSuppliers) return [];
    return xpSuppliers.map((s) => ({ label: `${s.name} (${s.code})`, value: s.id }));
  }, [xpSuppliers]);

  /** Only the expense types configured in settings offer a supplier picker. */
  const isLinkedType = useCallback(
    (expenseTypeId: string) =>
      xpEnabled && !!expenseTypeId && !!xpConfig?.linkedExpenseTypeIds.includes(expenseTypeId),
    [xpEnabled, xpConfig]
  );

  const supplierNameOf = useCallback(
    (supplierId: string) => xpSuppliers?.find((s) => s.id === supplierId)?.name || '',
    [xpSuppliers]
  );

  /** Debt per supplier, so the form can show what is actually owed before paying. */
  const xpSupplierDebts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of xpSuppliers || []) map[s.id] = s.totalDebt || 0;
    return map;
  }, [xpSuppliers]);

  const totalAmount = useMemo(
    () => state.rows.reduce((sum, r) => sum + (r.amount || 0), 0),
    [state.rows]
  );

  const validRowCount = useMemo(
    () => state.rows.filter((r) => r.expenseTypeName.trim() && r.amount > 0).length,
    [state.rows]
  );

  const handleExpenseTypeChange = useCallback(
    (rowId: string, expenseTypeId: string) => {
      if (expenseTypeId && expenseTypes) {
        const type = (expenseTypes as any[]).find((t: any) => t.id === expenseTypeId);
        if (type) {
          dispatch({
            type: 'SET_EXPENSE_TYPE',
            rowId,
            expenseTypeId,
            expenseTypeName: type.name,
          });
          return;
        }
      }
      dispatch({
        type: 'SET_EXPENSE_TYPE',
        rowId,
        expenseTypeId: '',
        expenseTypeName: '',
      });
    },
    [expenseTypes]
  );

  const handleClose = useCallback(() => {
    onOpenChange(false);
    dispatch({ type: 'RESET', defaultDate: effectiveDefault });
  }, [onOpenChange, effectiveDefault]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();

      if (isEditMode) {
        // Edit mode: validate single row
        const row = state.rows[0];
        if (!row.expenseTypeName.trim()) {
          dispatch({
            type: 'SET_ROW_ERRORS',
            errors: [{ rowId: row.id, errors: { expenseType: 'Vui lòng chọn hoặc nhập loại chi' } }],
          });
          return;
        }
        if (!row.amount || row.amount <= 0) {
          dispatch({
            type: 'SET_ROW_ERRORS',
            errors: [{ rowId: row.id, errors: { amount: 'Vui lòng nhập số tiền' } }],
          });
          return;
        }

        // Always send the supplier field in edit mode — omitting it would read as "unchanged",
        // so clearing the picker (or switching to an unlinked expense type) could never remove
        // the mirrored payment.
        const linked = isLinkedType(row.expenseTypeId) && !!row.xpSupplierId;
        updateMutation.mutate({
          id: editRecord.id,
          date: state.date,
          expenseTypeId: row.expenseTypeId || undefined,
          expenseTypeName: row.expenseTypeName.trim(),
          amount: row.amount,
          notes: row.notes.trim() || undefined,
          xpSupplierId: linked ? row.xpSupplierId : '',
          xpSupplierName: linked ? supplierNameOf(row.xpSupplierId) : '',
          xpMethod: linked ? row.xpMethod : undefined,
        });
        return;
      }

      // Batch create mode: filter non-empty rows
      const nonEmptyRows = state.rows.filter(
        (r) => r.expenseTypeName.trim() || r.amount > 0
      );

      if (nonEmptyRows.length === 0) {
        toast.error('Vui lòng nhập ít nhất 1 bản ghi');
        return;
      }

      // Validate each non-empty row
      let hasErrors = false;
      const errorUpdates: { rowId: string; errors: Record<string, string> }[] = [];

      for (const row of nonEmptyRows) {
        const errors: Record<string, string> = {};
        if (!row.expenseTypeName.trim()) {
          errors.expenseType = 'Vui lòng chọn loại chi';
          hasErrors = true;
        }
        if (!row.amount || row.amount <= 0) {
          errors.amount = 'Vui lòng nhập số tiền';
          hasErrors = true;
        }
        if (Object.keys(errors).length > 0) {
          errorUpdates.push({ rowId: row.id, errors });
        }
      }

      if (hasErrors) {
        dispatch({ type: 'SET_ROW_ERRORS', errors: errorUpdates });
        return;
      }

      // Submit
      bulkCreateMutation.mutate({
        date: state.date,
        records: nonEmptyRows.map((r) => {
          const linked = isLinkedType(r.expenseTypeId) && !!r.xpSupplierId;
          return {
            expenseTypeId: r.expenseTypeId || undefined,
            expenseTypeName: r.expenseTypeName.trim(),
            amount: r.amount,
            notes: r.notes.trim() || undefined,
            xpSupplierId: linked ? r.xpSupplierId : undefined,
            xpSupplierName: linked ? supplierNameOf(r.xpSupplierId) : undefined,
            xpMethod: linked ? r.xpMethod : undefined,
          };
        }),
      });
    },
    [state, isEditMode, editRecord, bulkCreateMutation, updateMutation, utils, isLinkedType, supplierNameOf]
  );

  const isPending = bulkCreateMutation.isPending || updateMutation.isPending;

  return {
    state,
    dispatch,
    expenseTypes,
    expenseTypeOptions,
    xpSupplierOptions,
    xpSupplierDebts,
    xpSuppliersLoading,
    isLinkedType,
    totalAmount,
    validRowCount,
    isEditMode,
    isViewOnly,
    isPending,
    handleExpenseTypeChange,
    handleSubmit,
    handleClose,
  };
}
