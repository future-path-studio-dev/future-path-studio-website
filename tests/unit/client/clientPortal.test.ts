import { describe, expect, it } from 'vitest';
import {
  consultationStatusDisplay,
  enquiryStatusDisplay,
  formatCalendarDate,
  formatTimestamp,
  isOpenEnquiry,
  isUpcomingConsultation,
} from '../../../features/client/format';
import { readProfile, validateProfile, validateProfileField } from '../../../features/client/profileValidation';
import { sampleClientPortalData } from '../../../features/client/sampleData';

describe('client portal formatting', () => {
  it('formats timestamps in Sydney time', () => {
    // 22:40 UTC on 2 Dec is 9:40am on 3 Dec in Sydney.
    expect(formatTimestamp('2026-12-02T22:40:00Z')).toBe('3 Dec 2026');
  });

  it('formats calendar dates without shifting the day', () => {
    expect(formatCalendarDate('2026-12-16')).toBe('Wed, 16 Dec 2026');
  });

  it('leaves unexpected values unchanged', () => {
    expect(formatCalendarDate('soon')).toBe('soon');
    expect(formatTimestamp('not a date')).toBe('not a date');
  });

  it('has a label for every database status', () => {
    expect(Object.keys(enquiryStatusDisplay).sort()).toEqual(['in_progress', 'new', 'resolved']);
    expect(Object.keys(consultationStatusDisplay).sort()).toEqual(['cancelled', 'completed', 'confirmed', 'pending']);
  });

  it('treats unresolved enquiries as open', () => {
    expect(isOpenEnquiry('new')).toBe(true);
    expect(isOpenEnquiry('in_progress')).toBe(true);
    expect(isOpenEnquiry('resolved')).toBe(false);
  });

  it('treats pending and confirmed consultations as upcoming', () => {
    expect(isUpcomingConsultation('pending')).toBe(true);
    expect(isUpcomingConsultation('confirmed')).toBe(true);
    expect(isUpcomingConsultation('completed')).toBe(false);
    expect(isUpcomingConsultation('cancelled')).toBe(false);
  });
});

describe('profile validation', () => {
  it('accepts valid details with an empty organisation', () => {
    expect(validateProfile({ firstName: 'Alex', lastName: 'Taylor', organisation: '' })).toEqual({});
  });

  it('requires first and last name', () => {
    expect(validateProfile({ firstName: ' ', lastName: '', organisation: '' })).toEqual({
      firstName: 'First name is required.',
      lastName: 'Last name is required.',
    });
  });

  it('enforces the profiles table length limits', () => {
    expect(validateProfileField('organisation', 'a'.repeat(201))).toBe(
      'Organisation must be 200 characters or fewer.',
    );
  });

  it('reads only the editable fields from form data', () => {
    const formData = new FormData();
    formData.set('firstName', 'Alex');
    formData.set('role', 'admin');
    expect(readProfile(formData)).toEqual({ firstName: 'Alex', lastName: '', organisation: '' });
  });
});

describe('sample data', () => {
  it('is marked as sample data', () => {
    expect(sampleClientPortalData.source).toBe('sample');
  });
});
