import { router } from './trpc';
import { usersRouter } from './routers/users';
import { collectorsRouter } from './routers/collectors';
import { customersRouter } from './routers/customers';
import { cashRecordsRouter } from './routers/cashRecords';
import { expenseTypesRouter } from './routers/expenseTypes';
import { expenseRecordsRouter } from './routers/expenseRecords';
import { settingsRouter } from './routers/settings';
import { reportsRouter } from './routers/reports';
import { xuongproRouter } from './routers/xuongpro';
import { loansRouter } from './routers/loans';

export const appRouter = router({
  users: usersRouter,
  collectors: collectorsRouter,
  customers: customersRouter,
  cashRecords: cashRecordsRouter,
  expenseTypes: expenseTypesRouter,
  expenseRecords: expenseRecordsRouter,
  settings: settingsRouter,
  reports: reportsRouter,
  xuongpro: xuongproRouter,
  loans: loansRouter,
});

export type AppRouter = typeof appRouter;
