import { getCategories } from '@/app/actions/categories';
import { getCategoryCounts } from '@/app/actions/products';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(async () => {
    const [categories, counts] = await Promise.all([getCategories(), getCategoryCounts()]);
    const productCounts: Record<string, number> = {};
    categories.forEach((c) => {
      productCounts[c.id] = c.id === 'all' ? counts.all : counts.byCat[c.id] || 0;
    });
    return { categories, productCounts };
  });
}
