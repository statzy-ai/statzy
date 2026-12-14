import { useState } from 'react';
import { api, bundles, errorText } from '../../api';
import { t } from '../../i18n';
import { useNavigate } from '../../router';
import { forgetDashboard } from '../../shell';
import { useTab } from '../../tabs';
import { confirmAction } from '../../ui';

/**
 * The housekeeping of a dashboard, from its menu and its archived notice: duplicate, move to an area, archive,
 * restore, delete for good, download its files. One runs at a time; its error shows under the title.
 */
export function useDashboardActions(o: {
  name: string;
  team: string;
  /** The dashboard's title, as the confirmations name it. */
  title: string;
  reloadDoc: () => void;
  reloadDraft: () => void;
  setNotice: (text: string) => void;
  /** Archived: editing and the side panel close. */
  onArchived: () => void;
}) {
  const { name } = o;
  const navigate = useNavigate();
  const workspaceTab = useTab();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  /** Runs an action, and keeps its error to show under the title. */
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const duplicate = () =>
    void run(async () => {
      const copy = await api.duplicate(name, t('edit.copyLabel'));
      navigate(`/d/${encodeURIComponent(copy.name)}?version=draft`);
    });

  const move = (area: string | null) =>
    void run(async () => {
      await api.moveDashboard(name, area);
      o.reloadDoc();
    });

  const archive = async () => {
    if (!(await confirmAction(t('dash.archive.confirm', { title: o.title }), { confirm: t('dash.archive') }))) return;
    void run(async () => {
      await api.archive(name);
      o.onArchived();
      o.reloadDraft();
    });
  };

  const restore = () =>
    void run(async () => {
      await api.restore(name);
      o.setNotice(t('dash.restored'));
      o.reloadDraft();
    });

  const deleteForGood = async () => {
    if (!(await confirmAction(t('dash.delete.confirm', { title: o.title }), { danger: true, confirm: t('dash.delete') }))) return;
    void run(async () => {
      await api.deleteDashboard(name);
      forgetDashboard(o.team, name);
      navigate('/?state=archived');
      // The dashboard is gone: its tab goes with it.
      workspaceTab?.close();
    });
  };

  /** The files of the version on screen: the published one, or else the latest draft. */
  const downloadFiles = (published: boolean) => void run(() => bundles.download(name, published ? 'published' : 'draft'));

  return { busy, error, duplicate, move, archive, restore, deleteForGood, downloadFiles };
}
