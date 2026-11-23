import { listReviews } from '@/app/actions/reviews';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(() => listReviews());
}
