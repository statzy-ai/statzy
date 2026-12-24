import { CHANNEL_EVENT_JOB, onChannelEventQueued, type ChannelEventInput } from './channel-queue.js';
import { postToChannel, type ChannelNotice } from './channels.js';
import { requeueStale, runNextJob, type JobHandler } from './jobs.js';
import { log } from './log.js';
import { dateLocale, mailLanguage, type MailLocale } from './mail.js';
import type { McpServices } from './mcp.js';
import { scheduleNoticeText, type ScheduledKind } from './scheduled.js';
import type { ChannelEvent } from './shared/api/admin.js';
import type { Language } from './shared/languages.js';
import { teamRegion } from './workspace.js';

/**
 * What happens in a team, posted to the channels that hear of it on their own (a team's lead picks the events of
 * each channel): a dashboard published, a comment, an alert, a delivery that stopped, a dataset that is late or
 * lost columns, a table that could not be read again, a component waiting for review. Each is a sentence in the
 * team's language and a link; a webhook also gets what it is about as data, for automation tools to act on.
 * Those about a dashboard only while it is published for the whole team: a channel is the team's.
 */

type Vars = Record<string, string>;
type Sentence = (v: Vars) => string;

/** The events told in a sentence of their own: alerts come written, schedules say it as their emails do. */
type Told = Exclude<ChannelEvent, 'schedule.paused' | 'schedule.failing'>;

const TEXT: Record<Language, { open: string } & Record<Told, Sentence>> = {
  en: {
    open: 'Open in Statzy',
    'dashboard.published': (v) => `${v['who']} published “${v['title']}”`,
    'comment.created': (v) => `${v['who']} commented on “${v['title']}”`,
    'alert.firing': (v) => `Alert on “${v['title']}”: ${v['sentence']}`,
    'alert.resolved': (v) => `Alert on “${v['title']}” is over: ${v['sentence']}`,
    'dataset.late': (v) => (v['newest'] ? `The data of ${v['dataset']} is late: it goes up to ${v['newest']}` : `The data of ${v['dataset']} is late`),
    'dataset.schema_changed': (v) =>
      v['failed'] ? `The dataset ${v['dataset']} no longer runs` : v['missing'] ? `The dataset ${v['dataset']} lost the column(s) ${v['missing']}` : `The columns of the dataset ${v['dataset']} changed type`,
    'dataset.checks_failed': (v) => (v['failed'] === '1' ? `1 check of the dataset ${v['dataset']} does not hold` : `${v['failed']} checks of the dataset ${v['dataset']} do not hold`),
    'file.refresh_failed': (v) => `The table ${v['table']} could not be read again from ${v['host']}`,
    'component.review': (v) => `The component “${v['component']}” waits for a lead’s review`,
  },
  es: {
    open: 'Abrir en Statzy',
    'dashboard.published': (v) => `${v['who']} publicó «${v['title']}»`,
    'comment.created': (v) => `${v['who']} comentó en «${v['title']}»`,
    'alert.firing': (v) => `Alerta en «${v['title']}»: ${v['sentence']}`,
    'alert.resolved': (v) => `Terminó la alerta en «${v['title']}»: ${v['sentence']}`,
    'dataset.late': (v) => (v['newest'] ? `Los datos de ${v['dataset']} van atrasados: llegan hasta ${v['newest']}` : `Los datos de ${v['dataset']} van atrasados`),
    'dataset.schema_changed': (v) =>
      v['failed']
        ? `El dataset ${v['dataset']} ya no se ejecuta`
        : v['missing']
          ? `El dataset ${v['dataset']} perdió la(s) columna(s) ${v['missing']}`
          : `Las columnas del dataset ${v['dataset']} cambiaron de tipo`,
    'dataset.checks_failed': (v) =>
      v['failed'] === '1' ? `1 comprobación del dataset ${v['dataset']} no se cumple` : `${v['failed']} comprobaciones del dataset ${v['dataset']} no se cumplen`,
    'file.refresh_failed': (v) => `La tabla ${v['table']} no se pudo volver a leer desde ${v['host']}`,
    'component.review': (v) => `El componente «${v['component']}» espera la revisión de un responsable`,
  },
  pt: {
    open: 'Abrir no Statzy',
    'dashboard.published': (v) => `${v['who']} publicou “${v['title']}”`,
    'comment.created': (v) => `${v['who']} comentou em “${v['title']}”`,
    'alert.firing': (v) => `Alerta em “${v['title']}”: ${v['sentence']}`,
    'alert.resolved': (v) => `O alerta em “${v['title']}” terminou: ${v['sentence']}`,
    'dataset.late': (v) => (v['newest'] ? `Os dados de ${v['dataset']} estão atrasados: vão até ${v['newest']}` : `Os dados de ${v['dataset']} estão atrasados`),
    'dataset.schema_changed': (v) =>
      v['failed'] ? `O dataset ${v['dataset']} já não é executado` : v['missing'] ? `O dataset ${v['dataset']} perdeu a(s) coluna(s) ${v['missing']}` : `As colunas do dataset ${v['dataset']} mudaram de tipo`,
    'dataset.checks_failed': (v) =>
      v['failed'] === '1' ? `1 verificação do dataset ${v['dataset']} não é cumprida` : `${v['failed']} verificações do dataset ${v['dataset']} não são cumpridas`,
    'file.refresh_failed': (v) => `A tabela ${v['table']} não pôde ser lida de novo de ${v['host']}`,
    'component.review': (v) => `O componente “${v['component']}” aguarda a revisão de um líder`,
  },
  fr: {
    open: 'Ouvrir dans Statzy',
    'dashboard.published': (v) => `${v['who']} a publié « ${v['title']} »`,
    'comment.created': (v) => `${v['who']} a commenté « ${v['title']} »`,
    'alert.firing': (v) => `Alerte sur « ${v['title']} » : ${v['sentence']}`,
    'alert.resolved': (v) => `L’alerte sur « ${v['title']} » est terminée : ${v['sentence']}`,
    'dataset.late': (v) => (v['newest'] ? `Les données de ${v['dataset']} sont en retard : elles vont jusqu’au ${v['newest']}` : `Les données de ${v['dataset']} sont en retard`),
    'dataset.schema_changed': (v) =>
      v['failed']
        ? `Le jeu de données ${v['dataset']} ne s’exécute plus`
        : v['missing']
          ? `Le jeu de données ${v['dataset']} a perdu la ou les colonnes ${v['missing']}`
          : `Les colonnes du jeu de données ${v['dataset']} ont changé de type`,
    'dataset.checks_failed': (v) =>
      v['failed'] === '1' ? `1 contrôle du jeu de données ${v['dataset']} n’est pas respecté` : `${v['failed']} contrôles du jeu de données ${v['dataset']} ne sont pas respectés`,
    'file.refresh_failed': (v) => `La table ${v['table']} n’a pas pu être relue depuis ${v['host']}`,
    'component.review': (v) => `Le composant « ${v['component']} » attend la revue d’un responsable`,
  },
};

/** A moment as people read it, in the team's time zone; anything else as it came. */
function moment(value: string, l: MailLocale): string {
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || Number.isNaN(Date.parse(value))) return value;
  return new Intl.DateTimeFormat(dateLocale(l), { dateStyle: 'medium', timeStyle: 'short', timeZone: l.timeZone }).format(new Date(value));
}

/** What a channel gets for an event: its sentence in the team's language, a link, and what it is about as data. */
export function eventNotice(e: Omit<ChannelEventInput, 'teamId'>, team: { ref: string; name: string; publicUrl: string }, l: MailLocale): ChannelNotice {
  const lang = mailLanguage(l);
  const T = TEXT[lang];
  let title: string;
  let lines: string[] = [];
  if (e.event === 'schedule.paused' || e.event === 'schedule.failing') {
    const what: ScheduledKind = e.subject['what'] === 'investigation' ? 'investigation' : 'delivery';
    const said = scheduleNoticeText(lang, what, e.event === 'schedule.paused' ? 'paused' : 'failing', e.subject['title'] ?? '', e.subject['error'] ?? null);
    title = said.title;
    lines = [said.line];
  } else {
    title = T[e.event]({ ...e.subject, ...(e.subject['newest'] ? { newest: moment(e.subject['newest'], l) } : {}) });
  }
  return {
    event: e.event,
    title,
    lines,
    figures: [],
    url: `${team.publicUrl.replace(/\/+$/, '')}${e.href}`,
    open: T.open,
    footer: `Statzy · ${team.name}`,
    team: team.ref,
    team_name: team.name,
    ...(e.dashboard ? { dashboard: e.dashboard } : {}),
    data: e.subject,
  };
}

/** One event, as a job: to each of the team's channels that hears of it, if what it is about is still the team's. */
export function channelEventJob(): JobHandler<McpServices> {
  return {
    kind: CHANNEL_EVENT_JOB,
    concurrency: 2,
    timeoutMs: 2 * 60_000,
    // Never twice: a channel that got it would show it again. Each post already tries three times.
    maxAttempts: 1,
    backoffMs: () => 0,
    async run(services, job) {
      const e = job.payload as unknown as Omit<ChannelEventInput, 'teamId'>;
      const teamId = job.teamId;
      if (!teamId) return { skipped: true };
      const db = services.db;
      const [team] = await db.query<{ name: string; ref: string }>(
        "SELECT t.name, o.slug || '/' || t.slug AS ref FROM teams t JOIN organizations o ON o.id = t.organization_id WHERE t.id = $1",
        [teamId],
      );
      if (!team) return { skipped: true };
      // A dashboard no longer published for the whole team (made private, archived) is no longer the channel's news.
      if (e.dashboard) {
        const open = await db.query(
          "SELECT 1 FROM dashboards WHERE team_id = $1 AND slug = $2 AND visibility = 'team' AND published_version IS NOT NULL AND archived_at IS NULL",
          [teamId, e.dashboard],
        );
        if (!open.length) return { skipped: true };
      }
      const channels = await db.query<{ id: string }>('SELECT id FROM team_channels WHERE team_id = $1 AND $2 = ANY(events) AND NOT (id::text = ANY($3::text[]))', [
        teamId,
        e.event,
        e.skip ?? [],
      ]);
      if (!channels.length) return { skipped: true };
      const notice: ChannelNotice = e.notice
        ? { ...e.notice, event: e.event, data: e.subject }
        : eventNotice(e, { ref: team.ref, name: team.name, publicUrl: services.publicUrl }, await teamRegion(services, teamId));
      // All at once: each may take half a minute to give up.
      const posted = (await Promise.all(channels.map((c) => postToChannel(services, c.id, notice)))).filter(Boolean).length;
      return { channels: channels.length, posted };
    },
  };
}

/** Posts the events waiting, every few seconds and as soon as one is queued in this process. */
export function startChannelEvents(services: McpServices, everyMs = 15_000): NodeJS.Timeout {
  const handler = channelEventJob();
  let running = false;
  let again = false;
  const once = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      // An event whose process stopped is given up: never posted twice.
      await requeueStale(services.db, [handler]);
      do {
        again = false;
        await Promise.all(
          Array.from({ length: handler.concurrency }, async () => {
            while (await runNextJob(services.db, services, handler));
          }),
        );
      } while (again);
    } catch (err) {
      log.error('channels', 'Posting events to channels failed', err);
    } finally {
      running = false;
    }
  };
  onChannelEventQueued(() => void once());
  const timer = setInterval(() => void once(), everyMs);
  timer.unref();
  return timer;
}
