import { timingSafeEqual } from 'crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { getAiConfig, processBatchSteps } from '@/lib/aiContent/pipeline';

// pg_cron প্রতি ২ মিনিটে এখানে আসে (অটো চালু থাকলে)। চাবি ডাটাবেজের uddoog_ai_secret টেবিলে।
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const { data } = await createServiceRoleClient().from('uddoog_ai_secret').select('value').eq('id', 1).maybeSingle();
  const a = Buffer.from(req.headers.get('authorization') || '');
  const b = Buffer.from(`Bearer ${data?.value ?? ''}`);
  if (!data?.value || a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }
  if (!(await getAiConfig()).auto) return NextResponse.json({ ok: true, state: 'off' });
  return NextResponse.json({ ok: true, ...(await processBatchSteps(3)) });
}
