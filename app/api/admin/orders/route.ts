import type { NextRequest } from 'next/server';
import { listOrdersPage } from '@/app/actions/orders';
import { ORDER_STATUS_ORDER } from '@/lib/orders';
import { adminJson, BadRequestError } from '@/lib/adminRoute';
import type { OrderStatus } from '@/types';

export const dynamic = 'force-dynamic';

function isoOrNull(v: string | null): string | null {
  if (!v) return null;
  if (Number.isNaN(Date.parse(v))) throw new BadRequestError('অবৈধ তারিখ');
  return v;
}

// GET /api/admin/orders?page=1&pageSize=14&status=pending&search=…&from=ISO&to=ISO
export async function GET(req: NextRequest) {
  return adminJson(async () => {
    const sp = req.nextUrl.searchParams;
    const status = sp.get('status') || 'all';
    if (status !== 'all' && !ORDER_STATUS_ORDER.includes(status as OrderStatus)) {
      throw new BadRequestError('অবৈধ স্ট্যাটাস');
    }
    return listOrdersPage({
      page: Number(sp.get('page')) || 1,
      pageSize: Number(sp.get('pageSize')) || 14,
      status: status as 'all' | OrderStatus,
      search: sp.get('search') || '',
      fromIso: isoOrNull(sp.get('from')),
      toIso: isoOrNull(sp.get('to')),
    });
  });
}
