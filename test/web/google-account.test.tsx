import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../web/src/i18n';
import { GoogleAccount } from '../../web/src/pages/GoogleAccount';
import { formatDay } from '../../web/src/ui';
import { Fail, fakeServer } from './fake-server';

/** The team's Google service account, in the card of its files' connection, for sheets shared with no one but it. */

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const EMAIL = 'importer@example-project.iam.gserviceaccount.com';
const KEY = JSON.stringify({ type: 'service_account', client_email: EMAIL, private_key: '-----BEGIN PRIVATE KEY-----\n…' });

describe('a team’s Google service account', () => {
  it('is added from its JSON key, says who can then read the sheets, and shows its email only', async () => {
    let account: unknown = null;
    const server = fakeServer({
      'GET /api/admin/teams/demo/spain/google': () => ({ account }),
      'PUT /api/admin/teams/demo/spain/google': (req) => {
        if ((req.body as { key: string }).key === 'nope') return new Fail(400, "Paste the whole JSON file Google gave for the service account's key.", 'google.key_json');
        account = { email: EMAIL, set_by: 'Ana', set_at: '2026-12-11T10:00:00Z' };
        return { account };
      },
    });
    render(<GoogleAccount team="demo/spain" />);
    const user = userEvent.setup();
    expect(await screen.findByText(t('google.none'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: t('google.add') }));
    expect(screen.getByText(t('google.reach'))).toBeTruthy();
    const key = screen.getByRole('textbox', { name: t('google.key') });
    expect(key.getAttribute('aria-describedby')).toBeTruthy();
    expect(document.getElementById(key.getAttribute('aria-describedby')!)!.textContent).toBe(t('google.keyHint'));

    await user.type(key, 'nope');
    await user.click(screen.getByRole('button', { name: t('google.save') }));
    expect(await screen.findByText("Paste the whole JSON file Google gave for the service account's key.", { exact: false })).toBeTruthy();

    // The key file, picked instead of pasted.
    await user.upload(screen.getByLabelText(t('google.keyFile')), new File([KEY], 'key.json', { type: 'application/json' }));
    await waitFor(() => expect((key as HTMLTextAreaElement).value).toBe(KEY));
    await user.click(screen.getByRole('button', { name: t('google.save') }));
    expect(await screen.findByText(t('google.account', { email: EMAIL }))).toBeTruthy();
    expect(screen.getByText(`· ${t('google.setBy', { name: 'Ana', day: formatDay('2026-12-11T10:00:00Z') })}`, { exact: false })).toBeTruthy();
    expect(server.to('PUT /api/admin/teams/demo/spain/google').at(-1)!.body).toEqual({ key: KEY });
    expect(screen.queryByRole('textbox', { name: t('google.key') })).toBeNull();
  });

  it('says when the key file picked cannot be read any more', async () => {
    fakeServer({ 'GET /api/admin/teams/demo/spain/google': () => ({ account: null }) });
    render(<GoogleAccount team="demo/spain" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('google.add') }));
    const gone = new File([KEY], 'key.json', { type: 'application/json' });
    gone.text = () => Promise.reject(new DOMException('A requested file or directory could not be found.', 'NotFoundError'));
    await user.upload(screen.getByLabelText(t('google.keyFile')), gone);
    expect(await screen.findByText(t('common.fileUnreadable'))).toBeTruthy();
  });

  it('is removed after the lead confirms what stops being read', async () => {
    let account: unknown = { email: EMAIL, set_by: null, set_at: '2026-12-11T10:00:00Z' };
    const asked = vi.fn(() => true);
    vi.stubGlobal('confirm', asked);
    const server = fakeServer({
      'GET /api/admin/teams/demo/spain/google': () => ({ account }),
      'DELETE /api/admin/teams/demo/spain/google': () => {
        account = null;
        return { account };
      },
    });
    render(<GoogleAccount team="demo/spain" />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole('button', { name: t('google.remove') }));
    expect(asked).toHaveBeenCalledWith(t('google.confirmRemove', { email: EMAIL }));
    expect(await screen.findByText(t('google.none'))).toBeTruthy();
    expect(server.to('DELETE /api/admin/teams/demo/spain/google')).toHaveLength(1);
  });
});
