import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { t } from '../../../web/src/i18n';
import { LanguagesPanel, TranslatedNote } from '../../../web/src/pages/dashboard/LanguagesPanel';
import { ConfirmHost } from '../../../web/src/ui';
import { fakeServer } from '../fake-server';

/** The page in other languages: how much of it each language has, translating, correcting by hand, previewing. */

afterEach(() => {
  vi.unstubAllGlobals();
});

const texts = (translations: Record<string, Record<string, string>> = {}) => ({
  version: 4,
  language: 'en',
  language_set: false,
  texts: [
    { text: 'Sales', where: 'title' },
    { text: 'Period', where: 'filter' },
    { text: 'Orders', where: 'Summary · pt-table headers', list: true },
  ],
  translations,
  languages: (['es', 'pt', 'fr'] as const).map((l) => ({ language: l, total: 3, translated: Object.keys(translations[l] ?? {}).length })),
});

const panel = (o: { onPreview?: (l: string | null) => void; onSaved?: () => void; canTranslate?: boolean } = {}) => (
  <LanguagesPanel name="sales" draftVersion={4} busy={false} canTranslate={o.canTranslate ?? true} preview={null} onPreview={o.onPreview ?? (() => undefined)} onSaved={o.onSaved ?? (() => undefined)} />
);

describe('the languages panel', () => {
  it('says how much of each language is translated, and translates the rest with the assistant', async () => {
    const server = fakeServer({
      'GET /api/dashboards/sales/texts': () => texts({ fr: { Sales: 'Ventes' } }),
      'POST /api/dashboards/sales/texts/translate': () => ({ version: 5, status: 'updated', translated: 1, skipped: 1 }),
    });
    const onSaved = vi.fn();
    render(panel({ onSaved }));
    expect(await screen.findByText(t('texts.progress', { n: 1, total: 3 }))).toBeTruthy();
    expect(screen.getAllByText(t('texts.notYet'))).toHaveLength(2);
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: t('texts.translateMissing', { n: 2 }) }));
    await waitFor(() => expect(server.to('POST /api/dashboards/sales/texts/translate')).toHaveLength(1));
    expect(server.to('POST /api/dashboards/sales/texts/translate')[0]!.body).toEqual({ language: 'fr', base_version: 4 });
    expect(await screen.findByText(`${t('texts.translated.one', { n: 1 })} ${t('texts.skipped', { n: 1 })}`)).toBeTruthy();
    expect(onSaved).toHaveBeenCalled();
  });

  it('corrects translations by hand, sending only what changed', async () => {
    const server = fakeServer({
      'GET /api/dashboards/sales/texts': () => texts({ fr: { Sales: 'Ventes', Period: 'Période' } }),
      'PUT /api/dashboards/sales/texts': () => ({ version: 5, status: 'updated', ignored: 0 }),
    });
    render(panel({ canTranslate: false }));
    await screen.findByText(t('texts.progress', { n: 2, total: 3 }));
    // Without the assistant, there is nothing to translate with: only by hand.
    expect(screen.queryByRole('button', { name: t('texts.translateMissing', { n: 1 }) })).toBeNull();
    const user = userEvent.setup({ delay: null });
    const fr = screen.getByText('Français', { selector: 'strong' }).closest('li')!;
    await user.click(within(fr).getByRole('button', { name: t('texts.edit') }));
    expect(screen.getByRole('heading', { name: t('texts.editTitle', { language: 'Français' }) })).toBeTruthy();
    const period = screen.getByRole('textbox', { name: /Period/ });
    await user.clear(period);
    await user.type(screen.getByRole('textbox', { name: /Orders/ }), 'Commandes');
    await user.click(screen.getByRole('button', { name: t('texts.save') }));
    await waitFor(() => expect(server.to('PUT /api/dashboards/sales/texts')).toHaveLength(1));
    expect(server.to('PUT /api/dashboards/sales/texts')[0]!.body).toEqual({ texts: { fr: { Period: '', Orders: 'Commandes' } }, base_version: 4 });
    // Back on the list once saved.
    expect(await screen.findByText(t('texts.saved'))).toBeTruthy();
  });

  it('previews a language, changes the language it is written in, and removes one once confirmed', async () => {
    const server = fakeServer({
      'GET /api/dashboards/sales/texts': () => texts({ es: { Sales: 'Ventas' } }),
      'PUT /api/dashboards/sales/texts': () => ({ version: 5, status: 'updated', ignored: 0 }),
    });
    const onPreview = vi.fn();
    render(panel({ onPreview }));
    render(<ConfirmHost />);
    await screen.findByText(t('texts.progress', { n: 1, total: 3 }));
    const user = userEvent.setup({ delay: null });
    const es = screen.getByText('Español', { selector: 'strong' }).closest('li')!;
    await user.click(within(es).getByRole('button', { name: t('texts.preview') }));
    expect(onPreview).toHaveBeenCalledWith('es');

    await user.selectOptions(screen.getByRole('combobox', { name: t('texts.written') }), 'fr');
    await waitFor(() => expect(server.to('PUT /api/dashboards/sales/texts')).toHaveLength(1));
    expect(server.to('PUT /api/dashboards/sales/texts')[0]!.body).toEqual({ language: 'fr', base_version: 4 });

    await user.click(within(es).getByRole('button', { name: t('texts.remove') }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog.textContent).toContain(t('texts.removeConfirm', { language: 'Español' }));
    await user.click(within(dialog).getByRole('button', { name: t('texts.remove') }));
    await waitFor(() => expect(server.to('PUT /api/dashboards/sales/texts')).toHaveLength(2));
    expect(server.to('PUT /api/dashboards/sales/texts')[1]!.body).toEqual({ texts: { es: null }, base_version: 4 });
  });
});

describe('the note over a translated page', () => {
  it('says it was translated and offers it as written; previewing, offers to stop', async () => {
    const onAsWritten = vi.fn();
    const onStop = vi.fn();
    const view = render(<TranslatedNote language={{ written: 'es', translated: 'en', available: ['en'] }} preview={null} asWritten={false} onAsWritten={onAsWritten} onStopPreview={onStop} />);
    expect(screen.getByText(t('texts.translatedFrom', { language: 'Español' }))).toBeTruthy();
    const user = userEvent.setup({ delay: null });
    await user.click(screen.getByRole('button', { name: t('texts.seeWritten') }));
    expect(onAsWritten).toHaveBeenCalledWith(true);

    view.rerender(<TranslatedNote language={{ written: 'es', translated: null, available: ['en'] }} preview={null} asWritten onAsWritten={onAsWritten} onStopPreview={onStop} />);
    await user.click(screen.getByRole('button', { name: t('texts.seeIn', { language: 'English' }) }));
    expect(onAsWritten).toHaveBeenLastCalledWith(false);

    view.rerender(<TranslatedNote language={{ written: 'en', translated: 'fr', available: ['fr'] }} preview="fr" asWritten={false} onAsWritten={onAsWritten} onStopPreview={onStop} />);
    await user.click(screen.getByRole('button', { name: t('texts.stopPreview') }));
    expect(onStop).toHaveBeenCalled();

    // Shown as written, with no translation into the reader's language: nothing to say.
    view.rerender(<TranslatedNote language={{ written: 'es', translated: null, available: [] }} preview={null} asWritten={false} onAsWritten={onAsWritten} onStopPreview={onStop} />);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
