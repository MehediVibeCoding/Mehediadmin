import { ProductsLoader } from '@/components/admin/pageLoaders';

// 🚀 পেজ-শেল সাথে সাথে খোলে (সার্ভারে কোনো ডাটা-অপেক্ষা নেই); ক্যাটাগরি/তালিকা/গণনা ক্লায়েন্ট থেকে
// /api/admin/* GET রুটে আসে (SWR) — ProductsPageClient দ্রষ্টব্য।
export const dynamic = 'force-dynamic';

export default function ProductsPage() {
  return <ProductsLoader />;
}
