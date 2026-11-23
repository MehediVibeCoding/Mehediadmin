import { getHeroCards, getHeroProductOptions } from '@/app/actions/hero-cards';
import { getCategories } from '@/app/actions/categories';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(async () => {
    const [cards, categories, products] = await Promise.all([getHeroCards(), getCategories(), getHeroProductOptions()]);
    return { cards, categories: categories.filter((c) => c.id !== 'all'), products };
  });
}
