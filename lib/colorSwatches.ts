export const KNOWN_SWATCHES: { keys: string[]; hex: string }[] = [
  { keys: ['black', 'কালো', 'ব্ল্যাক'], hex: '#1A1A1A' },
  { keys: ['white', 'সাদা', 'হোয়াইট'], hex: '#FFFFFF' },
  { keys: ['silver', 'সিলভার', 'রুপালি'], hex: '#C0C0C0' },
  { keys: ['gray', 'grey', 'ধূসর', 'গ্রে'], hex: '#9CA3AF' },
  { keys: ['red', 'লাল', 'রেড'], hex: '#E53935' },
  { keys: ['blue', 'নীল', 'ব্লু'], hex: '#1E88E5' },
  { keys: ['green', 'সবুজ', 'গ্রিন'], hex: '#43A047' },
  { keys: ['yellow', 'হলুদ', 'ইয়েলো'], hex: '#FDD835' },
  { keys: ['orange', 'কমলা', 'অরেঞ্জ'], hex: '#FB8C00' },
  { keys: ['pink', 'গোলাপি', 'পিংক'], hex: '#F48FB1' },
  { keys: ['purple', 'বেগুনি', 'পার্পল'], hex: '#8E24AA' },
  { keys: ['brown', 'বাদামি', 'ব্রাউন'], hex: '#795548' },
  { keys: ['gold', 'golden', 'সোনালি', 'গোল্ড'], hex: '#D4AF37' },
  { keys: ['beige', 'বেইজ'], hex: '#E6DACF' },
];

export function lookupSwatch(name: string): string {
  const n = name.trim().toLowerCase();
  if (!n) return '';
  for (const { keys, hex } of KNOWN_SWATCHES) {
    if (keys.some((k) => n === k || n.endsWith(' ' + k))) return hex;
  }
  return '';
}

export function normalizeHex(h: string): string {
  let v = h.replace('#', '').toUpperCase();
  if (v.length === 3) v = v.split('').map((c) => c + c).join('');
  return /^[0-9A-F]{6}$/.test(v) ? '#' + v : '';
}
