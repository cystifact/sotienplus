import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { syncPending } from '@/server/services/xuongpro-sync.service';

function secretMatches(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/**
 * Safety net for expenses whose XuongPro payment never landed (outage, timeout, bad config).
 *
 * Point Cloud Scheduler at this route with the CRON_SECRET header. It deliberately reuses
 * `syncPending` rather than reimplementing the push — a second copy of that logic is exactly
 * how the retry path would drift from the create path and start double-paying suppliers.
 */
export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !secretMatches(request.headers.get('x-cron-secret'), secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const result = await syncPending();
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Lỗi không xác định';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
