import { serve } from '@hono/node-server';
import { loadConfig, loadDotEnv } from './config.js';
import { createApp } from './app.js';
import { startCredentialReviews } from './connections.js';
import { openRuntime } from './runtime.js';
import { countedMailer, createSmtpMailer } from './mail.js';
import { createPageRenderer } from './render.js';
import { ensureInstallationAdmin } from './bootstrap.js';
import { startHousekeeping } from './housekeeping.js';
import { startBudgetAlerts } from './ai/budget.js';
import { startSchedules } from './schedules/service.js';
import { startInvestigations } from './investigations/service.js';
import { startExtracts } from './extracts.js';
import { startDatasetHealth } from './dataset-health.js';
import { startSchemaChecks } from './dataset-schema.js';
import { startDatasetChecks } from './dataset-checks.js';
import { startMonthlyChecks } from './eval-monthly.js';
import { startPush } from './push.js';
import { startChannelEvents } from './channel-events.js';
import { startFileRefreshes } from './files/sources.js';
import { releaseProcessTurns } from './turns.js';
import { setOutboundPolicy } from './outbound.js';
import { startAuditSinks } from './audit-sink.js';
import { applyPendingPlugins } from './plugin-gallery.js';
import { stopJobs } from './jobs.js';
import { startMailRetries } from './mail-retry.js';
import { log } from './log.js';

loadDotEnv();
const config = loadConfig();
// Applications, identity providers and model APIs: on this machine and private networks too, unless OUTBOUND_PRIVATE_NETWORKS=off.
setOutboundPolicy({ privateNetworks: config.outboundPrivateNetworks });
// Plugins removed or installed over from the gallery since the last start: now, before they load.
applyPendingPlugins(config.installedPluginsDir);
const runtime = await openRuntime(config);
const mailer = config.mail ? countedMailer(createSmtpMailer(config.mail)) : undefined;
// A headless browser draws dashboards on the server: PDFs for scheduled deliveries (so only with
// email), and pictures the assistant looks at. It starts with the first page asked for.
const renderer = config.pdfBrowser ? createPageRenderer(runtime.plugins, config.pdfBrowser) : undefined;
const pdf = mailer ? renderer : undefined;
const startup = await ensureInstallationAdmin(runtime.db, {
  admin: config.admin,
  publicUrl: config.publicUrl,
  mailer,
  mail: { locale: config.locale, timeZone: config.timeZone },
});
const services = {
  db: runtime.db,
  pool: runtime.pool,
  files: runtime.files,
  results: runtime.results,
  plugins: runtime.plugins,
  serverPlugins: runtime.serverPlugins,
  pluginSetup: { shippedDir: config.pluginsDir, installedDir: config.installedPluginsDir, gallery: config.pluginGallery, galleryKey: config.pluginGalleryKey, serverPlugins: config.serverPlugins },
  timeZone: config.timeZone,
  publicUrl: config.publicUrl,
  currency: config.currency,
  locale: config.locale,
  ...(renderer ? { renderer } : {}),
};
const { app, close } = createApp(
  services,
  {
    host: config.host,
    localeChosen: config.localeChosen,
    trustProxy: config.trustProxy,
    ...(config.metricsToken ? { metricsToken: config.metricsToken } : {}),
    ...(config.allowedHosts ? { allowedHosts: config.allowedHosts } : {}),
    ...(mailer ? { mailer } : {}),
    ...(pdf ? { pdf } : {}),
  },
);

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  console.log(`Statzy on http://${config.host}:${info.port}  (MCP: /mcp)`);
  if (config.publicUrl !== `http://${config.host}:${info.port}`) console.log(`Public address: ${config.publicUrl}`);
  if (config.allowedHosts) console.log(`Answers to host names: ${config.allowedHosts.join(', ')}`);
  console.log(
    config.trustProxy
      ? `Visitor addresses: from X-Forwarded-For, behind ${config.trustProxy} reverse ${config.trustProxy === 1 ? 'proxy' : 'proxies'} (TRUST_PROXY)`
      : 'Visitor addresses: from the connection (no reverse proxy; set TRUST_PROXY behind one)',
  );
  console.log(`Plugins: ${runtime.plugins.list().map((p) => p.name).join(', ') || 'none'}`);
  const extra = [...runtime.serverPlugins.kinds.map((k) => `${k.title} (${k.plugin})`), ...runtime.serverPlugins.formats.map((f) => `${f.title} files (${f.plugin})`)];
  if (extra.length) console.log(`From plugins' server code: ${extra.join(', ')}`);
  if (!config.databaseUrl) console.log(`Embedded database in ${config.dataDir}`);
  console.log(
    runtime.sharing === 'database'
      ? 'Dashboard results and query limits per connection: shared by every server process on this PostgreSQL'
      : 'Dashboard results and query limits per connection: kept in this process',
  );
  console.log(
    config.mail
      ? `Email: sending through ${new URL(config.mail.smtpUrl).host}, with scheduled deliveries`
      : 'Email: off (invitation and reset links are shown to copy; no scheduled deliveries)',
  );
  console.log(config.background ? 'Background work: on (deliveries, extracts, housekeeping…)' : 'Background work: off in this process (BACKGROUND=off)');
  for (const line of startup) console.log(line);
  // Whether a browser starts is known after trying once; the try does not hold up the server.
  // The dashboard's PDF button always uses it; deliveries only when there is email to send them.
  const drawn = `Dashboards drawn on the server (PDF button${mailer ? ', PDF in deliveries' : ''}, pictures for the assistant)`;
  const fallback = "the PDF button prints from the person's browser instead";
  if (renderer) {
    void renderer.available().then((ok) =>
      console.log(
        ok
          ? `${drawn}: on (${config.pdfBrowser?.executablePath ?? "Playwright's Chromium"})`
          : `${drawn}: off, no browser started, so ${fallback}. Set PDF_BROWSER to a Chrome or Chromium, or run: npx playwright install chromium`,
      ),
    );
  } else console.log(`${drawn}: off (PDF_BROWSER=off), so ${fallback}`);
});

// With BACKGROUND=off this process only answers requests: another one runs the work below.
//
// Several processes on one PostgreSQL may each run all of it, at the same moments. So each piece says below what makes
// it happen once: a claim in the database, taken in one statement before the work (the time moved past now, or a job
// taken with FOR UPDATE SKIP LOCKED: src/jobs.ts), or that doing it twice changes nothing.
// test/two-processes.test.ts runs two of each on one database; a new one belongs there too.
const timers: NodeJS.Timeout[] = [];
if (config.background) {
  // Old sessions, used links, ended brakes, assistant turns a stopped process left behind and old query logs are
  // deleted now and once an hour. Twice changes nothing: what one deletes the other does not find.
  timers.push(startHousekeeping(runtime.db));
  if (mailer) {
    // Scheduled deliveries whose time came are sent, checked every minute. Claimed by their next time; each run a job.
    timers.push(startSchedules(services, mailer, pdf));
    // Scheduled investigations whose time came are asked, checked every minute. Claimed the same way.
    timers.push(startInvestigations(services, mailer));
    // Teams that passed 80 % or all of the month's assistant budget: their admins and leads are told, checked every
    // five minutes. Claimed by the row that says a team was told of that level this month.
    timers.push(startBudgetAlerts(services, mailer));
    // Comment emails the mail server did not take at once are sent again, checked every minute. Each a job.
    timers.push(startMailRetries(runtime.db, mailer));
  }
  // Scheduled extracts whose time came save their dataset's rows, checked every minute. Claimed by their next time;
  // each run a job.
  timers.push(startExtracts(services));
  // Tables imported from an address whose time came are read from it again, checked every minute. Claimed the same way.
  timers.push(startFileRefreshes(services));
  // Organizations that send their activity log elsewhere get what it gained, every minute. Each organization is held
  // for two minutes, longer than one sending may take; past them the receiver tells entries apart by their id.
  timers.push(startAuditSinks(services));
  // Datasets with an expected freshness are checked every hour: the newest row of the column that dates them. Claimed
  // by when they were last checked, as the three below.
  timers.push(startDatasetHealth(services));
  // Datasets in use are asked for their columns once a day: one gone or changed is told to the team's leads.
  timers.push(startSchemaChecks(services));
  // Datasets with rules (no empty names, no repeated ids) are checked once a day: one that turns false is told.
  timers.push(startDatasetChecks(services));
  // What each connection's database user may do besides reading is asked again once a week, checked every hour.
  timers.push(startCredentialReviews(services));
  // Teams that asked for it have their verified answers asked again on the first of each month, checked every hour.
  // Claimed by when they last ran.
  timers.push(startMonthlyChecks(services));
  // Mentions, replies and alerts that also go as a push to the browsers people allowed, as soon as they come. Each a job.
  timers.push(startPush(services, config.locale));
  // What happens in a team, posted to the channels that hear of it, as soon as it happens. Each a job.
  timers.push(startChannelEvents(services));
}

let stopping = false;
async function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const timer of timers) clearInterval(timer);
  // Whatever happens below, the process ends within 20 seconds.
  setTimeout(() => {
    log.error('process', 'Shutdown took too long; stopping now');
    process.exit(1);
  }, 20_000).unref();
  // New connections are refused; requests already running (an assistant answer
  // streams for minutes) get up to 15 seconds to finish before the database closes.
  // Background jobs running now are stopped and go back to the queue for another process
  // (or the next start), instead of being cut when the database closes under them.
  await Promise.all([
    stopJobs(10_000),
    new Promise<void>((resolve) => {
      const drain = setTimeout(resolve, 15_000);
      drain.unref();
      server.close(() => {
        clearTimeout(drain);
        resolve();
      });
    }),
  ]);
  try {
    // Answers still running stop with the process: their conversations are free at once,
    // on every other process too, instead of when their heartbeat expires.
    await releaseProcessTurns(runtime.db).catch((err: unknown) => log.error('process', 'Could not free the running answers', err));
    await close();
    await renderer?.close();
    await runtime.close();
  } catch (err) {
    log.error('process', 'Error while shutting down', err);
  }
  process.exit(0);
}
process.on('SIGINT', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
// A promise nobody awaited that fails is logged; the server keeps serving.
process.on('unhandledRejection', (err) => log.error('process', 'A promise failed and nobody awaited it', err));
