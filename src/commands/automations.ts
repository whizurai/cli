/**
 * whizzy automations — when a run finishes, a step succeeds, a schedule comes round,
 * a result is saved or a primitive is created, start an outcome, capability or workflow.
 *
 * Usage:
 *   whizzy automations list | get <id> | delete <id> | enable <id> | disable <id>
 *   whizzy automations create --json-file rule.json
 *   whizzy automations update <id> --json-file changes.json
 *   whizzy automations test <id> <runId>
 *   whizzy automations use <runId> --json-file shot.json [--kind capability_run|workflow_run]
 *                                                             (one run, one downstream run)
 *   whizzy automations run-source <runId>                     (what a run page can be used as)
 *   whizzy automations executions [--automation id] [--source-run id] [--limit n]
 *   whizzy automations retry <executionId>
 *   whizzy automations budget [acuPerDay]
 *   whizzy automations targets <capability|workflow> [slug]
 *
 * Every command takes --app-id when the API key is not bound to an app, and
 * prints JSON. The rule format is whizai-platform docs/automations.md.
 * Talks to the platform through @whizurai/sdk-js (`client.automations`).
 */

import { randomUUID } from 'crypto';
import fs from 'fs';
import { Command } from 'commander';
import chalk from 'chalk';
import { WhizuraiClient } from '@whizurai/sdk-js';
import type { AutomationOneShotInput, AutomationScope, CreateAutomationInput } from '@whizurai/sdk-js';
import { AuthManager } from '../auth';

export function readJsonFile<T>(file: string): T {
  const text = fs.readFileSync(file, 'utf8');
  try {
    return JSON.parse(text) as T;
  } catch (err) {
    throw new Error(`${file} is not valid JSON: ${(err as Error).message}`);
  }
}

/** A positive number of ACU, or a clear refusal before anything is sent. */
export function parseAcu(text: string): number {
  const value = Number(text);
  if (text.trim() === '' || !Number.isFinite(value) || value <= 0) throw new Error(`"${text}" is not a positive number of ACU.`);
  return value;
}

function makeClient(authManager: AuthManager): WhizuraiClient {
  const config = authManager.getConfig();
  if (!config.apiKey) throw new Error('No API key. Run `whizzy auth set-key <key>` or set WHIZ_API_KEY.');
  return new WhizuraiClient({ apiKey: config.apiKey, baseUrl: config.baseUrl });
}

/** The one-run source kinds a one-shot names. */
export const ONE_RUN_KINDS = ['outcome_run', 'capability_run', 'workflow_run'] as const;
type OneRunKind = (typeof ONE_RUN_KINDS)[number];

export function parseRunKind(text: string | undefined): OneRunKind {
  const kind = text ?? 'outcome_run';
  if (!(ONE_RUN_KINDS as readonly string[]).includes(kind)) throw new Error(`--kind is one of ${ONE_RUN_KINDS.join(', ')}.`);
  return kind as OneRunKind;
}

/**
 * `runSource` arrives in @whizurai/sdk-js 3.18.0. Until that is published this CLI
 * builds against 3.17.0, so the method is looked up rather than typed; `^3.17.0`
 * picks it up on install once 3.18.0 is out.
 */
type RunSourceClient = { runSource?: (runId: string, scope?: AutomationScope) => Promise<unknown> };

/** The message, then each refused setting by name. */
export function errorLines(err: unknown): string[] {
  const e = err as { message?: string; code?: string; details?: { issues?: Array<{ field: string; message: string }> } };
  return [`${e?.code ? `${e.code}: ` : ''}${e?.message ?? String(err)}`, ...(e?.details?.issues ?? []).map((issue) => `  ${issue.field}: ${issue.message}`)];
}

export function makeAutomationsCommand(authManager: AuthManager, client: () => Pick<WhizuraiClient, 'automations'> = () => makeClient(authManager)): Command {
  const cmd = new Command('automations').description('Start a run when another finishes, a step succeeds, on a schedule or when a primitive is created');

  const sub = (name: string, description: string, run: (args: string[], opts: Record<string, string | undefined>, scope: { appId?: string }) => Promise<unknown>) =>
    cmd.command(name).description(description).option('--app-id <id>', 'App, when the key is not bound to one').action(async (...all: unknown[]) => {
      const opts = all[all.length - 2] as Record<string, string | undefined>;
      try {
        const result = await run(all.slice(0, -2) as string[], opts, opts.appId ? { appId: opts.appId } : {});
        console.log(JSON.stringify(result, null, 2));
      } catch (err) {
        console.error(chalk.red('Error:'), errorLines(err).join('\n'));
        process.exit(1);
      }
    });
  const api = () => client().automations;

  sub('list', 'List automations and the app budget', (_args, _opts, scope) => api().list(scope));
  sub('get <id>', 'Show one automation', ([id], _opts, scope) => api().get(id, scope));
  sub('create', 'Save a rule; it acts on runs that finish afterwards', (_args, opts, scope) =>
    api().create(readJsonFile<CreateAutomationInput>(opts.jsonFile as string), scope)).requiredOption('--json-file <path>', 'The rule as JSON');
  sub('update <id>', 'Change a rule; any change is a new revision', ([id], opts, scope) =>
    api().update(id, readJsonFile<Partial<CreateAutomationInput>>(opts.jsonFile as string), scope)).requiredOption('--json-file <path>', 'The changes as JSON');
  sub('enable <id>', 'Turn a rule on', ([id], _opts, scope) => api().update(id, { enabled: true }, scope));
  sub('disable <id>', 'Turn a rule off', ([id], _opts, scope) => api().update(id, { enabled: false }, scope));
  sub('delete <id>', 'Delete a rule; its executions stay readable', async ([id], _opts, scope) => {
    await api().delete(id, scope);
    return { deleted: id };
  });
  sub('test <id> <runId>', 'Would this run have matched, and with what input?', ([id, runId], _opts, scope) => api().test(id, runId, scope));
  sub('use <runId>', 'Start one run from one exact outcome, capability or workflow run', ([runId], opts, scope) => {
    const shot = readJsonFile<Omit<AutomationOneShotInput, 'source' | 'clientRequestId'>>(opts.jsonFile as string);
    // sdk-js 3.17.0 types only outcome_run here; the platform takes all three.
    const source = { kind: parseRunKind(opts.kind), runId } as AutomationOneShotInput['source'];
    return api().oneShot({ ...shot, source, clientRequestId: opts.requestId ?? randomUUID() }, scope);
  })
    .requiredOption('--json-file <path>', 'name, mode (when_succeeds | use_results | on_failure) and action, as JSON')
    .option('--kind <kind>', 'outcome_run (default), capability_run or workflow_run; run-source says which')
    .option('--request-id <id>', 'The same id is the same execution; generated when omitted');
  sub('run-source <runId>', 'What a capability or workflow run page can be used as, with its outputs', ([runId], _opts, scope) => {
    const automations = api() as unknown as RunSourceClient;
    if (!automations.runSource) throw new Error('run-source needs @whizurai/sdk-js 3.18.0 or later.');
    return automations.runSource(runId, scope);
  });
  sub('executions', 'What automations did', (_args, opts, scope) =>
    api().executions({ ...scope, ...(opts.automation && { automationId: opts.automation }), ...(opts.sourceRun && { sourceRunId: opts.sourceRun }), ...(opts.limit && { limit: Number(opts.limit) }) }))
    .option('--automation <id>', 'Only this automation')
    .option('--source-run <id>', 'Only from this run')
    .option('--limit <n>', 'At most this many');
  sub('retry <executionId>', 'Resume a blocked or failed execution', ([id], _opts, scope) => api().retry(id, scope));
  sub('budget [acuPerDay]', "Show or set the app's daily automation budget", ([acu], _opts, scope) =>
    acu === undefined ? api().budget(scope) : api().setBudget(parseAcu(acu), scope));
  sub('targets <kind> [slug]', 'Capabilities or workflows an automation here may run', ([kind, slug], _opts, scope) => {
    if (kind !== 'capability' && kind !== 'workflow') throw new Error('kind is capability or workflow.');
    return api().targets(kind, { ...scope, ...(slug && { target: slug }) });
  });
  return cmd;
}
