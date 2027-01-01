// মালিকের আপলোড করা ছবি যেমন আছে তেমনই থাকে। শুধু PNG/WebP হলে Instagram-এর জন্য JPEG-এ বদলানো হয়
// (Instagram শুধু JPEG নেয়)। কোনো লেখা, দাম বা লোগো বসানো হয় না।
export async function toInstagramJpeg(file: File): Promise<File> {
  if (file.type === 'image/jpeg') return file;
  try {
    const sharp = (await import('sharp')).default;
    const buf = await sharp(Buffer.from(await file.arrayBuffer())).rotate().flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer();
    return new File([new Uint8Array(buf)], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
  } catch {
    return file;
  }
}
