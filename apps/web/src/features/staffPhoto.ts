const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/jpg']);

export async function fileToPhoto(file: File): Promise<{ contentType: 'image/jpeg'; dataBase64: string }> {
  if (file.type && !allowed.has(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) {
    throw new Error('Staff photos must be JPEG, PNG, or WebP');
  }
  const bitmap = await createImageBitmap(file);
  const max = 900;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Could not read photo');
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((value) => (value ? resolve(value) : reject(new Error('Could not read photo'))), 'image/jpeg', 0.85);
  });
  if (blob.size > 1_500_000) throw new Error('Staff photos must be under 1.5 MB');
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return { contentType: 'image/jpeg', dataBase64: btoa(binary) };
}
