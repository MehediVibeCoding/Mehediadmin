import PageHeader from '@/components/admin/PageHeader';
import UddoogClient from '@/components/uddoog/UddoogClient';
import { getUddoogOverview } from '@/app/actions/uddoog';

// ইমপোর্টে ছবি নামানো/আপলোডে সময় লাগে — Vercel ফাংশনের সীমা বাড়ানো (Hobby প্ল্যানে সর্বোচ্চ ৬০ সেকেন্ড)
export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export default async function UddoogPage() {
  const overview = await getUddoogOverview();
  return (
    <div className="mx-auto w-full max-w-[900px]">
      <PageHeader
        icon={
          <>
            <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
            <polyline points="3.27 6.96 12 12.01 20.73 6.96" />
          </>
        }
        title="Uddoog ড্রপশিপিং"
        subtitle="প্রোডাক্ট লিস্টিং আনা ও স্টক মেলানো"
      />
      <UddoogClient initial={overview} />
    </div>
  );
}
