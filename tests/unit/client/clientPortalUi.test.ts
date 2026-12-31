import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileResult } from '@/features/client/updateProfile';
import { sampleClientPortalData } from '@/features/client/sampleData';
import type { ClientPortalData } from '@/features/client/types';

let currentPathname = '/client';
let mockedActionState: [ProfileResult, () => void, boolean] = [{ status: 'idle' }, () => {}, false];

vi.mock('next/navigation', () => ({
  usePathname: () => currentPathname,
  useRouter: () => ({ refresh: () => {} }),
}));

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useActionState: () => mockedActionState,
  };
});

vi.mock('@/features/client/updateProfile', () => ({
  updateProfile: vi.fn(),
}));

const { default: ClientPortalNav, clientPortalNavigation } = await import('@/components/client/ClientPortalNav');
const { default: ClientPortalShell, ClientPortalLoading } = await import('@/components/client/ClientPortalShell');
const { default: ClientDashboard } = await import('@/components/client/ClientDashboard');
const { default: EnquiriesList } = await import('@/components/client/EnquiriesList');
const { default: ConsultationsList } = await import('@/components/client/ConsultationsList');
const { default: SavedResourcesList } = await import('@/components/client/SavedResourcesList');
const { default: ProfileForm } = await import('@/components/client/ProfileForm');

const emptyPortalData: ClientPortalData = {
  source: 'live',
  profile: { status: 'ok', data: null },
  enquiries: { status: 'ok', data: [] },
  consultations: { status: 'ok', data: [] },
  savedResources: { status: 'ok', data: [] },
};

const unavailablePortalData: ClientPortalData = {
  source: 'live',
  profile: { status: 'unavailable' },
  enquiries: { status: 'unavailable' },
  consultations: { status: 'unavailable' },
  savedResources: { status: 'unavailable' },
};

beforeEach(() => {
  currentPathname = '/client';
  mockedActionState = [{ status: 'idle' }, () => {}, false];
});

describe('client portal navigation and responsive shell', () => {
  it('renders all portal nav links and marks the active route with aria-current="page"', () => {
    currentPathname = '/client/enquiries';
    const html = renderToStaticMarkup(React.createElement(ClientPortalNav));

    for (const item of clientPortalNavigation) {
      expect(html).toContain(`href="${item.href}"`);
      expect(html).toContain(item.label.replace('&', '&amp;'));
    }
    expect(html).toMatch(/<a[^>]*aria-current="page"[^>]*href="\/client\/enquiries"/);
    // Mobile two-column grid + desktop vertical sidebar nav classes.
    expect(html).toContain('grid-cols-2');
    expect(html).toContain('min-[900px]:flex-col');
  });

  it('renders desktop sidebar label, responsive layout grid, and loading skeleton', () => {
    const shellHtml = renderToStaticMarkup(
      ClientPortalShell({
        title: 'Dashboard',
        description: 'An overview of your account.',
        children: React.createElement(ClientPortalLoading, { label: 'Loading your account…' }),
      }),
    );

    expect(shellHtml).toContain('MY ACCOUNT');
    expect(shellHtml).toContain('max-[899px]:hidden');
    expect(shellHtml).toContain('min-[900px]:grid-cols-[260px_minmax(0,1fr)]');
    expect(shellHtml).toContain('aria-busy="true"');
    expect(shellHtml).toContain('Loading your account…');
  });
});

describe('client dashboard and list states', () => {
  it('renders summary counts and upcoming/latest highlights from portal data', () => {
    const html = renderToStaticMarkup(React.createElement(ClientDashboard, { data: sampleClientPortalData }));

    expect(html).toContain('Open enquiries');
    expect(html).toContain('Upcoming consultations');
    expect(html).toContain('Saved resources');
    expect(html).toContain('RTO Compliance Consulting');
    expect(html).toContain('Resource enquiry');
  });

  it('renders dashboard empty states when no records exist', () => {
    const html = renderToStaticMarkup(React.createElement(ClientDashboard, { data: emptyPortalData }));

    expect(html).toContain('You have no upcoming consultations.');
    expect(html).toContain('You haven’t sent any enquiries yet.');
  });

  it('labels sample data and never presents a failed read as empty', () => {
    const sampleHtml = renderToStaticMarkup(React.createElement(ClientDashboard, { data: sampleClientPortalData }));
    expect(sampleHtml).toContain('Demo data.');
    expect(sampleHtml).toContain('not a real account');

    const unavailableHtml = renderToStaticMarkup(React.createElement(ClientDashboard, { data: unavailablePortalData }));
    expect(unavailableHtml).toContain('Some account data is temporarily unavailable.');
    expect(unavailableHtml).toContain('Enquiries are temporarily unavailable.');
    expect(unavailableHtml).toContain('Consultation requests are temporarily unavailable.');
    expect(unavailableHtml).not.toContain('You have no upcoming consultations.');
    expect(unavailableHtml).not.toContain('You haven’t sent any enquiries yet.');
  });

  it('renders enquiries, consultations (upcoming/past), and saved resources or their empty states', () => {
    const enquiriesHtml = renderToStaticMarkup(React.createElement(EnquiriesList, { enquiries: sampleClientPortalData.enquiries.data }));
    expect(enquiriesHtml).toContain('TAS development enquiry');
    expect(renderToStaticMarkup(React.createElement(EnquiriesList, { enquiries: [] }))).toContain('No enquiries yet');

    const consultationsHtml = renderToStaticMarkup(
      React.createElement(ConsultationsList, { consultations: sampleClientPortalData.consultations.data }),
    );
    expect(consultationsHtml).toContain('Upcoming');
    expect(consultationsHtml).toContain('Past');
    expect(renderToStaticMarkup(React.createElement(ConsultationsList, { consultations: [] }))).toContain('No consultations yet');

    const savedHtml = renderToStaticMarkup(
      React.createElement(SavedResourcesList, { resources: sampleClientPortalData.savedResources.data }),
    );
    expect(savedHtml).toContain('href="/resources/tas-templates"');
    expect(savedHtml).toContain('TAS &amp; Assessment');
    expect(renderToStaticMarkup(React.createElement(SavedResourcesList, { resources: [] }))).toContain('No saved resources yet');

    const hiddenHtml = renderToStaticMarkup(
      React.createElement(SavedResourcesList, {
        resources: [{ id: 'saved-hidden', resourceSlug: null, title: null, category: null, savedAt: '2026-12-01T00:00:00Z' }],
      }),
    );
    expect(hiddenHtml).toContain('This resource is no longer available');
    expect(hiddenHtml).not.toContain('/resources/');
  });
});

describe('profile form validation and server responses', () => {
  it('renders editable profile fields, read-only email, and password reset link', () => {
    const html = renderToStaticMarkup(React.createElement(ProfileForm, { profile: sampleClientPortalData.profile.data }));

    expect(html).toContain('name="firstName"');
    expect(html).toContain('name="lastName"');
    expect(html).toContain('name="organisation"');
    expect(html).toContain('id="profile-email"');
    expect(html).toContain('readOnly=""');
    expect(html).toContain('href="/forgot-password"');
  });

  it('renders saved, unavailable, and error banners accurately', () => {
    mockedActionState = [{ status: 'saved', values: { firstName: 'Alex', lastName: 'Taylor', organisation: '' } }, () => {}, false];
    const savedHtml = renderToStaticMarkup(React.createElement(ProfileForm, { profile: sampleClientPortalData.profile.data }));
    expect(savedHtml).toContain('Saved.');
    expect(savedHtml).toContain('Your details have been updated.');

    mockedActionState = [{ status: 'unavailable', values: { firstName: 'Alex', lastName: 'Taylor', organisation: '' } }, () => {}, false];
    const unavailableHtml = renderToStaticMarkup(React.createElement(ProfileForm, { profile: null }));
    expect(unavailableHtml).toContain('Your changes have not been saved.');
    expect(unavailableHtml).toContain('Updating your profile is not available yet.');

    mockedActionState = [{ status: 'error', values: { firstName: 'Alex', lastName: 'Taylor', organisation: '' } }, () => {}, false];
    const errorHtml = renderToStaticMarkup(React.createElement(ProfileForm, { profile: null }));
    expect(errorHtml).toContain('Your changes have not been saved.');
    expect(errorHtml).toContain('Something went wrong. Please try again.');
  });
});
