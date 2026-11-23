// গাইড টেমপ্লেট ম্যানেজার — guide_page_templates টেবিলের CRUD UI। শেল সাথে সাথে খোলে, ডাটা SWR-এ আসে।
import { GuideTemplatesLoader } from '@/components/admin/pageLoaders';

export const dynamic = 'force-dynamic';

export default function GuideTemplatesPage() {
  return <GuideTemplatesLoader />;
}
