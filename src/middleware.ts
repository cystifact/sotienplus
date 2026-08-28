import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Next trả HTML kèm cache-control mặc định dài hạn (s-maxage=31536000) — CDN Firebase Hosting nghe
// theo và giữ HTML cả năm. Mỗi lần deploy, tên chunk đổi hash: HTML cũ trong CDN vẫn đòi chunk hash
// cũ, mà revision Cloud Run mới không còn file đó → 404 trả về text/html → trình duyệt từ chối thực
// thi (sai MIME type) → trang trắng/"client-side exception" cho MỌI người dùng, không phải cache máy
// ai. HTML phải luôn lấy tươi; /_next/static/* đã có hash trong tên nên cache thoải mái (không qua
// middleware vì matcher bên dưới đã loại).
const KHONG_CACHE = 'private, no-cache, no-store, max-age=0, must-revalidate';

export function middleware(request: NextRequest) {
  const sessionCookie = request.cookies.get('__session')?.value;
  const { pathname } = request.nextUrl;

  // Public routes - no auth required
  if (pathname === '/login' || pathname.startsWith('/api/')) {
    // If already has session cookie and on login page → redirect to ledger
    if (pathname === '/login' && sessionCookie) {
      return NextResponse.redirect(new URL('/ledger', request.url));
    }
    const res = NextResponse.next();
    res.headers.set('Cache-Control', KHONG_CACHE);
    return res;
  }

  // Protected routes - require session cookie
  if (!sessionCookie) {
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // Home page → redirect to ledger (server-side, no client JS needed)
  if (pathname === '/') {
    return NextResponse.redirect(new URL('/ledger', request.url));
  }

  const res = NextResponse.next();
  res.headers.set('Cache-Control', KHONG_CACHE);
  return res;
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon, icons, manifest, service worker
     */
    '/((?!_next/static|_next/image|favicon|icon-|apple-touch|manifest|sw\\.js|workbox).*)',
  ],
};
