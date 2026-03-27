'use client';

import dynamic from 'next/dynamic';
import { Loader2 } from 'lucide-react';

const ReportsContent = dynamic(() => import('./reports-content'), {
  ssr: false,
  loading: () => (
    <div className="flex justify-center py-20">
      <Loader2 className="h-6 w-6 animate-spin" />
    </div>
  ),
});

export default function ReportsPage() {
  return <ReportsContent />;
}
