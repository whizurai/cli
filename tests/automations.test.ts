import fs from 'fs';
import os from 'os';
import path from 'path';
import { errorLines, makeAutomationsCommand, parseAcu, parseRunKind } from '../src/commands/automations';

const run = async (args: string[]) => {
  const calls: unknown[][] = [];
  const automations = new Proxy({}, { get: (_t, name: string) => async (...a: unknown[]) => { calls.push([name, ...a]); return { ok: true }; } });
  const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  await makeAutomationsCommand({} as never, () => ({ automations }) as never).parseAsync(['node', 'x', ...args]);
  log.mockRestore();
  return calls;
};
const json = (value: unknown) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'whizzy-')), 'x.json');
  fs.writeFileSync(file, JSON.stringify(value));
  return file;
};

describe('whizzy automations', () => {
  it('sends a rule file unchanged, with the app', async () => {
    const rule = { name: 'n', source: { kind: 'capability', capability: 'c', version: 'v1' }, action: { type: 'run_outcome', outcomeId: 'o', version: 'latest', inputs: {} } };
    expect(await run(['create', '--json-file', json(rule), '--app-id', 'app'])).toEqual([['create', rule, { appId: 'app' }]]);
  });

  it('uses one run once, under the given request id', async () => {
    const shot = { name: 'n', mode: 'use_results', action: { type: 'run_capability', capability: 'c', version: 'v1', inputs: {} } };
    expect(await run(['use', 'run1', '--json-file', json(shot), '--request-id', 'r'])).toEqual([['oneShot', { ...shot, source: { kind: 'outcome_run', runId: 'run1' }, clientRequestId: 'r' }, {}]]);
  });

  it('uses one capability or workflow run, and says what a run page is', async () => {
    const shot = { name: 'n', mode: 'when_succeeds', action: { type: 'run_workflow', workflow: 'w', version: 'latest', inputs: {} } };
    expect(await run(['use', 'run1', '--json-file', json(shot), '--kind', 'workflow_run', '--request-id', 'r'])).toEqual([['oneShot', { ...shot, source: { kind: 'workflow_run', runId: 'run1' }, clientRequestId: 'r' }, {}]]);
    expect(await run(['run-source', 'run1', '--app-id', 'app'])).toEqual([['runSource', 'run1', { appId: 'app' }]]);
    expect(() => parseRunKind('step')).toThrow('--kind is one of');
  });

  it('sends step, schedule and primitive rules unchanged', async () => {
    const action = { type: 'run_workflow', workflow: 'w', version: 'latest', inputs: { day: { from: 'schedule', field: 'date' } } };
    for (const [event, source] of [
      ['schedule.fired', { kind: 'schedule', cron: '0 9 * * 1-5', timezone: 'America/Los_Angeles', missed: 'skip' }],
      ['primitive.created', { kind: 'primitive', type: 'dataset' }],
      ['step.succeeded', { kind: 'step', producer: 'workflow', target: 'w', version: 'any', step: 'draft' }],
    ] as const) {
      const rule = { name: 'n', event, source, action };
      expect(await run(['create', '--json-file', json(rule)])).toEqual([['create', rule, {}]]);
    }
  });

  it('filters, toggles, retries and lists targets', async () => {
    expect(await run(['executions', '--automation', 'a', '--limit', '5'])).toEqual([['executions', { automationId: 'a', limit: 5 }]]);
    expect(await run(['disable', 'a'])).toEqual([['update', 'a', { enabled: false }, {}]]);
    expect(await run(['retry', 'e'])).toEqual([['retry', 'e', {}]]);
    expect(await run(['targets', 'workflow', 'flow'])).toEqual([['targets', 'workflow', { target: 'flow' }]]);
    expect(await run(['budget'])).toEqual([['budget', {}]]);
    expect(await run(['budget', '20'])).toEqual([['setBudget', 20, {}]]);
  });

  it('refuses a budget that is not a positive number, and names each refused setting', () => {
    for (const bad of ['0', '-1', 'x', '']) expect(() => parseAcu(bad)).toThrow('positive number');
    expect(errorLines({ message: 'Cannot be saved.', details: { issues: [{ field: 'source.version', message: 'No such version.' }] } })).toEqual(['Cannot be saved.', '  source.version: No such version.']);
  });
});
