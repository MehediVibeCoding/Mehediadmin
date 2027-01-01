import StaffShell from '@/components/staff/StaffShell';
import { getStaffOverview } from '@/app/actions/staff';

// AI লেখা, ছবি জোড়া ও এখনই-চালানোয় সময় লাগে
export const maxDuration = 300;
export const dynamic = 'force-dynamic';

export default async function AiStaffPage() {
  const overview = await getStaffOverview();
  return (
    <div className="mx-auto w-full max-w-[900px]">
      <StaffShell initial={overview} />
    </div>
  );
}
