import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../web/src/i18n';
import { DeliveryDomainsSetting, NetworksSetting } from '../../web/src/pages/AdminOrganization';
import { Fail, fakeServer } from './fake-server';

/** The organization's approved domains for deliveries outside the teams. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('DeliveryDomainsSetting', () => {
  it('says deliveries go to members only until a domain is approved, and saves them as the server wrote them', async () => {
    const server = fakeServer({ 'PUT /api/admin/orgs/demo/delivery-domains': () => ({ domains: ['client.org', 'partner.com'] }) });
    const reload = vi.fn();
    render(<DeliveryDomainsSetting org="demo" domains={[]} outside={0} reload={reload} />);
    expect(screen.getByText(t('org.outside.none'))).toBeTruthy();
    const user = userEvent.setup({ delay: null });
    const box = screen.getByRole('textbox', { name: t('org.outside.domains') });
    await user.type(box, '@Partner.com client.org');
    await user.click(screen.getByRole('button', { name: t('org.outside.save') }));
    await screen.findByText(t('org.outside.saved'));
    expect(server.to('PUT /api/admin/orgs/demo/delivery-domains')[0]!.body).toEqual({ domains: '@Partner.com client.org' });
    expect((box as HTMLInputElement).value).toBe('client.org, partner.com');
    expect(reload).toHaveBeenCalled();
  });

  it('counts the addresses that get deliveries, and shows a refused domain', async () => {
    fakeServer({ 'PUT /api/admin/orgs/demo/delivery-domains': () => new Fail(400, 'These are not email domains: nope. Write them as example.com.', 'org.bad_domain', { p1: 'nope' }) });
    render(<DeliveryDomainsSetting org="demo" domains={['partner.com']} outside={3} reload={() => undefined} />);
    expect(screen.getByText(t('org.outside.count.other', { n: 3 }))).toBeTruthy();
    const user = userEvent.setup({ delay: null });
    await user.type(screen.getByRole('textbox', { name: t('org.outside.domains') }), ', nope');
    await user.click(screen.getByRole('button', { name: t('org.outside.save') }));
    expect((await screen.findByRole('alert')).textContent).toContain('nope');
  });
});

describe('NetworksSetting', () => {
  it('says people sign in from anywhere until a range is listed, adds the address the server sees, and saves the list as the server wrote it', async () => {
    const server = fakeServer({ 'PUT /api/admin/orgs/demo/networks': () => ({ networks: ['203.0.113.0/24', '198.51.100.7'] }) });
    const reload = vi.fn();
    render(<NetworksSetting org="demo" networks={[]} address="198.51.100.7" reload={reload} />);
    expect(screen.getByText(t('org.networks.none'))).toBeTruthy();
    expect(screen.getByText(t('org.networks.yours', { address: '198.51.100.7' }))).toBeTruthy();
    const user = userEvent.setup({ delay: null });
    const box = screen.getByRole('textbox', { name: t('org.networks.label') });
    await user.type(box, '203.0.113.9/24');
    await user.click(screen.getByRole('button', { name: t('org.networks.addYours') }));
    expect((box as HTMLTextAreaElement).value).toBe('203.0.113.9/24\n198.51.100.7');
    // Once it is listed, there is nothing more to add.
    expect(screen.queryByRole('button', { name: t('org.networks.addYours') })).toBeNull();
    await user.click(screen.getByRole('button', { name: t('org.networks.save') }));
    await screen.findByText(t('org.networks.saved'));
    expect(server.to('PUT /api/admin/orgs/demo/networks')[0]!.body).toEqual({ networks: '203.0.113.9/24\n198.51.100.7' });
    expect((box as HTMLTextAreaElement).value).toBe('203.0.113.0/24\n198.51.100.7');
    expect(reload).toHaveBeenCalled();
  });

  it('counts the ranges, and shows a list that would leave the admin out', async () => {
    fakeServer({
      'PUT /api/admin/orgs/demo/networks': () =>
        new Fail(400, 'Your address (198.51.100.7) is not in the list: add it, or you would be locked out yourself.', 'org.networks_without_you', { p1: '198.51.100.7' }),
    });
    render(<NetworksSetting org="demo" networks={['203.0.113.0/24', '2001:db8::/32']} address={null} reload={() => undefined} />);
    expect(screen.getByText(t('org.networks.count.other', { n: 2 }))).toBeTruthy();
    expect(screen.queryByRole('button', { name: t('org.networks.addYours') })).toBeNull();
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: t('org.networks.save') }));
    expect((await screen.findByRole('alert')).textContent).toContain('198.51.100.7');
  });
});
