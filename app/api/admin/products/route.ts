import type { NextRequest } from 'next/server';
import { getProductsPage } from '@/app/actions/products';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

// GET /api/admin/products?page=1&pageSize=20&cat=all&search=…
export async function GET(req: NextRequest) {
  return adminJson(() => {
    const sp = req.nextUrl.searchParams;
    return getProductsPage({
      search: sp.get('search') || '',
      cat: sp.get('cat') || 'all',
      page: Number(sp.get('page')) || 1,
      pageSize: Number(sp.get('pageSize')) || 0,
    });
  });
}
