import { describe, expect, it } from 'vitest';
import { classifyUpload, mediaLimitMessage } from '../src/domain/reviewMedia';

describe('review file rules', () => {
  it('accepts a photo, a video, and a PDF inside the size limits', () => {
    expect(classifyUpload('image/png', 5 * 1024 * 1024)).toEqual({ kind: 'image', resourceType: 'image' });
    expect(classifyUpload('video/mp4', 50 * 1024 * 1024)).toEqual({ kind: 'video', resourceType: 'video' });
    expect(classifyUpload('application/pdf', 10 * 1024 * 1024)).toEqual({ kind: 'file', resourceType: 'raw' });
  });

  it('rejects an oversized video and an unknown type', () => {
    expect(classifyUpload('video/mp4', 50 * 1024 * 1024 + 1)).toEqual({ error: 'That video must be under 50 MB.' });
    expect(classifyUpload('image/gif', 1000)).toEqual({ error: 'Use a JPEG, PNG, WebP, MP4, WebM, or PDF file.' });
    expect(mediaLimitMessage('image')).toBe('You can add up to 3 photos.');
  });
});
