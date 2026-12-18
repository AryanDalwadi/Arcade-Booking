export type UploadKind = 'image' | 'video' | 'file';
export type ResourceType = 'image' | 'video' | 'raw';

const fiveMb = 5 * 1024 * 1024;
const tenMb = 10 * 1024 * 1024;
const fiftyMb = 50 * 1024 * 1024;

const rules: Record<string, { kind: UploadKind; resourceType: ResourceType; maxBytes: number; limit: string }> = {
  'image/jpeg': { kind: 'image', resourceType: 'image', maxBytes: fiveMb, limit: '5 MB' },
  'image/png': { kind: 'image', resourceType: 'image', maxBytes: fiveMb, limit: '5 MB' },
  'image/webp': { kind: 'image', resourceType: 'image', maxBytes: fiveMb, limit: '5 MB' },
  'video/mp4': { kind: 'video', resourceType: 'video', maxBytes: fiftyMb, limit: '50 MB' },
  'video/webm': { kind: 'video', resourceType: 'video', maxBytes: fiftyMb, limit: '50 MB' },
  'application/pdf': { kind: 'file', resourceType: 'raw', maxBytes: tenMb, limit: '10 MB' },
};

export const mediaCaps: Record<UploadKind, number> = { image: 3, video: 1, file: 1 };

export function classifyUpload(contentType: string, bytes: number): { error: string } | { kind: UploadKind; resourceType: ResourceType } {
  const rule = rules[contentType];
  if (!rule) return { error: 'Use a JPEG, PNG, WebP, MP4, WebM, or PDF file.' };
  if (!Number.isInteger(bytes) || bytes <= 0 || bytes > rule.maxBytes) {
    return { error: `That ${rule.kind} must be under ${rule.limit}.` };
  }
  return { kind: rule.kind, resourceType: rule.resourceType };
}

export function mediaLimitMessage(kind: UploadKind): string {
  if (kind === 'image') return 'You can add up to 3 photos.';
  if (kind === 'video') return 'You can add 1 video.';
  return 'You can add 1 PDF.';
}
