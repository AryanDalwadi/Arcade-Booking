import { randomUUID } from 'node:crypto';
import { v2 as cloudinary } from 'cloudinary';
import type { ResourceType } from '../domain/reviewMedia';

const uploadPreset = 'arcade_reviews';

type CloudinarySettings = { cloudName: string; apiKey: string; apiSecret: string };

function settings(): CloudinarySettings | null {
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim() ?? '';
  const apiKey = process.env.CLOUDINARY_API_KEY?.trim() ?? '';
  const apiSecret = process.env.CLOUDINARY_API_SECRET?.trim() ?? '';
  if (!cloudName || !apiKey || !apiSecret) return null;
  return { cloudName, apiKey, apiSecret };
}

function client(): CloudinarySettings | null {
  const config = settings();
  if (!config) return null;
  cloudinary.config({
    cloud_name: config.cloudName,
    api_key: config.apiKey,
    api_secret: config.apiSecret,
    secure: true,
  });
  return config;
}

export function cloudinaryReady(): boolean {
  return settings() !== null;
}

export function signReviewUpload(bookingId: string, resourceType: ResourceType) {
  const config = client();
  if (!config) return null;
  const timestamp = Math.round(Date.now() / 1000);
  const publicId = `reviews/${bookingId}/${randomUUID()}`;
  const params = { public_id: publicId, timestamp, type: 'authenticated', upload_preset: uploadPreset };
  return {
    cloudName: config.cloudName,
    apiKey: config.apiKey,
    timestamp,
    signature: cloudinary.utils.api_sign_request(params, config.apiSecret),
    publicId,
    resourceType,
    uploadPreset,
  };
}

export async function confirmReviewUpload(publicId: string, resourceType: ResourceType): Promise<{ bytes: number; format: string } | null> {
  if (!client()) return null;
  const found = await cloudinary.api.resource(publicId, { resource_type: resourceType, type: 'authenticated' }) as { bytes?: number; format?: string };
  return { bytes: Number(found.bytes ?? 0), format: String(found.format ?? '') };
}

export function reviewFileUrl(publicId: string, resourceType: ResourceType, format: string): string {
  if (!client()) return '';
  return cloudinary.url(publicId, {
    resource_type: resourceType,
    type: 'authenticated',
    sign_url: true,
    secure: true,
    expires_at: Math.floor(Date.now() / 1000) + 2 * 60 * 60,
    ...(format ? { format } : {}),
  });
}

export async function removeReviewFile(publicId: string, resourceType: ResourceType): Promise<void> {
  if (!client()) return;
  await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, type: 'authenticated', invalidate: true });
}
