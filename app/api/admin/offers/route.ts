import { getOfferConfig } from '@/app/actions/offers';
import { listProductsForPicker } from '@/app/actions/products';
import { adminJson } from '@/lib/adminRoute';

export const dynamic = 'force-dynamic';

export async function GET() {
  return adminJson(async () => {
    const [config, products] = await Promise.all([getOfferConfig(), listProductsForPicker()]);
    return { config, products };
  });
}
