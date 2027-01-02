import { describe, expect, it } from 'vitest';
import {
  addDays,
  bookingDateRange,
  emptyBooking,
  readBooking,
  todayInSydney,
  validateBooking,
  validateBookingField,
  type BookingValues,
} from '../../../features/consultations/validation';

// Thursday 3 December 2026 in Sydney.
const today = '2026-12-03';

const valid: BookingValues = {
  service: 'tas-development',
  firstName: 'Utsab',
  lastName: 'Ghimire',
  email: 'utsab@example.com',
  phone: '0400 000 000',
  preferredDate: '2026-12-07', // Monday
  message: 'We need help with our TAS.',
};

describe('consultation booking validation', () => {
  it('accepts a complete, valid booking', () => {
    expect(validateBooking(valid, today)).toEqual({});
  });

  it('accepts a booking without the optional phone and message', () => {
    expect(validateBooking({ ...valid, phone: '', message: '' }, today)).toEqual({});
  });

  it('requires service, names, email and preferred date', () => {
    const errors = validateBooking(emptyBooking, today);
    expect(Object.keys(errors).sort()).toEqual(
      ['email', 'firstName', 'lastName', 'preferredDate', 'service'].sort(),
    );
  });

  it('rejects whitespace-only required fields', () => {
    expect(validateBookingField('firstName', '   ', today)).toBe('First name is required.');
  });

  it('rejects a service that does not exist', () => {
    expect(validateBookingField('service', 'not-a-service', today)).toBe('Please select a service.');
  });

  it('rejects an invalid email address', () => {
    expect(validateBookingField('email', 'name@domain', today)).toBe('Please enter a valid email address.');
  });

  it('validates phone numbers only when one is given', () => {
    expect(validateBookingField('phone', '', today)).toBeUndefined();
    expect(validateBookingField('phone', '+61 2 9000 0000', today)).toBeUndefined();
    expect(validateBookingField('phone', '12345', today)).toBe('Please enter a valid phone number.');
    expect(validateBookingField('phone', 'call me', today)).toBe('Please enter a valid phone number.');
  });

  it('rejects today and past dates', () => {
    expect(validateBookingField('preferredDate', today, today)).toBe(
      'Please choose a date from tomorrow onwards.',
    );
    expect(validateBookingField('preferredDate', '2026-11-30', today)).toBe(
      'Please choose a date from tomorrow onwards.',
    );
  });

  it('accepts tomorrow when it is a weekday', () => {
    expect(validateBookingField('preferredDate', '2026-12-04', today)).toBeUndefined();
  });

  it('rejects weekends', () => {
    expect(validateBookingField('preferredDate', '2026-12-05', today)).toBe(
      'Consultations are available Monday to Friday. Please choose a weekday.',
    );
  });

  it('rejects dates more than 6 months ahead', () => {
    expect(validateBookingField('preferredDate', '2027-12-01', today)).toBe(
      'Please choose a date within the next 6 months.',
    );
  });

  it('rejects impossible or badly formatted dates', () => {
    expect(validateBookingField('preferredDate', '2027-02-30', today)).toBe('Please enter a valid date.');
    expect(validateBookingField('preferredDate', '07/12/2026', today)).toBe('Please enter a valid date.');
  });

  it('enforces the database length limits', () => {
    expect(validateBookingField('firstName', 'a'.repeat(101), today)).toBe(
      'First name must be 100 characters or fewer.',
    );
    expect(validateBookingField('message', 'a'.repeat(5001), today)).toBe(
      'Message must be 5000 characters or fewer.',
    );
  });
});

describe('booking date helpers', () => {
  it('adds days across month and year boundaries', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('gives the date picker range from tomorrow', () => {
    expect(bookingDateRange(today).min).toBe('2026-12-04');
  });

  it('uses Sydney time for today', () => {
    // 2026-12-03T14:00Z is 1am on 4 December in Sydney (UTC+11).
    expect(todayInSydney(new Date('2026-12-03T14:00:00Z'))).toBe('2026-12-04');
  });
});

describe('readBooking', () => {
  it('reads every field from form data and defaults missing ones to empty', () => {
    const formData = new FormData();
    formData.set('service', 'tas-development');
    formData.set('email', 'utsab@example.com');
    const values = readBooking(formData);
    expect(values.service).toBe('tas-development');
    expect(values.email).toBe('utsab@example.com');
    expect(values.phone).toBe('');
  });
});
