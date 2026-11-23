import { listCoupons, getCouponStats } from '@/app/actions/coupons';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(async () => {
    const coupons = await listCoupons();
    const stats = await getCouponStats(coupons);
    return { coupons, stats };
  });
}
