import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewForm } from './ReviewForm';

beforeEach(() => {
  URL.createObjectURL = () => 'blob:preview';
  URL.revokeObjectURL = () => undefined;
  vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo, init?: RequestInit) => {
    return {
      ok: true,
      status: 201,
      json: async () => ({ success: true, data: { id: 'review' } }),
      text: async () => String(init?.body ?? ''),
    };
  }));
});

describe('review photos', () => {
  it('saves the rating and text without the selected photo', async () => {
    render(<ReviewForm bookingId="30000000-0000-4000-8000-000000000001" token="token" review={null} onSaved={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: '5 star' }));
    fireEvent.change(screen.getByPlaceholderText('Write about the visit (optional)'), { target: { value: 'Loved it' } });
    const file = new File(['photo'], 'visit.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Add photos'), { target: { files: [file] } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit review' }));
    await waitFor(() => expect(fetch).toHaveBeenCalled());
    const init = vi.mocked(fetch).mock.calls[0]?.[1];
    const body = JSON.parse(String(init?.body));
    expect(body).toEqual({ rating: 5, body: 'Loved it' });
    expect(JSON.stringify(body)).not.toContain('photo');
    expect(init?.body).not.toBeInstanceOf(FormData);
  });
});
