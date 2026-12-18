import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewForm } from './ReviewForm';

const bookingId = '30000000-0000-4000-8000-000000000001';

beforeEach(() => {
  URL.createObjectURL = () => 'blob:preview';
  URL.revokeObjectURL = () => undefined;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('api.cloudinary.com')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ public_id: 'reviews/booking/file', resource_type: 'image', bytes: 5 }),
      };
    }
    if (url.endsWith('/uploads')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          success: true,
          data: {
            cloudName: 'demo',
            apiKey: 'key',
            timestamp: 1,
            signature: 'sig',
            publicId: 'reviews/booking/file',
            resourceType: 'image',
            uploadPreset: 'arcade_reviews',
          },
        }),
      };
    }
    return {
      ok: true,
      status: 201,
      json: async () => ({ success: true, data: { id: 'review' } }),
      text: async () => String(init?.body ?? ''),
    };
  }));
});

describe('review files', () => {
  it('uploads the selected photo to Cloudinary and saves only its id', async () => {
    render(<ReviewForm bookingId={bookingId} token="token" review={null} onSaved={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: '5 star' }));
    fireEvent.change(screen.getByPlaceholderText('Write about the visit (optional)'), { target: { value: 'Loved it' } });
    const file = new File(['photo'], 'visit.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Add files'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => String(input).includes('/review') && !String(input).includes('/uploads'))).toBe(true));
    const upload = vi.mocked(fetch).mock.calls.find(([input]) => String(input).includes('api.cloudinary.com'));
    expect(upload?.[1]?.body).toBeInstanceOf(FormData);
    const saved = vi.mocked(fetch).mock.calls.find(([input]) => String(input).includes('/review') && !String(input).includes('/uploads'));
    const body = JSON.parse(String(saved?.[1]?.body));
    expect(body).toEqual({
      rating: 5,
      body: 'Loved it',
      media: [{ publicId: 'reviews/booking/file', resourceType: 'image', bytes: 5 }],
    });
    expect(JSON.stringify(body)).not.toContain('photo');
    expect(saved?.[1]?.body).not.toBeInstanceOf(FormData);
  });
});
