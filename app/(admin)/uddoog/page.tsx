import UddoogShell from '@/components/uddoog/UddoogShell';
import { getUddoogOverview } from '@/app/actions/uddoog';

// AI লেখার ধাপ ও ছবি আনায় সময় লাগে
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export default async function UddoogPage() {
  const overview = await getUddoogOverview();
  return (
    <div className="mx-auto w-full max-w-[900px]">
      <UddoogShell initial={overview} />
    </div>
  );
}
