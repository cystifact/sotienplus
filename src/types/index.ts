import type { Permission } from '@/lib/permissions-config';

export interface User {
  id: string;
  email: string;
  username?: string;
  displayName: string;
  role: 'admin' | 'manager' | 'staff';
  permissions?: Permission[];
  isActive: boolean;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface Collector {
  id: string;
  name: string;
  phone?: string;
  isActive: boolean;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface Customer {
  id: string;
  kiotVietId: number;
  code: string;
  name: string;
  phone?: string;
  address?: string;
  debt?: number;
  isActive: boolean;
  lastSyncAt: FirebaseFirestore.Timestamp;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface CashRecord {
  id: string;
  date: string;
  customerId?: string;
  customerName: string;
  customerCode?: string;
  amount: number;
  collectorId: string;
  collectorName: string;
  notes?: string;
  checkActualReceived: boolean;
  checkKiotVietEntered: boolean;
  rpaStatus?: 'pending' | 'processing' | 'success' | 'failed';
  rpaError?: string;
  rpaSyncAt?: FirebaseFirestore.Timestamp;
  rpaQueuedAt?: FirebaseFirestore.Timestamp;
  rpaRetryCount?: number;
  rpaProcessingBy?: string;
  rpaProcessingAt?: FirebaseFirestore.Timestamp;
  rpaOriginalAmount?: number;
  rpaOriginalCustomerName?: string;
  rpaNeedsKiotVietCorrection?: boolean;
  rpaKiotVietCorrected?: boolean;
  rpaKiotVietCode?: string;
  createdBy: string;
  createdByName: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
  updatedBy?: string;
}

export interface ExpenseType {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
  createdBy: string;
  updatedBy?: string;
}

export interface Loan {
  id: string; // = contractCode
  contractCode: string;
  borrowerName?: string | null; // who the loan is under — personal name or company name
  bankName?: string | null;
  accountNumber?: string;
  currentBalance: number;
  nextDueDate: string; // YYYY-MM-DD
  startDate?: string | null; // YYYY-MM-DD — most recent disbursement date
  termMonths?: number | null;
  interestRatePercent?: number | null; // %/year
  notes?: string | null;
  isActive: boolean;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
  createdBy: string;
  updatedBy?: string;
}

export interface LoanTransaction {
  id: string;
  loanId: string | null;
  date: string; // YYYY-MM-DD
  type: 'disbursement' | 'repayment';
  amount: number; // always positive; direction implied by `type`
  counterpartyName?: string | null;
  bankName?: string | null;
  accountNumber?: string | null;
  notes?: string | null;
  source: 'import' | 'manual';
  createdBy: string;
  createdByName: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
}

export interface ExpenseRecord {
  id: string;
  date: string;
  expenseTypeId?: string;
  expenseTypeName: string;
  amount: number;
  notes?: string;
  checkActualPaid: boolean;
  checkKiotVietEntered: boolean;
  isActive: boolean;
  importedFromExcel: boolean;
  importSource?: string;
  rpaStatus?: 'pending' | 'processing' | 'success' | 'failed';
  rpaError?: string;
  rpaSyncAt?: FirebaseFirestore.Timestamp;
  rpaQueuedAt?: FirebaseFirestore.Timestamp;
  rpaRetryCount?: number;
  rpaProcessingBy?: string;
  rpaProcessingAt?: FirebaseFirestore.Timestamp;
  rpaOriginalAmount?: number;
  rpaOriginalExpenseTypeName?: string;
  rpaOriginalDate?: string;
  rpaNeedsKiotVietCorrection?: boolean;
  rpaKiotVietCorrected?: boolean;
  // XuongPro supplier-payment mirror. `xpSyncAction` is the command still owed to XuongPro —
  // without it a retry cannot tell "failed while creating" from "failed while deleting".
  xpSupplierId?: string | null;
  xpSupplierName?: string | null;
  xpMethod?: 'cash' | 'transfer' | null;
  xpSyncAction?: 'create' | 'update' | 'delete' | null;
  xpStatus?: 'pending' | 'success' | 'failed' | null;
  xpError?: string | null;
  xpPaymentId?: string | null;
  xpPaymentCode?: string | null;
  /** Bumped when the expense is re-pointed at a different supplier, to get a fresh externalRef. */
  xpRefSeq?: number;
  xpRetryCount?: number;
  xpQueuedAt?: FirebaseFirestore.Timestamp | null;
  xpSyncAt?: FirebaseFirestore.Timestamp | null;
  createdBy: string;
  createdByName: string;
  createdAt: FirebaseFirestore.Timestamp;
  updatedAt: FirebaseFirestore.Timestamp;
  updatedBy?: string;
  deletedBy?: string;
  deletedAt?: FirebaseFirestore.Timestamp;
}
