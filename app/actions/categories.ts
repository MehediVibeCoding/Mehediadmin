'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { revalidateVangcurCatalog } from '@/lib/revalidateVangcurCatalog';
import { createServiceRoleClient } from '@/lib/supabase/server';
import { requireAdmin } from '@/lib/auth-guard';
import { DEFAULT_CATEGORIES, type CategoryOption } from '@/lib/constants/categories';
import { sanitizeIcon } from '@/lib/sanitizeIcon';
import { sanitizeInput } from '@/lib/security';

const SETTING_KEY = 'vc_categories';

// অডিট §২.১: আইকন ডাটাবেজে লেখার আগে সার্ভারেই স্যানিটাইজ + দৈর্ঘ্য সীমা
function cleanIcon(raw: string | undefined): string {
  return sanitizeIcon(raw) || '📦';
}

// legacy getCats()-এর সমতুল্য — কোনো আলাদা "categories" টেবিল নেই, বরং
// store_settings key 'vc_categories'-এ owner-এর সেভ করা কাস্টম লিস্ট (JSON
// array) থাকলে সেটাই authority, না থাকলে DEFAULT_CATEGORIES fallback।
export async function getCategories(): Promise<CategoryOption[]> {
  await requireAdmin();
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase
    .from('store_settings')
    .select('setting_value')
    .eq('setting_key', SETTING_KEY)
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

// legacy saveCats() — products.ts-এর writeOrder()-এর মতোই upsert, fallback delete+insert
async function persistCategories(cats: CategoryOption[]): Promise<void> {
  const supabase = createServiceRoleClient();
  const { error: upsertError } = await supabase
    .from('store_settings')
    .upsert({ setting_key: SETTING_KEY, setting_value: JSON.stringify(cats) }, { onConflict: 'setting_key' });
  if (upsertError) throw new Error('ক্যাটাগরি সেভ ব্যর্থ: ' + upsertError.message);
  revalidatePath('/design/categories');
  revalidatePath('/products'); // Products-এর ক্যাটাগরি dropdown/ফিল্টার এর উপর নির্ভরশীল
  // 🔒 A4 ফিক্স — ব্যাকগ্রাউন্ডে পাঠানো হচ্ছে, সেভ বাটন অকারণে কয়েক সেকেন্ড আটকে থাকবে না
  after(async () => { await revalidateVangcurCatalog(); });
}

export interface CategoryActionResult {
  ok: boolean;
  message?: string;
}

// legacy addNewCategory() + saveCategoryEdit()-এর "নতুন" শাখা
export async function addCategory(input: { id: string; name: string; icon: string }): Promise<CategoryActionResult> {
  await requireAdmin();
  const id = input.id.trim().toLowerCase().replace(/\s/g, '');
  const name = sanitizeInput(input.name);
  const icon = cleanIcon(input.icon);

  if (!name) return { ok: false, message: 'ক্যাটাগরির নাম দিন' };
  if (!id) return { ok: false, message: 'ক্যাটাগরির ID দিন' };
  if (!/^[a-z0-9-]+$/.test(id)) return { ok: false, message: 'ID-তে শুধু ছোট হাতের ইংরেজি অক্ষর, সংখ্যা ও - চলবে' };

  const cats = await getCategories();
  if (cats.find((c) => c.id === id)) {
    return { ok: false, message: 'এই ID ইতিমধ্যে আছে!' };
  }

  await persistCategories([...cats, { id, name, icon }]);
  return { ok: true };
}

// legacy saveCategoryEdit()-এর "এডিট" শাখা — id ইচ্ছাকৃতভাবে অপরিবর্তিত থাকে (legacy-ও তাই করত)
export async function updateCategory(
  id: string,
  input: { name: string; icon: string }
): Promise<CategoryActionResult> {
  await requireAdmin();
  const name = sanitizeInput(input.name);
  const icon = cleanIcon(input.icon);
  if (!name) return { ok: false, message: 'ক্যাটাগরির নাম দিন' };

  const cats = await getCategories();
  const idx = cats.findIndex((c) => c.id === id);
  if (idx === -1) return { ok: false, message: 'ক্যাটাগরি খুঁজে পাওয়া যায়নি' };

  cats[idx] = { ...cats[idx], name, icon };
  await persistCategories(cats);
  return { ok: true };
}

// legacy deleteCategory()
export async function deleteCategory(id: string): Promise<CategoryActionResult> {
  await requireAdmin();
  const cats = await getCategories();
  const next = cats.filter((c) => c.id !== id);
  if (next.length === cats.length) return { ok: false, message: 'ক্যাটাগরি খুঁজে পাওয়া যায়নি' };
  await persistCategories(next);
  return { ok: true };
}

// legacy drag/drop-এর পর saveCats(reordered) — এখানে reorder করা পুরো id লিস্ট নেওয়া হয়
export async function reorderCategories(orderedIds: string[]): Promise<CategoryActionResult> {
  await requireAdmin();
  const cats = await getCategories();
  const byId = new Map(cats.map((c) => [c.id, c]));
  const reordered = orderedIds.map((id) => byId.get(id)).filter((c): c is CategoryOption => !!c);
  // orderedIds-এ না থাকা কোনো ক্যাটাগরি থেকে গেলে (edge case) শেষে জুড়ে দাও, যাতে হারিয়ে না যায়
  cats.forEach((c) => {
    if (!orderedIds.includes(c.id)) reordered.push(c);
  });
  await persistCategories(reordered);
  return { ok: true };
}
