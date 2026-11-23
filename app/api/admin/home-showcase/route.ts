import { getHomeShowcase, getCollectionCounts } from '@/app/actions/home-showcase';
import { getCategories } from '@/app/actions/categories';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(async () => {
    const [config, categories, collectionCounts] = await Promise.all([
      getHomeShowcase(),
      getCategories(),
      getCollectionCounts(),
    ]);
    return { config, categories: categories.filter((c) => c.id !== 'all'), collectionCounts };
  });
}
