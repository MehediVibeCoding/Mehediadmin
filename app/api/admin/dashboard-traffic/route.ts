import { getDashboardTraffic } from '@/app/actions/dashboardTraffic';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(() => getDashboardTraffic());
}
