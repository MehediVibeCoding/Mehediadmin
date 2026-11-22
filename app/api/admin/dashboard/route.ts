import { getDashboardData } from '@/app/actions/dashboard';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

// সার্ভারে ২ মিনিট ট্যাগ-ক্যাশ (getDashboardData-র ভেতরে) — ব্রাউজারে SWR আগের ডাটা সাথে সাথে দেখায়।
export async function GET() {
  return adminJson(() => getDashboardData());
}
