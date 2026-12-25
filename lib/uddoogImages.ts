// Uddoog-এর ছবি নামিয়ে R2-তে তোলা। ⚠️ শুধু সার্ভারে চলে।
import { uploadToR2 } from '@/lib/r2';
import { MAX_UPLOAD_BYTES, validateImageUpload } from '@/lib/uploadValidation';
import { resolveUddoogAssetUrl } from '@/lib/uddoog';
import { createServiceRoleClient } from '@/lib/supabase/server';

// R2-তে Uddoog-এর ছবির ফোল্ডার (URL-এ Uddoog শব্দটা আসে না)। বদলাতে চাইলে env UDDOOG_IMAGE_PREFIX।
const IMAGE_PREFIX = (process.env.UDDOOG_IMAGE_PREFIX || 'product').replace(/[^a-z0-9_-]/gi, '') || 'product';

// ছবি নামানো — শুধু https, ৮ MB সীমা, ১২ সেকেন্ড টাইমআউট; ধরন magic bytes দেখে ঠিক করা হয়
// ব্যর্থ হলে কারণও ফেরত দেয় (ইমপোর্টের হলুদ বক্সে দেখানোর জন্য) — কোনো গোপন তথ্য কারণে থাকে না।
// ব্রাউজারের মতো User-Agent/Referer পাঠানো হয়, কারণ হোস্টিং অনেক সময় সার্ভার-টু-সার্ভার অনুরোধ আটকে দেয়।
async function downloadAsImageFile(url: string, fileName: string): Promise<{ file: File | null; reason?: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(url, {
      signal: ctrl.signal,
      cache: 'no-store',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8,*/*;q=0.5',
        Referer: 'https://dropshop.com.bd/',
      },
    });
    if (!res.ok) return { file: null, reason: `ডাউনলোড HTTP ${res.status}` };
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length === 0) return { file: null, reason: 'ছবির ফাইল খালি' };
    if (buf.length > MAX_UPLOAD_BYTES) return { file: null, reason: 'ছবি অনেক বড়' };
    let type = '';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) type = 'image/jpeg';
    else if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) type = 'image/png';
    else if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 && buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50) type = 'image/webp';
    if (!type) return { file: null, reason: 'ছবির ধরন jpg/png/webp নয়' };
    return { file: new File([buf], fileName, { type }) };
  } catch (e) {
    const aborted = e instanceof Error && e.name === 'AbortError';
    return { file: null, reason: aborted ? 'ডাউনলোড টাইমআউট' : 'ডাউনলোডে সংযোগ ব্যর্থ' };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * প্রোডাক্টে আসল ছবি না থাকলে Uddoog ক্যাটালগ থেকে এনে বসায় (থাম্বনেইল আগে, তারপর গ্যালারি, সর্বোচ্চ ৬টা)।
 * true = এখন ছবি আছে (বা Uddoog-এ কোনো ছবিই নেই); false = আনা যায়নি।
 */
export async function ensureProductImages(productId: number): Promise<boolean> {
  const db = createServiceRoleClient();
  const [{ data: product }, { data: link }] = await Promise.all([
    db.from('custom_products').select('name, imgs').eq('id', productId).maybeSingle(),
    db.from('uddoog_product_links').select('uddoog_product_id').eq('local_product_id', productId).maybeSingle(),
  ]);
  if (!product) return false;
  const current = Array.isArray(product.imgs) ? (product.imgs as unknown[]) : [];
  if (current.some((u) => typeof u === 'string' && u.startsWith('http'))) return true;
  if (!link) return false;
  const { data: cat } = await db.from('uddoog_catalog').select('thumbnail, gallery').eq('uddoog_product_id', link.uddoog_product_id).maybeSingle();
  const raw: unknown[] = [cat?.thumbnail, ...(Array.isArray(cat?.gallery) ? (cat.gallery as unknown[]) : [])];
  const urls = Array.from(new Set(raw.map((r) => (typeof r === 'string' ? resolveUddoogAssetUrl(r) : null)).filter((u): u is string => Boolean(u)))).slice(0, 6);
  if (!urls.length) return true;
  const name = String(product.name || '');
  const uploaded = await Promise.all(
    urls.map(async (u, i) => {
      const dl = await downloadAsImageFile(u, `img-${i}`);
      if (!dl.file) return null;
      const v = await validateImageUpload(dl.file);
      if (!v.ok || !v.ext) return null;
      const r = await uploadToR2(dl.file, IMAGE_PREFIX, v.ext, name);
      return r.ok && r.url ? r.url : null;
    }),
  );
  const imgs = uploaded.filter((u): u is string => Boolean(u));
  if (!imgs.length) return false;
  const { error } = await db.from('custom_products').update({ imgs, img_alts: imgs.map(() => name) }).eq('id', productId);
  return !error;
}
