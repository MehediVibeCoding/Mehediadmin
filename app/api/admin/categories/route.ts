import { getCategories } from '@/app/actions/categories';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(() => getCategories());
}
