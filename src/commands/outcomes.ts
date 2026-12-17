/**
 * whizzy outcomes — run a published outcome by slug, check a run, list its assets.
 *
 * Usage:
 *   whizzy outcomes list [--marketplace] [--search text] [--limit n] [--cursor c] [--json]
 *   whizzy outcomes get <slug> [--outcome-version v2] [--json]  (inputs a run takes, results it returns)
 *   whizzy outcomes versions <slug> [--json]
 *   whizzy outcomes draft create --file draft.json [--json]     ({ name, slug?, composition, metadata? })
 *   whizzy outcomes draft list|get <id>|validate <id>|delete <id> [--json]
 *   whizzy outcomes draft update <id> --expected-revision n --file change.json [--json]
 *   whizzy outcomes draft publish <id> --expected-revision n [--json]
 *   whizzy outcomes draft new-version <slug> [--json]
 *   whizzy outcomes draft generate "<description>" [--idempotency-key k] [--wait [--interval ms] [--timeout ms]] [--json]
 *   whizzy outcomes operation <operationId> [--wait [--interval ms] [--timeout ms]] [--json]
 *   whizzy outcomes run <slug> --input prompt="a red bicycle" [--input n=2] [--inputs-json inputs.json]
 *                              [--file pledge_lines=lines.csv] [--variant v] [--idempotency-key k] [--app-id a]
 *                              [--execution-policy automatic|review]
 *                              [--wait [--interval ms] [--timeout ms]] [--json]
 *   whizzy outcomes quote <slug> [--input k=v] [--inputs-json f] [--variant v] [--outcome-version v2] [--app-id a] [--json]
 *   whizzy outcomes status <runId> [--json]
 *   whizzy outcomes assets <runId> [--json]
 *   whizzy outcomes workspace <runId> [--json]                  (interactive runs)
 *   whizzy outcomes command <runId> --json '<command>' [--client-action-id k]
 *   whizzy outcomes revise <runId> [--json]                     (open a revision of a finished interactive run)
 *
 * Talks to the platform through @whizurai/sdk-js (`client.outcomes`).
 */

import fs from 'fs';
import { Command } from 'commander';
import chalk from 'chalk';
import { WhizuraiClient, TERMINAL_OUTCOME_RUN_STATUSES } from '@whizurai/sdk-js';
import type {
  InteractiveCommand,
  InteractiveSlotView,
  InteractiveWorkspace,
  OutcomeDetail,
  OutcomeDraft,
  OutcomeDraftIssue,
  OutcomeDraftValidation,
  OutcomeOperation,
  OutcomeExecutionPolicy,
  OutcomeRun,
  OutcomeRunAsset,
  OutcomeRunHandle,
  OutcomeRunRevisionResponse,
  OutcomeRunQuote,
  OutcomeSummary,
  OutcomeVersionSummary,
} from '@whizurai/sdk-js';
import { AuthManager } from '../auth';
import { uploadInputs } from './files';

/**
 * `key=value` → `{ key: value }`. The value is parsed as JSON when it parses
 * (`n=2` → 2, `flag=true` → true, `tags=["a"]` → array), else kept as a string.
 * Quote a JSON string to force a string: `zip='"02134"'`.
 */
export function parseInputPairs(pairs: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const pair of pairs) {
    const eq = pair.indexOf('=');
    if (eq <= 0) throw new Error(`--input expects key=value, got "${pair}"`);
    const key = pair.slice(0, eq);
    const raw = pair.slice(eq + 1);
    let value: unknown = raw;
    try {
      value = JSON.parse(raw);
    } catch {
      value = raw;
    }
    out[key] = value;
  }
  return out;
}

/** `--inputs-json` file first, then each `--input` on top. */
export function buildInputs(pairs: string[], jsonFile?: string): Record<string, unknown> {
  let base: Record<string, unknown> = {};
  if (jsonFile) {
    const parsed = JSON.parse(fs.readFileSync(jsonFile, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`--inputs-json ${jsonFile} must hold a JSON object`);
    }
    base = parsed as Record<string, unknown>;
  }
  return { ...base, ...parseInputPairs(pairs) };
}

export function isTerminal(run: Pick<OutcomeRun, 'status'>): boolean {
  return TERMINAL_OUTCOME_RUN_STATUSES.includes(run.status);
}

export function formatOutcomeList(outcomes: OutcomeSummary[], nextCursor: string | null): string {
  if (outcomes.length === 0) return chalk.dim('No published outcomes.');
  const lines = outcomes.map((o) => {
    const version = o.latestVersion ? ` ${o.latestVersion}` : '';
    const owner = o.owned ? '' : chalk.dim(' (marketplace)');
    const tagline = o.tagline ? chalk.dim(`  ${o.tagline}`) : '';
    return `${chalk.bold(o.slug)}${version}${owner}  ${o.name}${tagline}`;
  });
  if (nextCursor) lines.push(chalk.dim(`More: --cursor ${nextCursor}`));
  return lines.join('\n');
}

export function formatOutcome(o: OutcomeDetail): string {
  const lines = [`${chalk.bold(o.slug)} ${o.version}  ${o.name}`];
  if (o.latestVersion && o.latestVersion !== o.version) lines.push(chalk.dim(`Latest published: ${o.latestVersion}`));
  if (o.tagline) lines.push(o.tagline);
  if (o.estimatedACU !== null) lines.push(`Author's estimate: ${o.estimatedACU} ACU (ask for a quote for the price of a run)`);
  lines.push('', 'Inputs:');
  if (o.inputs.fields.length === 0) lines.push(chalk.dim('  none'));
  for (const f of o.inputs.fields) {
    const required = f.required ? ' required' : '';
    lines.push(`  ${f.fieldKey}  ${chalk.dim(`${f.type ?? 'value'}${required}`)}${f.label ? `  ${f.label}` : ''}`);
  }
  lines.push('', 'Results:');
  if (o.results.length === 0) lines.push(chalk.dim('  none declared'));
  for (const r of o.results) lines.push(`  ${r.key}  ${r.label}`);
  if (o.variants.length > 0) lines.push('', `Variants: ${o.variants.map((v) => v.slug).join(', ')}`);
  return lines.join('\n');
}

export function formatVersions(versions: OutcomeVersionSummary[]): string {
  if (versions.length === 0) return chalk.dim('No published versions.');
  return versions.map((v, i) => `${chalk.bold(v.version)}  ${v.publishedAt}${i === 0 ? chalk.dim('  latest') : ''}`).join('\n');
}

export function formatDraft(d: OutcomeDraft): string {
  const lines = [`${chalk.bold(d.slug)} ${d.version}  ${d.name}  ${chalk.dim(`draft ${d.id}`)}`, `Revision: ${d.revision}`];
  if (d.composition) {
    lines.push(`Steps: ${d.composition.steps.map((s) => `${s.id} (${s.capabilityId})`).join(', ') || 'none'}`);
    lines.push(`Fields: ${(d.composition.fields ?? []).map((f) => f.fieldKey).join(', ') || 'none'}`);
    lines.push(`Results: ${(d.composition.results ?? []).map((r) => r.key).join(', ') || 'none'}`);
  } else {
    lines.push(chalk.dim('No composition stored (last written by the dashboard builder).'));
  }
  return lines.join('\n');
}

function issueLine(i: OutcomeDraftIssue): string {
  const where = [i.stepId && `step ${i.stepId}`, i.inputKey && `input ${i.inputKey}`, i.resultKey && `result ${i.resultKey}`].filter(Boolean).join(', ');
  return `  ${chalk.yellow(i.code)}  ${i.message}${where ? chalk.dim(`  (${where})`) : ''}`;
}

export function formatValidation(v: OutcomeDraftValidation): string {
  if (v.publishable) return `${chalk.green('Publishable')} at revision ${v.revision}`;
  return [`${chalk.red('Not publishable')} at revision ${v.revision}`, ...v.issues.map(issueLine)].join('\n');
}

export function formatOperation(o: OutcomeOperation): string {
  const head = `Operation ${o.id}  ${o.status}`;
  if (o.status === 'succeeded' && o.result) {
    const d = o.result.draft;
    return [
      head,
      `Draft ${d.id}  ${chalk.bold(d.slug)}  revision ${d.revision}  ${d.publishable ? chalk.green('publishable') : chalk.red('not publishable')}`,
      ...o.result.problems.map((p) => `  ${chalk.yellow('-')} ${p}`),
      ...(o.result.missing ? [`No capability for: ${o.result.missing}`] : []),
      d.publishable
        ? `Publish it: whizzy outcomes draft publish ${d.id} --expected-revision ${d.revision}`
        : `Read it: whizzy outcomes draft get ${d.id} --json`,
    ].join('\n');
  }
  if (o.error) return `${head}\n${chalk.red(o.error.code)}  ${o.error.message}`;
  return `${head}\nCheck again: whizzy outcomes operation ${o.id} --wait`;
}

interface WaitOpts {
  json?: boolean;
  wait?: boolean;
  interval?: string;
  timeout?: string;
}

/** Print an operation, waiting for it first when asked. Exits 1 when it did not succeed. */
async function showOperation(client: WhizuraiClient, operation: OutcomeOperation, opts: WaitOpts): Promise<void> {
  const finished = ['succeeded', 'failed', 'cancelled'].includes(operation.status);
  const shown =
    opts.wait && !finished
      ? await client.outcomes.waitForOperation(operation.id, {
          ...(opts.interval ? { interval: Number(opts.interval) } : {}),
          ...(opts.timeout ? { timeout: Number(opts.timeout) } : {}),
        })
      : operation;
  console.log(opts.json ? JSON.stringify({ operation: shown }, null, 2) : formatOperation(shown));
  if (shown.status === 'failed' || shown.status === 'cancelled') process.exit(1);
}

/** A JSON object from a file, or from stdin for `-`. */
export function readJsonObject(file: string): Record<string, unknown> {
  const parsed: unknown = JSON.parse(fs.readFileSync(file === '-' ? 0 : file, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${file} must hold a JSON object`);
  return parsed as Record<string, unknown>;
}

function parseRevision(value: string | undefined): number {
  const n = Number(value);
  if (value === undefined || !Number.isInteger(n) || n < 1) {
    throw new Error('--expected-revision is required: the revision you last read (whizzy outcomes draft get <id>)');
  }
  return n;
}

export function formatHandle(h: OutcomeRunHandle): string {
  return [
    `Run:      ${h.id}`,
    `Outcome:  ${h.outcomeSlug} v${h.outcomeVersion}${h.variantSlug ? ` (${h.variantSlug})` : ''}`,
    `Status:   ${h.status}`,
    `Est. ACU: ${h.estimatedACU ?? 'unknown'}`,
    `Poll:     whizzy outcomes status ${h.id}`,
  ].join('\n');
}

/** A quote: what the run would hold, the balance it would hold it from, and whether it starts now. */
export function formatQuote(slug: string, q: OutcomeRunQuote): string {
  const lines = [
    `Outcome:   ${slug}${q.outcomeVersion ? ` ${q.outcomeVersion}` : ''}`,
    `Est. ACU:  ${q.source === 'unquoted' ? 'cannot be priced' : `${q.estimatedACU} (${q.source})`}`,
    `Balance:   ${q.unlimited ? 'unlimited' : q.availableACU === null ? 'not funded' : `${q.availableACU} ACU available`}`,
    `Can start: ${q.canStart ? 'yes' : 'no'}`,
  ];
  if (q.refusal) lines.push(`Refusal:   ${q.refusal.code}: ${q.refusal.message}`);
  return lines.join('\n');
}

export function formatRun(r: OutcomeRun): string {
  const lines = [
    `Run:       ${r.id}`,
    `Outcome:   ${r.outcomeSlug} v${r.outcomeVersion}${r.variantSlug ? ` (${r.variantSlug})` : ''}`,
    `Status:    ${r.status}`,
    ...(r.interactive ? [`Mode:      interactive (whizzy outcomes workspace ${r.id})`] : []),
    ...(r.revisionOfRunId ? [`Revises:   ${r.revisionOfRunId}`] : []),
    ...(r.revisable ? [`Revisable: yes (whizzy outcomes revise ${r.id})`] : []),
    `Started:   ${r.startedAt}`,
    `Completed: ${r.completedAt ?? '-'}`,
    `ACU:       ${r.acuConsumed ?? '-'} used (est. ${r.estimatedACU ?? 'unknown'})`,
  ];
  if (r.errorCode || r.errorMessage) lines.push(`Error:     ${r.errorCode ?? ''} ${r.errorMessage ?? ''}`.trimEnd());
  const contract = r.outputContract;
  if (contract && contract.status !== 'undeclared') {
    lines.push(`Results:   ${contract.produced.length} of ${contract.declared.length} declared${contract.missing.length ? `, missing ${contract.missing.join(', ')}` : ''}`);
  }
  if (r.result) lines.push('Result:', JSON.stringify(r.result, null, 2));
  return lines.join('\n');
}

export function formatAssets(assets: OutcomeRunAsset[]): string {
  if (assets.length === 0) return 'No assets.';
  return assets.map((a) => `${a.id}  ${a.type.padEnd(22)} ${a.storageRef}`).join('\n');
}

const EXECUTION_POLICIES: readonly OutcomeExecutionPolicy[] = ['automatic', 'review'];

export function parseExecutionPolicy(value: string | undefined): OutcomeExecutionPolicy | undefined {
  if (value === undefined) return undefined;
  if (!(EXECUTION_POLICIES as readonly string[]).includes(value)) {
    throw new Error(`--execution-policy must be one of ${EXECUTION_POLICIES.join(', ')}, got "${value}"`);
  }
  return value as OutcomeExecutionPolicy;
}

/** `--json '<command>'` → an InteractiveCommand. The server validates the shape; this checks it is one. */
export function parseCommand(raw: string): InteractiveCommand {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('--json must be a JSON object, e.g. \'{"action":"pause"}\'');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || typeof (parsed as { action?: unknown }).action !== 'string') {
    throw new Error('--json must be a JSON object with an "action"');
  }
  return parsed as InteractiveCommand;
}

/** The revision run `revise` opened (or found already open; the body does not say which). */
export function formatRevision(r: OutcomeRunRevisionResponse): string {
  const run = r.outcomeRun;
  return [
    `Run:       ${run.id}`,
    `Revises:   ${run.revisionOfRunId}`,
    `Outcome:   ${run.outcomeSlug} v${run.outcomeVersion}`,
    `Status:    ${run.status}`,
    `Workspace: whizzy outcomes workspace ${run.id}`,
  ].join('\n');
}

function slotLine(name: string, slot: InteractiveSlotView): string {
  const chosen = slot.chosen ? ` v${slot.chosen.number}${slot.chosen.current ? '' : ' (out of date)'}` : '';
  const next = slot.next && !slot.next.enabled && slot.next.reason ? ` — ${slot.next.reason}` : '';
  return `    ${name.padEnd(12)} ${slot.status}${chosen}${next}`;
}

export function formatWorkspace(w: InteractiveWorkspace): string {
  const lines = [
    `Run:       ${w.runId}`,
    ...(w.revisionOfRunId ? [`Revises:   ${w.revisionOfRunId}`] : []),
    `Status:    ${w.status}${w.paused ? ' (paused)' : ''} · ${w.mode}`,
    `Summary:   ${w.summary}`,
    `Revision:  control ${w.controlRevision}, manifest ${w.manifestRevision}`,
    `Spend:     ${w.spend.incurredAcu} ACU incurred, ${w.spend.outstandingAcu} outstanding` +
      (w.spend.reservedAcu != null ? ` of ${w.spend.reservedAcu} reserved` : ''),
  ];
  for (const item of w.items) {
    lines.push(`  ${item.label} (${item.id})`);
    lines.push(slotLine('description', item.description));
    for (const stage of item.stages) lines.push(slotLine(stage.slot, stage));
  }
  if (w.assembly) {
    lines.push(`Assembly:  ${w.assembly.status} · ${w.assembly.readyCount}/${w.assembly.requiredCount} ready` +
      (w.assembly.blocker ? ` — ${w.assembly.blocker}` : ''));
  }
  if (w.results?.length) {
    lines.push('Results:');
    for (const r of w.results) {
      lines.push(`    ${r.label} (${r.key})  ${r.kind}  ${r.revisionId ? (r.current ? 'current' : 'out of date') : 'not produced'}`);
    }
  }
  if (w.finishRemaining) {
    lines.push(`Finish:    ${w.finishRemaining.enabled ? `${w.finishRemaining.estimateAcu} ACU estimate` : w.finishRemaining.reason ?? 'unavailable'}`);
  }
  return lines.join('\n');
}

function makeClient(authManager: AuthManager): WhizuraiClient {
  const config = authManager.getConfig();
  if (!config.apiKey) {
    throw new Error('No API key. Run `whizzy auth set-key <key>` or set WHIZ_API_KEY.');
  }
  return new WhizuraiClient({ apiKey: config.apiKey, baseUrl: config.baseUrl });
}

function fail(err: unknown): never {
  const e = err as {
    message?: string;
    code?: string;
    details?: {
      details?: { purchase?: { url?: string }; currentRevision?: number; issues?: OutcomeDraftIssue[] };
      workspace?: { controlRevision?: number };
    };
  };
  console.error(chalk.red('Error:'), e?.code ? `${e.code}: ${e.message}` : e?.message ?? String(err));
  const purchase = e?.details?.details?.purchase?.url;
  if (purchase) console.error(`Add ACU: ${purchase}`);
  const control = e?.details?.workspace?.controlRevision;
  if (control !== undefined) console.error(`Current control revision: ${control} (whizzy outcomes workspace for the rest)`);
  const current = e?.details?.details?.currentRevision;
  if (current !== undefined) console.error(`The draft is now at revision ${current}. Read it again before changing or publishing it.`);
  for (const issue of e?.details?.details?.issues ?? []) console.error(issueLine(issue));
  process.exit(1);
}

const collect = (value: string, prev: string[]): string[] => [...prev, value];

export function makeOutcomesCommand(authManager: AuthManager): Command {
  const cmd = new Command('outcomes').description('Run published outcomes and read their results');

  cmd
    .command('list')
    .description("List published outcomes: your organization's, or the marketplace's with --marketplace")
    .option('--marketplace', 'List marketplace outcomes instead of your own')
    .option('--search <text>', 'Match on name, tagline and description')
    .option('--limit <n>', 'Page size, 1-100 (default 20)')
    .option('--cursor <cursor>', 'Next page: the cursor the previous page printed')
    .option('--json', 'Output raw JSON')
    .action(async (opts: { marketplace?: boolean; search?: string; limit?: string; cursor?: string; json?: boolean }) => {
      try {
        const limit = opts.limit === undefined ? undefined : Number(opts.limit);
        if (limit !== undefined && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
          throw new Error('--limit must be a whole number from 1 to 100');
        }
        const page = await makeClient(authManager).outcomes.list({
          ...(opts.marketplace ? { scope: 'marketplace' as const } : {}),
          ...(opts.search ? { search: opts.search } : {}),
          ...(limit !== undefined ? { limit } : {}),
          ...(opts.cursor ? { cursor: opts.cursor } : {}),
        });
        console.log(opts.json ? JSON.stringify(page, null, 2) : formatOutcomeList(page.outcomes, page.nextCursor));
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('get <slug>')
    .description('Show a published outcome: the inputs a run takes and the results it returns')
    .option('--outcome-version <label>', 'Exact published version to show, such as v2 (latest when omitted)')
    .option('--json', 'Output raw JSON')
    .action(async (slug: string, opts: { outcomeVersion?: string; json?: boolean }) => {
      try {
        const outcome = await makeClient(authManager).outcomes.get(slug, opts.outcomeVersion);
        console.log(opts.json ? JSON.stringify({ outcome }, null, 2) : formatOutcome(outcome));
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('versions <slug>')
    .description("List an outcome's published versions, newest first")
    .option('--json', 'Output raw JSON')
    .action(async (slug: string, opts: { json?: boolean }) => {
      try {
        const versions = await makeClient(authManager).outcomes.versions(slug);
        console.log(opts.json ? JSON.stringify({ versions }, null, 2) : formatVersions(versions));
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('run <slug>')
    .description('Start a run of a published outcome')
    .option('-i, --input <key=value>', 'Input field (repeatable; value parsed as JSON when it parses)', collect, [])
    .option('-f, --file <key=path>', 'File input: uploads the file (repeat a key for a list)', collect, [])
    .option('--inputs-json <file>', 'JSON object of inputs (each --input overrides a key)')
    .option('--variant <slug>', 'Variant to run (default variant when omitted)')
    .option('--outcome-version <label>', 'Exact published version to run, such as v3 (latest when omitted)')
    .option('--idempotency-key <key>', 'Replays the same run for the same key and inputs')
    .option('--app-id <id>', "App to bill (defaults to the API key's app)")
    .option('--execution-policy <policy>', '`review` authorizes only the first step (interactive outcomes); `automatic` runs it all')
    .option('-w, --wait', 'Poll until the run finishes, then print the result and assets')
    .option('--interval <ms>', 'Poll interval with --wait', '2000')
    .option('--timeout <ms>', 'Give up waiting after this long', '600000')
    .option('--json', 'Output raw JSON')
    .action(async (slug: string, opts: {
      input: string[];
      file: string[];
      inputsJson?: string;
      variant?: string;
      outcomeVersion?: string;
      idempotencyKey?: string;
      appId?: string;
      executionPolicy?: string;
      wait?: boolean;
      interval: string;
      timeout: string;
      json?: boolean;
    }) => {
      try {
        const inputs = buildInputs(opts.input, opts.inputsJson);
        const executionPolicy = parseExecutionPolicy(opts.executionPolicy);
        const client = makeClient(authManager);
        if (opts.file.length) Object.assign(inputs, await uploadInputs(client, opts.file));
        const handle = await client.outcomes.run(slug, inputs, {
          variant: opts.variant,
          idempotencyKey: opts.idempotencyKey,
          appId: opts.appId,
          ...(opts.outcomeVersion && { outcomeVersion: opts.outcomeVersion }),
          ...(executionPolicy && { executionPolicy }),
        });
        if (!opts.wait) {
          console.log(opts.json ? JSON.stringify({ outcomeRun: handle }, null, 2) : formatHandle(handle));
          return;
        }
        if (!opts.json) console.error(chalk.dim(`Started ${handle.id} (${handle.status})`));
        let last = handle.status as string;
        const run = await client.outcomes.pollUntilDone(handle.id, {
          interval: Number(opts.interval),
          timeout: Number(opts.timeout),
          onUpdate: (r) => {
            if (!opts.json && r.status !== last) console.error(chalk.dim(`  ${r.status}`));
            last = r.status;
          },
        });
        const assets = run.status === 'SUCCEEDED' ? await client.outcomes.assets(run.id) : [];
        if (opts.json) {
          console.log(JSON.stringify({ outcomeRun: run, assets }, null, 2));
        } else {
          console.log(formatRun(run));
          if (run.status === 'SUCCEEDED') console.log(`Assets:\n${formatAssets(assets)}`);
        }
        if (run.status !== 'SUCCEEDED') process.exit(1);
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('quote <slug>')
    .description('What a run would hold from the balance and whether it would start now; starts nothing')
    .option('-i, --input <key=value>', 'Input field (repeatable; value parsed as JSON when it parses)', collect, [])
    .option('--inputs-json <file>', 'JSON object of inputs (each --input overrides a key)')
    .option('--variant <slug>', 'Variant to quote (default variant when omitted)')
    .option('--outcome-version <label>', 'Exact published version to quote, such as v3 (latest when omitted)')
    .option('--app-id <id>', "App the run would belong to (defaults to the API key's app)")
    .option('--json', 'Output raw JSON')
    .action(async (slug: string, opts: {
      input: string[];
      inputsJson?: string;
      variant?: string;
      outcomeVersion?: string;
      appId?: string;
      json?: boolean;
    }) => {
      try {
        const inputs = buildInputs(opts.input, opts.inputsJson);
        const quote = await makeClient(authManager).outcomes.quote(slug, {
          inputs,
          ...(opts.variant && { variant: opts.variant }),
          ...(opts.appId && { appId: opts.appId }),
          ...(opts.outcomeVersion && { outcomeVersion: opts.outcomeVersion }),
        });
        console.log(opts.json ? JSON.stringify({ quote }, null, 2) : formatQuote(slug, quote));
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('status <runId>')
    .description('Show an outcome run: status, result, error, ACU')
    .option('--json', 'Output raw JSON')
    .action(async (runId: string, opts: { json?: boolean }) => {
      try {
        const run = await makeClient(authManager).outcomes.getRun(runId);
        console.log(opts.json ? JSON.stringify({ outcomeRun: run }, null, 2) : formatRun(run));
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('assets <runId>')
    .description("List an outcome run's delivered assets")
    .option('--json', 'Output raw JSON')
    .action(async (runId: string, opts: { json?: boolean }) => {
      try {
        const assets = await makeClient(authManager).outcomes.assets(runId);
        console.log(opts.json ? JSON.stringify({ assets }, null, 2) : formatAssets(assets));
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('results <runId>')
    .description("List an outcome run's results and which are saved to Assets")
    .option('--json', 'Output raw JSON')
    .action(async (runId: string, opts: { json?: boolean }) => {
      try {
        const results = await makeClient(authManager).outcomes.results(runId);
        console.log(
          opts.json
            ? JSON.stringify({ results }, null, 2)
            : results.map((r) => `${r.key.padEnd(24)} ${r.kind.padEnd(6)} ${r.artifactId ?? 'not saved'}`).join('\n') || 'No results.',
        );
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('workspace <runId>')
    .description("Show an interactive run's workspace: items, versions, freshness, next actions, spend")
    .option('--json', 'Output raw JSON')
    .action(async (runId: string, opts: { json?: boolean }) => {
      try {
        const workspace = await makeClient(authManager).outcomes.workspace(runId);
        console.log(opts.json ? JSON.stringify(workspace, null, 2) : formatWorkspace(workspace));
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('save <runId> <key>')
    .description('Save one result to Assets (safe to repeat)')
    .option('--json', 'Output raw JSON')
    .action(async (runId: string, key: string, opts: { json?: boolean }) => {
      try {
        const saved = await makeClient(authManager).outcomes.saveResult(runId, key);
        console.log(opts.json ? JSON.stringify(saved, null, 2) : `${saved.created ? 'Saved' : 'Already in Assets'}: ${saved.artifactId}`);
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('command <runId>')
    .description('Send one interactive command (edit, choose, generate, finish, revise, pause, cancel, retry); prints {result, workspace}')
    .requiredOption('--json <command>', `The command as JSON, e.g. '{"action":"pause"}'`)
    .option('--client-action-id <key>', 'Idempotency key; generated when omitted (previews take none). Reuse it to replay safely')
    .action(async (runId: string, opts: { json: string; clientActionId?: string }) => {
      try {
        const command = parseCommand(opts.json);
        const response = await makeClient(authManager).outcomes.command(runId, command, {
          clientActionId: opts.clientActionId,
        });
        console.log(JSON.stringify(response, null, 2));
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('revise <runId>')
    .description('Open a revision of a finished interactive run (or return the one already open); change it with `command` and a `revise` action')
    .option('--json', 'Output raw JSON')
    .action(async (runId: string, opts: { json?: boolean }) => {
      try {
        const revision = await makeClient(authManager).outcomes.createRevision(runId);
        console.log(opts.json ? JSON.stringify(revision, null, 2) : formatRevision(revision));
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('operation <operationId>')
    .description('Show an operation started by `outcomes draft generate`')
    .option('--wait', 'Wait for the operation to finish')
    .option('--interval <ms>', 'Polling interval with --wait (default 3000)')
    .option('--timeout <ms>', 'Give up waiting after this long (default 300000)')
    .option('--json', 'Output raw JSON')
    .action(async (operationId: string, opts: WaitOpts) => {
      try {
        const client = makeClient(authManager);
        await showOperation(client, await client.outcomes.getOperation(operationId), opts);
      } catch (err) {
        fail(err);
      }
    });

  const draft = cmd.command('draft').description('Create, check and publish an outcome draft');
  type Json = { json?: boolean };
  const show = (d: OutcomeDraft, opts: Json) => console.log(opts.json ? JSON.stringify({ draft: d }, null, 2) : formatDraft(d));

  draft
    .command('create')
    .description('Create a draft from a JSON file: { name, slug?, composition: { steps, fields, results }, metadata? }')
    .requiredOption('--file <path>', 'JSON file, or - for stdin')
    .option('--json', 'Output raw JSON')
    .action(async (opts: Json & { file: string }) => {
      try {
        show(await makeClient(authManager).outcomes.createDraft(readJsonObject(opts.file) as never), opts);
      } catch (err) {
        fail(err);
      }
    });

  draft
    .command('list')
    .description("List your organization's drafts, most recently changed first")
    .option('--limit <n>', 'Page size, 1-100 (default 20)')
    .option('--cursor <cursor>', 'Next page')
    .option('--json', 'Output raw JSON')
    .action(async (opts: Json & { limit?: string; cursor?: string }) => {
      try {
        const page = await makeClient(authManager).outcomes.listDrafts({
          ...(opts.limit ? { limit: Number(opts.limit) } : {}),
          ...(opts.cursor ? { cursor: opts.cursor } : {}),
        });
        if (opts.json) return console.log(JSON.stringify(page, null, 2));
        if (page.drafts.length === 0) return console.log(chalk.dim('No drafts.'));
        for (const d of page.drafts) console.log(`${d.id}  ${chalk.bold(d.slug)} ${d.version}  rev ${d.revision}  ${d.name}`);
        if (page.nextCursor) console.log(chalk.dim(`More: --cursor ${page.nextCursor}`));
      } catch (err) {
        fail(err);
      }
    });

  draft
    .command('get <draftId>')
    .description('Show a draft and its revision')
    .option('--json', 'Output raw JSON')
    .action(async (draftId: string, opts: Json) => {
      try {
        show(await makeClient(authManager).outcomes.getDraft(draftId), opts);
      } catch (err) {
        fail(err);
      }
    });

  draft
    .command('update <draftId>')
    .description('Change a draft from a JSON file: { name?, composition?, metadata? }')
    .requiredOption('--file <path>', 'JSON file, or - for stdin')
    .option('--expected-revision <n>', 'The revision you last read; a stale one changes nothing')
    .option('--json', 'Output raw JSON')
    .action(async (draftId: string, opts: Json & { file: string; expectedRevision?: string }) => {
      try {
        const expectedRevision = parseRevision(opts.expectedRevision);
        show(await makeClient(authManager).outcomes.updateDraft(draftId, { ...readJsonObject(opts.file), expectedRevision } as never), opts);
      } catch (err) {
        fail(err);
      }
    });

  draft
    .command('validate <draftId>')
    .description('Say whether a draft can be published and what stops it; exits 1 when it cannot')
    .option('--json', 'Output raw JSON')
    .action(async (draftId: string, opts: Json) => {
      try {
        const validation = await makeClient(authManager).outcomes.validateDraft(draftId);
        console.log(opts.json ? JSON.stringify(validation, null, 2) : formatValidation(validation));
        if (!validation.publishable) process.exit(1);
      } catch (err) {
        fail(err);
      }
    });

  draft
    .command('publish <draftId>')
    .description('Publish exactly the revision named as a version; runs nothing')
    .option('--expected-revision <n>', 'The revision to publish: the one you validated')
    .option('--json', 'Output raw JSON')
    .action(async (draftId: string, opts: Json & { expectedRevision?: string }) => {
      try {
        const published = await makeClient(authManager).outcomes.publishDraft(draftId, parseRevision(opts.expectedRevision));
        console.log(
          opts.json
            ? JSON.stringify({ published }, null, 2)
            : `${chalk.green('Published')} ${chalk.bold(published.slug)} ${published.version}\nRun it: whizzy outcomes run ${published.slug} --outcome-version ${published.version}`,
        );
      } catch (err) {
        fail(err);
      }
    });

  draft
    .command('generate <description>')
    .description('Plan a draft from a description; starts an operation, publishes and runs nothing')
    .option('--idempotency-key <key>', 'Makes a retry return the operation the first call started')
    .option('--wait', 'Wait for the operation to finish')
    .option('--interval <ms>', 'Polling interval with --wait (default 3000)')
    .option('--timeout <ms>', 'Give up waiting after this long (default 300000); the operation keeps going')
    .option('--json', 'Output raw JSON')
    .action(async (description: string, opts: WaitOpts & { idempotencyKey?: string }) => {
      try {
        const client = makeClient(authManager);
        const started = await client.outcomes.generateDraft({
          description,
          ...(opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
        });
        await showOperation(client, started.operation, opts);
      } catch (err) {
        fail(err);
      }
    });

  draft
    .command('delete <draftId>')
    .description('Delete a draft')
    .action(async (draftId: string) => {
      try {
        await makeClient(authManager).outcomes.deleteDraft(draftId);
        console.log(`Deleted draft ${draftId}`);
      } catch (err) {
        fail(err);
      }
    });

  draft
    .command('new-version <slug>')
    .description('Open a draft of the next version of an outcome you published (or return the one already open)')
    .option('--json', 'Output raw JSON')
    .action(async (slug: string, opts: Json) => {
      try {
        show(await makeClient(authManager).outcomes.draftNextVersion(slug), opts);
      } catch (err) {
        fail(err);
      }
    });

  return cmd;
}
