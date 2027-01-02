// Uddoog-এর কাঁচা HTML → আমাদের আলাদা আলাদা ব্লক (বিবরণ, ফিচার, স্পেসিফিকেশন, প্যাকেজিং, এক নজরে)।
// বিশুদ্ধ ফাংশন, কোনো নেটওয়ার্ক/ডাটাবেজ নেই। নিয়ম: বাড়তি প্রচারণা ছাড়া কোনো লাইন হারাবে না —
// চিনতে না পারলে বিবরণেই থাকবে।

export const UDDOOG_DEFAULT_WARRANTY = '7 Days Replacement Warranty';

export interface UddoogContent {
  desc: string;
  features: string[];
  specs: Record<string, string>;
  packaging: string;
  quickSpecs: string;
}

const ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“',
  ndash: '–', mdash: '—', hellip: '…', times: '×', deg: '°', asymp: '≈', ge: '≥', le: '≤', plusmn: '±',
  bull: '•', middot: '·', trade: '™', reg: '®', copy: '©', micro: 'µ', ohm: 'Ω', Omega: 'Ω', rarr: '→', frac12: '½',
};

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z0-9]+);/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m;
  });
}

type Kind = 'h' | 'li' | 'p';
interface Line { kind: Kind; text: string }

// লেখার মাঝখানে গুঁজে দেওয়া "<strong>Features</strong> 1. ..." ধরনের শিরোনামকে আলাদা লাইনে আনা
const INLINE_HEADING =
  /<(strong|b)\b[^>]*>(\s*(?:key |main )?(?:features?|specifications?|description|packag(?:e|ing) ?(?:contents?|includes?|list)?|(?:what.?s )?in the box)(?:\s|&nbsp;)*[:：]?(?:\s|&nbsp;)*)<\/\1>/gi;

/** "1.ক 2. খ 3.গ ..." এক লাইনে থাকলে আলাদা আইটেমে ভাঙা; পরপর অন্তত ৩টা না মিললে null */
function splitNumbered(text: string): string[] | null {
  const marks: { start: number; end: number }[] = [];
  let from = 0;
  for (let n = 1; ; n++) {
    const re = new RegExp(`(^|\\s)${n}[.)]\\s*`, 'g');
    re.lastIndex = from;
    const m = re.exec(text);
    if (!m) break;
    marks.push({ start: m.index, end: re.lastIndex });
    from = re.lastIndex;
  }
  if (marks.length < 3) return null;
  const items = marks.map((m, i) => text.slice(m.end, marks[i + 1]?.start).trim()).filter(Boolean);
  const lead = text.slice(0, marks[0].start).trim();
  return lead ? [lead, ...items] : items;
}

function toLines(html: string): Line[] {
  const marked = html
    .replace(INLINE_HEADING, '<br>$2<br>')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|video|figure|iframe)[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/\[\/?[a-z_]+(?:\s[^\]]*)?\]/gi, '') // WordPress শর্টকোড
    // সোর্সের নিজের লাইন-ভাঙা অর্থহীন; সাধারণ লেখা (HTML ছাড়া) হলে রাখি
    .replace(/\n/g, /<(p|li|br|h\d|div)\b/i.test(html) ? ' ' : '\n')
    // <li>-এর ভেতরের <p> যেন আইটেমটা ভেঙে না ফেলে
    .replace(/(<li\b[^>]*>)\s*<p\b[^>]*>/gi, '$1')
    .replace(/<li\b[^>]*>/gi, '\n\u0001')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n\u0002')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(p|div|li|ul|ol|h[1-6]|tr|table)\b[^>]*>/gi, '\n')
    .replace(/<\/t[dh]>\s*<t[dh]\b[^>]*>/gi, ': ')
    .replace(/<[^>]+>/g, '');

  const out: Line[] = [];
  let pendingKind: Kind | null = null;
  for (const raw of marked.split('\n')) {
    const kind: Kind | null = raw.includes('\u0001') ? 'li' : raw.includes('\u0002') ? 'h' : null;
    const text = decode(raw.replace(/[\u0001\u0002]/g, ''))
      .replace(/</g, '＜') // sanitizeInput যেন "<55dB" কে ট্যাগ ভেবে কেটে না ফেলে
      .replace(/\s+/g, ' ')
      .replace(/^[\s•●▪✔✓*·]+|\s+$/g, '');
    if (!text) { pendingKind = kind ?? pendingKind; continue; }
    const items = splitNumbered(text);
    if (items) items.forEach((t) => out.push({ kind: 'li', text: t }));
    else out.push({ kind: kind ?? pendingKind ?? (/^\s*[•●▪✔✓]/.test(raw) ? 'li' : 'p'), text });
    pendingKind = null;
  }
  return out;
}

const PROMO = /best customer service|most affordable price|unbeatable prices|price in (bangladesh|bd)|dropshop|bdshop|(available|buy|get .{0,120}) in bangladesh/i;

/** প্রচারণার বাক্য বাদ; বাকি বাক্য থাকে */
function stripPromo(text: string): string {
  if (!PROMO.test(text) && !/in bangladesh\s*$/i.test(text)) return text;
  if (text.length < 140 && /in (bangladesh|bd)\b\s*[.:!]?$/i.test(text)) return '';
  return text.split(/(?<=[.!?।])\s+/).filter((s) => !PROMO.test(s)).join(' ').trim();
}

type Mode = 'desc' | 'features' | 'specs' | 'pack';

const SECTIONS: [Mode, RegExp][] = [
  ['pack', /^(?:packag(?:e|ing) ?(?:contents?|includes?|included|list)?|(?:what.?s )?in the box\??|what.?s in the (?:box|package)\??|box contents?|প্যাকেজিং(?: কন্টেন্ট)?|বক্সে যা(?: যা)? (?:আছে|পাবেন|থাকছে))$/i],
  ['specs', /^(?:(?:product |technical |key |main |general )?spec(?:ification)?s?(?: ?[&and]+ ?\w+)?|(?:প্রোডাক্ট )?স্পেসিফিকেশন)$/i],
  ['features', /^(?:(?:[\w\- ]{0,60} )?(?:key |main )?features?(?: ?(?:&|and) ?\w+)?|highlights|(?:প্রধান )?(?:ফিচার(?:স|সমূহ)?|বৈশিষ্ট্য(?:সমূহ)?))$/i],
  ['desc', /^(?:(?:product )?(?:description|overview|details|introduction)|installation.{0,30}|how to use.{0,30}|why (?:choose|buy).{0,60}|special note|বিবরণ)$/i],
];

function cleanHeading(s: string): string {
  return s.replace(/^[\s.\-–—\d)]+/, '').replace(/[\s:：\-–—]+$/, '').trim();
}

/** "Packaging Content:" অথবা "Features: ..." — সেকশন শিরোনাম চিনলে [mode, বাকি লেখা] */
function matchSection(text: string): [Mode, string] | null {
  const colon = text.search(/[:：]/);
  const tries: [string, string][] = [[text, '']];
  if (colon > 0) tries.push([text.slice(0, colon), text.slice(colon + 1).trim()]);
  for (const [head, rest] of tries) {
    const h = cleanHeading(head);
    if (!h || h.length > 70) continue;
    for (const [mode, re] of SECTIONS) if (re.test(h)) return [mode, rest];
  }
  return null;
}

/** ছোট "নাম: মান" হলে জোড়া, না হলে null */
function pair(text: string): [string, string] | null {
  const m = text.match(/^([^:：]{2,40})[:：]\s*(.+)$/);
  if (!m) return null;
  const k = m[1].trim();
  const v = m[2].trim().replace(/[;,]+$/, '');
  if (!v || /;/.test(k) || v.length > 90 || k.split(' ').length > 5 || /[.!?]/.test(k) || /^(note|warning|http|https)$/i.test(k)) return null;
  return [k, v];
}

/** "Battery: 500mAh; Charging time: 1.5h" → দুইটা জোড়া */
function pairs(text: string): [string, string][] | null {
  const parts = text.split(/;\s+/).filter(Boolean);
  if (parts.length > 1) {
    const all = parts.map(pair);
    if (all.every(Boolean)) return all as [string, string][];
  }
  const one = pair(text);
  return one ? [one] : null;
}

const QUICK_KEYS = [
  /battery|ব্যাটারি/i, /capacity/i, /playtime|play time|usage time|run ?time|working time/i, /power|watt|output/i,
  /bluetooth|connectivity/i, /charging/i, /resolution|brightness|lumen/i, /size|dimension/i, /material/i, /weight/i, /model/i,
];

function quickFrom(specs: Record<string, string>): string {
  const used = new Set<string>();
  for (const re of QUICK_KEYS) {
    const k = Object.keys(specs).find((key) => !used.has(key) && re.test(key) && specs[key].length <= 40);
    if (k) used.add(k);
    if (used.size === 5) break;
  }
  return Array.from(used).map((k) => `${k}: ${specs[k].replace(/•/g, ',')}`).join(' • ');
}

export function parseUddoogDescription(html: string): UddoogContent {
  const desc: { text: string; li: boolean }[] = [];
  const features: string[] = [];
  const specs: Record<string, string> = {};
  const pack: string[] = [];
  let mode: Mode = 'desc';
  let sub = ''; // ফিচারের ভেতরের ছোট শিরোনাম

  const addSpec = ([k, v]: [string, string]) => {
    if (!specs[k]) specs[k] = v;
    else if (specs[k] !== v) specs[k] += `, ${v}`;
  };
  const addFeature = (text: string) => {
    const m = text.match(/^([^:：]{3,60})[:：]\s+(.+)$/);
    const body = m ? `**${m[1].trim()}:** ${m[2]}` : text;
    features.push(sub ? `**${sub}** – ${text}` : body);
    sub = '';
  };
  const flushSub = () => { if (sub) { features.push(sub); sub = ''; } };

  for (const line of toLines(html || '')) {
    let { text } = line;
    const section = matchSection(text);
    if (section) {
      flushSub();
      mode = section[0];
      if (!section[1]) continue;
      text = section[1];
    }
    text = stripPromo(text);
    if (!text) continue;

    if (mode === 'pack') {
      if (text.length <= 120 && line.kind !== 'h') { pack.push(text); continue; }
      mode = 'desc';
    }
    if (line.kind === 'h') {
      if (mode === 'features') { flushSub(); sub = cleanHeading(text); }
      else { mode = 'desc'; desc.push({ text, li: false }); }
      continue;
    }
    const kv = pairs(text);
    if (mode === 'features') {
      if (line.kind === 'li' || text.length <= 160) addFeature(text);
      else if (sub) addFeature(text);
      else desc.push({ text, li: false });
    } else if (mode === 'specs') {
      if (kv) kv.forEach(addSpec);
      else if (line.kind === 'li' || text.length <= 120) addFeature(text);
      else desc.push({ text, li: false });
    } else if (kv && (line.kind === 'li' || kv[0][1].length <= 60)) {
      kv.forEach(addSpec);
    } else if (line.kind === 'li') {
      addFeature(text);
    } else {
      desc.push({ text, li: false });
    }
  }
  flushSub();

  return {
    desc: desc.map((d) => d.text).join('\n\n'),
    features,
    specs,
    packaging: pack.join('\n'),
    quickSpecs: quickFrom(specs),
  };
}

// ─────────── নাম দেখে ক্যাটাগরি ───────────
// ক্রম গুরুত্বপূর্ণ: নির্দিষ্টটা আগে (যেমন "Table Lamp ... Bluetooth Speaker" নয়, আগে স্পিকার/হিউমিডিফায়ার)
const CATEGORY_RULES: [string, RegExp][] = [
  ['powerstrip', /power (strip|socket)|lamp holder|smart switch/i],
  ['crystalball', /crystal ball/i],
  ['waterbottle', /water bottle/i],
  ['humidifier', /humidifier|diffuser|essential oil/i],
  ['projector', /projector/i],
  ['tws', /^(?!.*(usb-c|wired)).*(\btws\b|earbuds?\b)/i],
  ['headphone', /headphones?|headset|earphones?|in-ear|earbuds?/i],
  ['btspeaker', /speaker/i],
  ['wifiups', /\bups\b/i],
  ['powerbank', /power ?bank/i],
  ['gimbal', /gimbal/i],
  ['alarmclock', /clock/i],
  ['fan', /\bfan\b|air cooler/i],
  ['keyboard', /keyboard/i],
  ['mouse', /\bmouse\b/i],
  ['rgb', /\brgb\b|neon|strip light/i],
  ['lamp', /\blamp\b/i],
  ['light', /^(?!.*massage).*(\blights?\b|flashlight|torch|lantern)/i],
  ['kitchenaccessories', /kettle|juicer|mixer|beater|knife|stove/i],
  ['hairdryer', /hair ?dryer|trimmer|clipper|toothbrush|massage gun|manicure|ears? cleaning/i],
  ['mobilegear', /^(?!.*gimbal).*(tripod|phone (stand|holder|cooler|case)|vacuum phone holder|selfie monitor)/i],
  ['microphone', /^(?!.*(earphone|headphone|headset|speaker)).*(microphone|boom arm)/i],
  ['tracker', /air ?tag|mi ?tag|li ?tag|\bitag\b|smart (location )?(tracker|finder)|item finder/i],
  ['battery', /^(?!.*(\bups\b|spray)).*(coin cell|\baaa? 1\.5v|lifepo4 lithium battery)/i],
  ['usbhub', /\bhub\b|multi-port usb|nano usb adapter|router stand|memory card|tf card/i],
  ['cable', /cable|charger|adapter/i],
  ['toys', /\btoys?\b|drone|gaming console|inflatable/i],
  ['unique-tools', /drill|tool|tester|spray|scale|printer|wrench|lighter/i],
  ['camera', /camera|webcam|siren alarm/i],
  ['accessories', /stand|holder|watch|case/i],
];

export function guessCategory(name: string, available: string[]): string | null {
  for (const [id, re] of CATEGORY_RULES) if (re.test(name) && available.includes(id)) return id;
  return null;
}
