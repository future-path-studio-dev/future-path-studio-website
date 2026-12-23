import { describe, expect, it } from 'vitest';

import {
  isValidRecordId,
  isEnquiryStatus,
  isConsultationStatus,
} from '@/features/admin/validation';

describe('Admin validation', () => {
  it('accepts a valid UUID', () => {
    expect(
      isValidRecordId('550e8400-e29b-41d4-a716-446655440000')
    ).toBe(true);
  });

  it('rejects invalid record IDs', () => {
    for (const value of ['', 'invalid-id', null, undefined, 123]) {
      expect(isValidRecordId(value)).toBe(false);
    }
  });

  it.each(['new', 'in_progress', 'resolved'])(
    'accepts enquiry status %s',
    (status) => {
      expect(isEnquiryStatus(status)).toBe(true);
    }
  );

  it.each(['pending', 'confirmed', 'completed', 'cancelled'])(
    'accepts consultation status %s',
    (status) => {
      expect(isConsultationStatus(status)).toBe(true);
    }
  );

  it('rejects invalid enquiry statuses', () => {
    for (const value of ['pending', 'deleted', '', null, undefined]) {
      expect(isEnquiryStatus(value)).toBe(false);
    }
  });

  it('rejects invalid consultation statuses', () => {
    for (const value of ['resolved', 'deleted', '', null, undefined]) {
      expect(isConsultationStatus(value)).toBe(false);
    }
  });
});
