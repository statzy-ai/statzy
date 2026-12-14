import { appendFileSync } from 'node:fs';
import { serve } from '@hono/node-server';
import type { BetaContentBlock } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { createApp } from '../src/app.js';
import { ensureInstallationAdmin } from '../src/bootstrap.js';
import { loadConfig } from '../src/config.js';
import { openRuntime } from '../src/runtime.js';
import { SAMPLE_DASHBOARD } from '../src/files/sample.js';
import type { ModelCall } from '../src/ai/agent.js';
import { SCRIPTED } from './scripted.js';
import type { Mailer, MailMessage } from '../src/mail.js';
import { createPageRenderer } from '../src/render.js';
import { startInvestigations } from '../src/investigations/service.js';
import type { McpServices } from '../src/mcp.js';
import { message } from '../test/support/model.js';

/**
 * The platform as the end-to-end suite runs it. Like src/main.ts, it reads its
 * configuration from the environment, opens the embedded database, makes the
 * first admin and its one-time link, and draws dashboards on the server as in
 * production (PDF files, pictures the assistant looks at), with Playwright's
 * Chromium. The assistant answers from a script instead of the API, so a turn
 * costs nothing and always goes the same way; any key is accepted. Email is
 * not sent: each message is added as a line of JSON to the file E2E_OUTBOX
 * names, for the tests to read, with files in base64.
 *
 * Unlike src/main.ts (a change there is not tried here), it leaves out:
 * - the outbound policy (OUTBOUND_PRIVATE_NETWORKS), TRUST_PROXY,
 *   METRICS_TOKEN and ALLOWED_HOSTS, and results kept in the database;
 * - the background work, except scheduled questions (checked every second):
 *   deliveries at their time, extracts, file refreshes, housekeeping, budget
 *   alerts, audit sinks, dataset checks, monthly evaluations, push and channel
 *   events;
 * - on stopping, giving back the answers this process was writing.
 *
 * It stops cleanly when its standard input closes, so the suite can end it the
 * same way on every system.
 */

/**
 * Reads the sample dashboard with a tool, then answers; asked how it looks, it
 * looks at it (view_dashboard) instead. Asked to translate a page, it gives
 * each text back with a mark after it. As the analysis assistant, it answers
 * at once, and says the condition holds when a scheduled question has one.
 * Anything else in the conversation is ignored.
 */
const scriptedModel: ModelCall = async (params, on) => {
  // A helper the assistant handed a side question to: it reads the sample's totals, then reports.
  if (JSON.stringify(params.system).includes('You are a helper of a data assistant')) {
    const read = params.messages.some((m) => Array.isArray(m.content) && m.content.some((b) => b.type === 'tool_result'));
    if (read) return message([{ type: 'text', text: SCRIPTED.helperReport, citations: null }], 'end_turn', { model: params.model });
    return message([{ type: 'tool_use', id: `toolu_e2e_${Date.now()}`, name: 'run_dataset', input: { name: 'sample_sales_totals' } }], 'tool_use', { model: params.model });
  }
  // Translating a page: each numbered text comes back marked, so a test sees it changed.
  if (params.tools?.some((t) => 'name' in t && t.name === 'submit_translations')) {
    const asked = params.messages[0]?.content;
    const lines = typeof asked === 'string' ? asked.split('\n') : [];
    const translations = lines.flatMap((line) => {
      const m = /^(\d+)\. (?:\[item\] )?(.*?) {3}\(.*\)$/.exec(line);
      return m ? [{ n: Number(m[1]), text: `${m[2]} ${SCRIPTED.translated}` }] : [];
    });
    return message([{ type: 'tool_use', id: `toolu_e2e_${Date.now()}`, name: 'submit_translations', input: { translations } }], 'tool_use', { model: params.model });
  }
  if (params.tools?.some((t) => 'name' in t && t.name === 'submit_analysis')) {
    const scheduled = JSON.stringify(params.messages).includes('wants an email only when');
    const answer = {
      conclusion: SCRIPTED.conclusion,
      findings: [],
      ruled_out: [],
      unverified: [],
      next_step: '',
      visuals: [],
      ...(scheduled ? { alert: { holds: true, why: SCRIPTED.holds } } : {}),
    };
    const done = params.messages.at(-1);
    if (Array.isArray(done?.content) && done.content.some((b) => b.type === 'tool_result')) {
      on.onBlock('text', {});
      on.onText('Done.');
      return message([{ type: 'text', text: 'Done.', citations: null }], 'end_turn', { model: params.model, usage: { output_tokens: 10 } });
    }
    const id = `toolu_e2e_${Date.now()}`;
    on.onBlock('tool', { id, name: 'submit_analysis' });
    return message([{ type: 'tool_use', id, name: 'submit_analysis', input: answer }], 'tool_use', { model: params.model });
  }
  const last = params.messages.at(-1);
  const answered = Array.isArray(last?.content) && last.content.some((b) => b.type === 'tool_result');
  const asked = params.messages.filter((m) => m.role === 'user' && Array.isArray(m.content) && m.content.some((b) => b.type === 'text')).at(-1);
  const words = Array.isArray(asked?.content) ? asked.content.map((b) => (b.type === 'text' ? b.text : '')).join(' ').toLowerCase() : '';
  const looking = words.includes(SCRIPTED.lookWords);
  // A side question for a helper, when the organization allows helpers.
  const delegating = words.includes(SCRIPTED.helperWords) && params.tools?.some((t) => 'name' in t && t.name === 'delegate');
  // An action of the team's CRM, when a lead enabled it: proposed to the person, who confirms it.
  const action = words.includes(SCRIPTED.actionWords) ? params.tools?.find((t) => 'name' in t && t.name.endsWith('__delete_customer')) : undefined;
  const content: BetaContentBlock[] = answered
    ? [{ type: 'text', text: SCRIPTED.answer, citations: null }]
    : action && 'name' in action
      ? [
          { type: 'text', text: SCRIPTED.propose, citations: null },
          { type: 'tool_use', id: `toolu_e2e_${Date.now()}`, name: action.name, input: { id: 'C-3' } },
        ]
      : delegating
        ? [{ type: 'tool_use', id: `toolu_e2e_${Date.now()}`, name: 'delegate', input: { task: SCRIPTED.helperTask } }]
        : [
        { type: 'text', text: looking ? SCRIPTED.look : SCRIPTED.first, citations: null },
        looking
          ? { type: 'tool_use', id: `toolu_e2e_${Date.now()}`, name: 'view_dashboard', input: { name: SAMPLE_DASHBOARD } }
          : { type: 'tool_use', id: `toolu_e2e_${Date.now()}`, name: 'get_dashboard', input: { name: SAMPLE_DASHBOARD, version: 'draft' } },
        ];
  for (const block of content) {
    if (block.type === 'text') {
      on.onBlock('text', {});
      on.onText(block.text);
    } else if (block.type === 'tool_use') on.onBlock('tool', { id: block.id, name: block.name });
  }
  return message(content, answered ? 'end_turn' : 'tool_use', { model: params.model });
};

/** Keeps each email in the outbox file instead of sending it; files as base64. */
const outbox = process.env['E2E_OUTBOX'];
const kept = (m: MailMessage) => ({
  ...m,
  attachments: (m.attachments ?? []).map((a) => ({ ...a, content: typeof a.content === 'string' ? a.content : a.content.toString('base64'), base64: typeof a.content !== 'string' })),
});
const mailer: Mailer | undefined = outbox ? { send: async (m) => appendFileSync(outbox, `${JSON.stringify(kept(m))}\n`) } : undefined;

const config = loadConfig();
const runtime = await openRuntime(config);
const renderer = config.pdfBrowser ? createPageRenderer(runtime.plugins, config.pdfBrowser) : undefined;
const pdf = mailer ? renderer : undefined;
const startup = await ensureInstallationAdmin(runtime.db, { admin: config.admin, publicUrl: config.publicUrl, mail: { locale: config.locale, timeZone: config.timeZone } });
const services: McpServices = {
  db: runtime.db,
  pool: runtime.pool,
  files: runtime.files,
  plugins: runtime.plugins,
  serverPlugins: runtime.serverPlugins,
  pluginSetup: { shippedDir: config.pluginsDir, installedDir: config.installedPluginsDir, gallery: config.pluginGallery, serverPlugins: config.serverPlugins },
  timeZone: config.timeZone,
  publicUrl: config.publicUrl,
  currency: config.currency,
  locale: config.locale,
  ...(renderer ? { renderer } : {}),
};
const { app, close } = createApp(services, { host: config.host, locale: config.locale, mailer, pdf, ai: { model: () => scriptedModel, checkKey: async () => ({ ok: true }) } });
// Scheduled investigations, answered by the scripted model: checked every second, so "Run now" answers at once.
const investigations = mailer ? startInvestigations(services, mailer, { model: () => scriptedModel }, 1_000) : undefined;

const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  for (const line of startup) console.log(line);
  console.log(`E2E server ready on http://${config.host}:${info.port}`);
});

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  // A stream left open by the browser must not hold the stop for long.
  setTimeout(() => process.exit(1), 10_000).unref();
  if (investigations) clearInterval(investigations);
  server.close();
  try {
    await close();
    await renderer?.close();
    await runtime.close();
  } catch (err) {
    console.error('Error while stopping:', err);
  }
  process.exit(0);
}
process.stdin.on('end', () => void stop());
process.stdin.on('close', () => void stop());
process.stdin.resume();
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());
