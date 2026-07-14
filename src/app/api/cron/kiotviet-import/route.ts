import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { getAdminDb } from '@/lib/firebase-admin';
import { syncKiotVietRange } from '@/server/routers/reports';

/**
 * Daily import of KiotViet cashflow, so the books no longer depend on someone remembering to
 * press "Nhập dữ liệu".
 *
 * Re-importing is safe: syncKiotVietRange keys on the KiotViet cashflow code, so a re-run
 * updates what changed and inserts nothing twice. The window looks a few days back rather than
 * only at yesterday, because a payment can be entered or edited in KiotViet after the fact.
 */
const LOOKBACK_DAYS = 7;
const MAX_RANGE_DAYS = 92;

function secretMatches(provided: string | null, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function vietnamToday(): Date {
  return new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
}

function isoDate(d: Date): string {
  return d.toLocaleDateString('en-CA');
}

export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || !secretMatches(request.headers.get('x-cron-secret'), secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const today = vietnamToday();
    const defaultFrom = new Date(today);
    defaultFrom.setDate(defaultFrom.getDate() - LOOKBACK_DAYS);

    // The scheduled run passes nothing and gets the rolling window. A backfill can post an
    // explicit range to catch up a gap, without needing a second endpoint.
    const body = await request.json().catch(() => ({}));
    const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
    const from = isDate(body.from) ? body.from : isoDate(defaultFrom);
    const to = isDate(body.to) ? body.to : isoDate(today);

    // A wide range would pull years of cashflow inside one request, blow past the platform
    // timeout, and leave a half-written import behind. Backfills go month by month.
    const spanDays = (new Date(to).getTime() - new Date(from).getTime()) / 86_400_000;
    if (!(spanDays >= 0)) {
      return NextResponse.json({ error: 'Khoảng ngày không hợp lệ' }, { status: 400 });
    }
    if (spanDays > MAX_RANGE_DAYS) {
      return NextResponse.json(
        { error: `Khoảng ngày tối đa ${MAX_RANGE_DAYS} ngày. Hãy nhập theo từng tháng.` },
        { status: 400 }
      );
    }

    const result = await syncKiotVietRange(
      getAdminDb(),
      from,
      to,
      'cron',
      'KiotViet Auto-Sync'
    );

    return NextResponse.json({ ok: true, from, to, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Lỗi không xác định';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
