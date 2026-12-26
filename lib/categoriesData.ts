import { createServiceRoleClient } from '@/lib/supabase/server';
import { DEFAULT_CATEGORIES, type CategoryOption } from '@/lib/constants/categories';

// লগইন-চেক ছাড়া পড়া: শুধু সার্ভারের ভেতরের কোডের জন্য (যেমন cron)।
// এই ফাইলে 'use server' দেওয়া যাবে না, দিলে ব্রাউজার থেকেও ডাকা যাবে।
export const CATEGORIES_SETTING_KEY = 'vc_categories';

// legacy getCats()-এর সমতুল্য — কোনো আলাদা "categories" টেবিল নেই, বরং
// store_settings key 'vc_categories'-এ owner-এর সেভ করা কাস্টম লিস্ট (JSON
// array) থাকলে সেটাই authority, না থাকলে DEFAULT_CATEGORIES fallback।
export async function loadCategories(): Promise<CategoryOption[]> {
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase
    .from('store_settings')
    .select('setting_value')
    .eq('setting_key', CATEGORIES_SETTING_KEY)
    .maybeSingle();

  if (error || !data?.setting_value) return DEFAULT_CATEGORIES;

  try {
    const raw = data.setting_value;
    const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (Array.isArray(parsed) && parsed.length) {
      return parsed.map((s: Partial<CategoryOption>) => ({
        id: s.id || '',
        name: s.name || s.id || '',
        icon: s.icon || '📦',
      }));
    }
  } catch {
    // parse ব্যর্থ হলে fallback-এই থাকো
  }
  return DEFAULT_CATEGORIES;
}
