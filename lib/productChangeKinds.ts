// ফাইলের পাথ: lib/productChangeKinds.ts
// প্রোডাক্ট এডিটে কোন ফিল্ড বদলাল দেখে লাইভ সাইটকে জানানোর "বদলের ধরন" বের করে (পিউর ফাংশন, ডাটাবেজ ছাড়া)।
// ধরনগুলোর মানে ও লাইভ সাইটে কী মোছে: cloud-vangcur → lib/catalogPurge.ts (ছক)।
//
// 🛡️ নিরাপত্তা: কোনো ফিল্ড নিচের তালিকার কোনোটাতেই না থাকলে (ভবিষ্যতে নতুন কলাম যোগ হলে) `unknown` ফিরে আসে — কলার তখন
// আর্গুমেন্ট ছাড়া revalidateVangcurCatalog() ডাকে, মানে পুরো পার্জ। তাই নতুন ফিল্ড কখনো "চুপচাপ না-মোছা" থাকবে না।
// সন্দেহে (জেসন কী-ক্রম ইত্যাদির কারণে "বদলেছে" ভুল ধরা পড়লে) ফল শুধু একটু বেশি মোছা, কম নয়।

import type { ProductChangeType } from '@/lib/revalidateVangcurCatalog';

const GROUPS: Record<Exclude<ProductChangeType, 'created' | 'deleted'>, readonly string[]> = {
  price: ['price', 'old'],
  badge: ['badge'],
  stock: ['stock'],
  // নাম/ছবি/রেটিং ও কার্ড-সার্চ-তালিকায় দেখা যায় এমন সব (ক্যাটাগরি, কালেকশন, স্পেক, ব্র্যান্ড, ওয়ারেন্টি, রঙ)
  display: ['name', 'name_bn', 'cat', 'cats', 'imgs', 'img_alts', 'rating', 'specs', 'warranty', 'brand', 'color_name', 'color_swatch', 'collections'],
  // শুধু প্রোডাক্টের নিজের পেজে
  content: ['desc_text', 'features', 'faqs', 'power_info', 'info_boxes', 'meta_title', 'meta_description', 'og_description', 'quick_specs_text', 'packaging_content'],
};

const KEY_TO_TYPE = new Map<string, keyof typeof GROUPS>();
for (const [type, keys] of Object.entries(GROUPS)) {
  for (const k of keys) KEY_TO_TYPE.set(k, type as keyof typeof GROUPS);
}

/** কী-ক্রম-নিরপেক্ষ তুলনার জন্য: ফাঁকা/নাল এক, সংখ্যা-স্ট্রিং সংখ্যা, অবজেক্টের কী সাজানো */
function canon(v: unknown): string {
  const norm = (x: unknown): unknown => {
    if (x === undefined || x === null || x === '') return null;
    if (typeof x === 'string' && x.trim() !== '' && Number.isFinite(Number(x))) return Number(x);
    if (Array.isArray(x)) return x.map(norm);
    if (typeof x === 'object') {
      const o = x as Record<string, unknown>;
      return Object.fromEntries(Object.keys(o).sort().map((k) => [k, norm(o[k])]));
    }
    return x;
  };
  return JSON.stringify(norm(v));
}

export interface ClassifiedChange {
  types: ProductChangeType[];
  /** কোনো তালিকায় নেই এমন ফিল্ড যা বদলেছে — থাকলে কলার পুরো পার্জ চালাবে */
  unknown: string[];
  nameChanged: boolean;
}

/** `before` = ডাটাবেজের আগের সারি, `after` = এইমাত্র লেখা মান (শুধু যে কী-গুলো লেখা হয়েছে সেগুলোই তুলনা হয়) */
export function classifyProductChange(before: Record<string, unknown>, after: Record<string, unknown>): ClassifiedChange {
  const types = new Set<ProductChangeType>();
  const unknown: string[] = [];
  for (const key of Object.keys(after)) {
    if (canon(before[key]) === canon(after[key])) continue;
    const type = KEY_TO_TYPE.get(key);
    if (type) types.add(type);
    else if (key !== 'sort_order') unknown.push(key); // sort_order এডিট ফর্মে বদলায় না; বদলালে ক্রম-বদল → unknown নয় বরং নিচে সামলানো
  }
  return {
    types: [...types],
    unknown,
    nameChanged: canon(before.name) !== canon(after.name),
  };
}
