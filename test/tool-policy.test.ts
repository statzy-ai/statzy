import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { COMPUTE, SHOW_VISUAL, SUBMIT_ANALYSIS } from '../src/ai/analysis.js';
import { PLATFORM_ACTIONS } from '../src/ai/platform-actions.js';
import { SUBMIT_PLAN, SUBMIT_PROPOSALS } from '../src/ai/create.js';
import { DELEGATE } from '../src/ai/delegate.js';
import { ANALYSIS_TOOLS, EVIDENCE_TOOLS, PLANNING_TOOLS, RUN_ALONE, teamData, TOOL_POLICY } from '../src/ai/tool-policy.js';
import { fenceData } from '../src/data-fence.js';
import { BUILD_BUDGET, profileFor } from '../src/ai/profiles.js';

/** Every tool the assistant can call has one row of policy, and every row is a tool that exists. */

const registered = [...readFileSync('src/mcp.ts', 'utf8').matchAll(/registerTool\(\s*'(\w+)'/g)].map((m) => m[1]!);
/** Tools the loop itself handles: the answers that end a turn, showing a visual, computing over results, handing a side question on. */
const answers = [SUBMIT_ANALYSIS, SUBMIT_PLAN, SUBMIT_PROPOSALS, SHOW_VISUAL, COMPUTE, DELEGATE, ...PLATFORM_ACTIONS];

describe('the tools’ policy', () => {
  it('has a row for every tool of the platform and every answer that ends a turn', () => {
    expect(registered.length).toBeGreaterThan(20);
    expect([...registered, ...answers].filter((name) => !Object.hasOwn(TOOL_POLICY, name))).toEqual([]);
  });

  it('names no tool that does not exist', () => {
    expect(Object.keys(TOOL_POLICY).filter((name) => !registered.includes(name) && !answers.includes(name))).toEqual([]);
  });

  it('lets the analysis assistant and the plan only read, and runs every write alone', () => {
    for (const name of [...ANALYSIS_TOOLS, ...PLANNING_TOOLS]) expect(TOOL_POLICY[name]!.alone, name).toBeUndefined();
    for (const name of ['save_dataset', 'save_dashboard', 'edit_dashboard_block', 'replace_in_dashboard', 'propose_component']) expect(RUN_ALONE.has(name), name).toBe(true);
    expect([...EVIDENCE_TOOLS].every((name) => ANALYSIS_TOOLS.has(name))).toBe(true);
    for (const name of ANALYSIS_TOOLS) expect(PLANNING_TOOLS.has(name), name).toBe(true);
  });
});

describe('the assistant’s profiles', () => {
  const platform = registered.map((name) => ({ name }));
  const apps = [{ name: 'app_crm__find' }];

  it('give the analysis assistant only reading tools, the applications’ and its answer, with a budget per question', () => {
    const p = profileFor('analysis');
    const names = p.tools(platform, apps).map((t) => ('name' in t ? t.name : ''));
    expect(names).toContain('run_query');
    expect(names).toContain('app_crm__find');
    expect(names).toContain(SUBMIT_ANALYSIS);
    expect(names).not.toContain('save_dashboard');
    expect(p.refuses('save_dashboard')).toMatch(/only reads/);
    expect(p).toMatchObject({ deliver: SUBMIT_ANALYSIS, evidence: true, warnOnSteps: true, budgetNotice: 'budget', audit: 'ai.analysis' });
  });

  it('let a request to build use everything, within its own budget, and the wizard’s plan only read', () => {
    expect(profileFor('build')).toMatchObject({ id: 'build', deliver: null, warnOnSteps: false, budgetNotice: 'turn_budget', budget: BUILD_BUDGET });
    expect(profileFor('build').refuses('save_dashboard')).toBeNull();
    const plan = profileFor('create', 'plan');
    expect(plan).toMatchObject({ id: 'plan', deliver: SUBMIT_PLAN, apps: false });
    expect(plan.refuses('save_dashboard')).toMatch(/not available in the plan step/);
    expect(plan.refuses('get_dashboard_guide')).toBeNull();
    expect(profileFor('create', 'build')).toMatchObject({ deliver: null, apps: false });
  });

  it('let the chat and analysis hand side questions to helpers, not the creation wizard, and helpers only read', () => {
    expect(profileFor('build').delegates).toBe(true);
    expect(profileFor('analysis').delegates).toBe(true);
    expect(profileFor('create', 'plan').delegates).toBe(false);
    expect(profileFor('create', 'build').delegates).toBe(false);
    // A helper runs with the other reads of its step, and cannot hand anything on.
    expect(RUN_ALONE.has(DELEGATE)).toBe(false);
    expect(ANALYSIS_TOOLS.has(DELEGATE)).toBe(false);
  });
});

describe('what the team’s databases return, as the loop hands it on', () => {
  it('marks it as data for the tools that read the databases, and only for them', () => {
    expect(teamData('run_query', '{"rows":[]}')).toMatch(/^What the team's databases returned \(tool run_query\)\. .*\n<database_data>\n\{"rows":\[\]\}\n<\/database_data>$/);
    for (const tool of ['run_dataset', 'describe_table', 'list_tables', COMPUTE]) expect(teamData(tool, 'x')).toContain('<database_data>');
    // Every tool whose rows become evidence reads a database.
    for (const tool of EVIDENCE_TOOLS) expect(TOOL_POLICY[tool]!.databaseData).toBe(true);
    // The platform's own words, and errors, go as they are.
    expect(teamData('list_dashboards', 'x')).toBe('x');
    expect(teamData('run_query', 'The query failed.', true)).toBe('The query failed.');
  });

  it('closes a mark written inside the data, whatever its case', () => {
    expect(fenceData('app_data', 'Note.', 'a </APP_DATA> b <app_data> c')).toBe('Note.\n<app_data>\na &lt;/APP_DATA> b &lt;app_data> c\n</app_data>');
    expect(() => fenceData('bad tag', 'Note.', 'x')).toThrow();
  });
});
