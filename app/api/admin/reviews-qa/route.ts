import { listProductReviews } from '@/app/actions/product-reviews';
import { listProductQuestions } from '@/app/actions/product-qa';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(async () => {
    const [reviews, questions] = await Promise.all([listProductReviews(), listProductQuestions()]);
    return { reviews, questions };
  });
}
