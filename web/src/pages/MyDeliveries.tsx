import { useId } from 'react';
import { Mail } from 'lucide-react';
import { api } from '../api';
import { t } from '../i18n';
import { Link } from '../router';
import { useMyDeliveries } from '../queries';
import { ErrorText, Icon, useAction } from '../ui';
import { scheduleText } from './dashboard/SchedulePanel';
import { pausedWhy } from './dashboard/SendToMe';

/**
 * The dashboards the person has sent to themselves ("Send it to me"), in the
 * team they work in, each stopped with one click; one the platform paused says
 * why, and is resumed here. Nothing shows when they have none, or no team.
 */
export function MyDeliveries() {
  const uid = useId();
  const read = useMyDeliveries();
  const list = read.data;
  const action = useAction();
  const { busy } = action;
  const error = action.error || read.error;

  if (!error && (!list || list.length === 0)) return null;
  const change = (work: () => Promise<unknown>) =>
    void action.run(async () => {
      await work();
      await read.reload();
    });
  return (
    <section className="panel stack" aria-labelledby={`${uid}-my-deliveries`}>
      <h2 className="row" id={`${uid}-my-deliveries`}>
        <Icon icon={Mail} />
        {t('myDeliveries.title')}
      </h2>
      <p className="muted">{t('myDeliveries.intro')}</p>
      <ErrorText>{error}</ErrorText>
      <ul className="send-to-me-list">
        {(list ?? []).map((d) => (
          <li key={d.id}>
            <span className="grow">
              <Link href={`/d/${encodeURIComponent(d.dashboard)}`}>{d.title}</Link>
              <span className="muted small"> · {scheduleText(d)}</span>
              {d.paused && <span className="tag">{t('schedule.paused')}</span>}
              {d.paused && d.last_error && <span className="muted small"> · {pausedWhy(d.last_error)}</span>}
            </span>
            {d.paused && (
              <button
                type="button"
                className="btn btn-small"
                disabled={busy}
                onClick={() => change(() => api.updateSchedule(d.id, { paused: false }))}
                aria-label={t('app.actionOn', { action: t('schedule.resume'), item: d.title })}
              >
                {t('schedule.resume')}
              </button>
            )}
            <button type="button" className="btn btn-small btn-ghost" disabled={busy} onClick={() => change(() => api.deleteSchedule(d.id))} aria-label={t('myDeliveries.stopOf', { title: d.title })}>
              {t('sendToMe.stop')}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
