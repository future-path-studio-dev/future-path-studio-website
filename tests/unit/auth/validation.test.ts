import { describe, expect, it } from 'vitest';
import {
  messages,
  readLogin,
  readRegister,
  validateEmail,
  validateForgot,
  validateLogin,
  validateRegister,
  validateReset,
} from '@/features/auth/validation';
import { formData } from '../support/fakeSupabase';

const validRegister = {
  firstName: 'Alex',
  lastName: 'Taylor',
  email: 'alex.taylor@example.com',
  password: 'CorrectHorse1',
  confirmPassword: 'CorrectHorse1',
  terms: true,
};

describe('login form validation', () => {
  it('requires an email and a password', () => {
    expect(validateLogin({ email: '', password: '', remember: false })).toEqual({
      email: messages.emailRequired,
      password: messages.passwordRequired,
    });
  });

  it('rejects an email without a top-level domain (Figma 142:139)', () => {
    expect(validateEmail('alex.taylor@email')).toBe(messages.emailInvalid);
    expect(validateEmail('not an email@example.com')).toBe(messages.emailInvalid);
  });

  it('accepts valid credentials and trims surrounding spaces in the email', () => {
    expect(validateLogin({ email: '  client@example.com ', password: 'x', remember: false })).toEqual({});
  });

  it('rejects over-long passwords', () => {
    expect(validateLogin({ email: 'client@example.com', password: 'a'.repeat(129), remember: false })).toEqual({
      password: messages.passwordTooLong,
    });
  });

  it('reads "remember" only when the checkbox is on', () => {
    expect(readLogin(formData({ email: 'a@b.co', password: 'p', remember: 'on' })).remember).toBe(true);
    expect(readLogin(formData({ email: 'a@b.co', password: 'p' })).remember).toBe(false);
  });
});

describe('registration validation', () => {
  it('accepts a complete registration', () => {
    expect(validateRegister(validRegister)).toEqual({});
  });

  it('reports every missing field', () => {
    const errors = validateRegister({ firstName: ' ', lastName: '', email: '', password: '', confirmPassword: '', terms: false });
    expect(errors).toEqual({
      firstName: messages.firstNameRequired,
      lastName: messages.lastNameRequired,
      email: messages.emailRequired,
      password: messages.newPasswordRequired,
      confirmPassword: messages.confirmRequired,
      terms: messages.termsRequired,
    });
  });

  it('enforces the password length and confirmation match', () => {
    expect(validateRegister({ ...validRegister, password: 'short', confirmPassword: 'short' }).password).toBe(messages.passwordTooShort);
    expect(validateRegister({ ...validRegister, confirmPassword: 'Different1' }).confirmPassword).toBe(messages.passwordMismatch);
  });

  it('limits name length', () => {
    expect(validateRegister({ ...validRegister, firstName: 'a'.repeat(81) }).firstName).toBe(messages.nameTooLong);
  });

  it('reads terms only when ticked', () => {
    expect(readRegister(formData({ terms: 'on' })).terms).toBe(true);
    expect(readRegister(formData({})).terms).toBe(false);
  });
});

describe('forgot and reset password validation', () => {
  it('requires a valid email to request a reset', () => {
    expect(validateForgot({ email: '' })).toEqual({ email: messages.emailRequired });
    expect(validateForgot({ email: 'client@example.com' })).toEqual({});
  });

  it('applies the registration password rules to a new password', () => {
    expect(validateReset({ password: '', confirmPassword: '' })).toEqual({
      password: messages.newPasswordRequired,
      confirmPassword: messages.confirmRequired,
    });
    expect(validateReset({ password: 'CorrectHorse1', confirmPassword: 'Other' })).toEqual({ confirmPassword: messages.passwordMismatch });
    expect(validateReset({ password: 'CorrectHorse1', confirmPassword: 'CorrectHorse1' })).toEqual({});
  });
});
