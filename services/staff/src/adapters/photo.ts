import { randomUUID } from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import { env } from '../config/env';
import { StaffError } from '../http/app';

const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);

export async function storeStaffPhoto(contentType: string, dataBase64: string): Promise<string> {
  if (!allowed.has(contentType)) {
    throw new StaffError(400, 'PHOTO_TYPE_INVALID', 'Staff photos must be JPEG, PNG, or WebP');
  }
  const bytes = Buffer.from(dataBase64, 'base64');
  if (bytes.length === 0 || bytes.length > 1_500_000) {
    throw new StaffError(400, 'PHOTO_TOO_LARGE', 'Staff photos must be under 1.5 MB');
  }
  if (env.CLOUDINARY_CLOUD_NAME && env.CLOUDINARY_API_KEY && env.CLOUDINARY_API_SECRET) {
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
    const uploaded = await cloudinary.uploader.upload(`data:${contentType};base64,${dataBase64}`, {
      folder: 'staff',
      public_id: randomUUID(),
      resource_type: 'image',
    });
    return uploaded.secure_url;
  }
  return `data:${contentType};base64,${dataBase64}`;
}
