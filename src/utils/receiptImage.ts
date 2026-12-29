/** Reads a photo of a bank receipt and shrinks it to a small JPEG that the server accepts. */
export async function receiptImage(file: File): Promise<string> {
  if (file.size > 15 * 1024 * 1024) throw new Error('حجم عکس فیش بیشتر از ۱۵ مگابایت است. عکس کم‌حجم‌تری انتخاب کنید.');
  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error('این فایل عکس نیست یا باز نمی‌شود. عکس دیگری انتخاب کنید.'));
      element.src = url;
    });
    const scale = Math.min(1, 1000 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale); canvas.height = Math.round(image.height * scale);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('آماده کردن عکس فیش انجام نشد. دوباره تلاش کنید.');
    context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    const good = canvas.toDataURL('image/jpeg', 0.75);
    return good.length > 400_000 ? canvas.toDataURL('image/jpeg', 0.5) : good;
  } finally { URL.revokeObjectURL(url); }
}
