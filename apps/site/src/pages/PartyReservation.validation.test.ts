import { describe, expect, it } from 'vitest';
import { contactFieldErrors, guestOfHonorErrors } from './PartyReservation';

describe('party booking validation', () => {
  it('requires the guest of honor name and age', () => {
    expect(guestOfHonorErrors('', '')).toEqual({
      honorName: 'Enter the guest of honor name.',
      honorAge: 'Choose the guest of honor age.',
    });
    expect(guestOfHonorErrors('Asha', '8')).toEqual({ honorName: '', honorAge: '' });
  });

  it('requires a 10-digit mobile number and a valid email', () => {
    expect(contactFieldErrors({ firstName: '', lastName: '', phone: '12345', email: 'not-an-email' })).toEqual({
      firstName: 'Enter your first name.',
      lastName: 'Enter your last name.',
      phone: 'Enter a 10-digit mobile number.',
      email: 'Enter a valid email address.',
    });
    expect(contactFieldErrors({
      firstName: 'Asha',
      lastName: 'Shah',
      phone: '9876543210',
      email: 'asha@example.com',
    })).toEqual({ firstName: '', lastName: '', phone: '', email: '' });
  });
});
