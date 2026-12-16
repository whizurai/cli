/**
 * whizzy outcomes: input parsing, rendering, and the run --wait flow over a
 * mocked @whizurai/sdk-js client.
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

const mockOutcomes = {
  createDraft: jest.fn(),
  listDrafts: jest.fn(),
  getDraft: jest.fn(),
  updateDraft: jest.fn(),
  deleteDraft: jest.fn(),
  validateDraft: jest.fn(),
  publishDraft: jest.fn(),
  draftNextVersion: jest.fn(),
  generateDraft: jest.fn(),
  getOperation: jest.fn(),
  waitForOperation: jest.fn(),
  list: jest.fn(),
  get: jest.fn(),
  versions: jest.fn(),
  run: jest.fn(),
  quote: jest.fn(),
  getRun: jest.fn(),
  assets: jest.fn(),
  pollUntilDone: jest.fn(),
  workspace: jest.fn(),
  command: jest.fn(),
  createRevision: jest.fn(),
};
const mockCtor = jest.fn();

jest.mock('@whizurai/sdk-js', () => ({
  TERMINAL_OUTCOME_RUN_STATUSES: ['SUCCEEDED', 'FAILED', 'CANCELLED'],
  WhizuraiClient: jest.fn().mockImplementation((cfg: unknown) => {
    mockCtor(cfg);
    return { outcomes: mockOutcomes };
  }),
}));

import {
  parseInputPairs,
  buildInputs,
  isTerminal,
  formatRun,
  formatAssets,
  formatQuote,
  formatWorkspace,
  formatRevision,
  formatOperation,
  parseCommand,
  parseExecutionPolicy,
  makeOutcomesCommand,
} from '../src/commands/outcomes';
import type { AuthManager } from '../src/auth';

const auth = {
  getConfig: () => ({ apiKey: 'sk_test_1', baseUrl: 'https://api.staging.whizur.ai' }),
} as unknown as AuthManager;

const doneRun = {
  id: 'or_1',
  status: 'SUCCEEDED',
  outcomeSlug: 'product-shot',
  outcomeVersion: '3',
  variantSlug: null,
  inputs: { prompt: 'x' },
  result: { image: 'a1' },
  errorMessage: null,
  errorCode: null,
  estimatedACU: 12,
  acuConsumed: 10,
  startedAt: '2026-11-10T00:00:00.000Z',
  completedAt: '2026-11-10T00:02:00.000Z',
};

describe('parseInputPairs / buildInputs', () => {
  it('parses JSON values when they parse and keeps strings otherwise', () => {
    expect(parseInputPairs(['prompt=a red bicycle', 'n=2', 'hd=true', 'tags=["a","b"]', 'zip="02134"', 'eq=a=b'])).toEqual({
      prompt: 'a red bicycle',
      n: 2,
      hd: true,
      tags: ['a', 'b'],
      zip: '02134',
      eq: 'a=b',
    });
  });

  it('rejects a pair with no key', () => {
    expect(() => parseInputPairs(['=x'])).toThrow(/key=value/);
    expect(() => parseInputPairs(['novalue'])).toThrow(/key=value/);
  });

  it('layers --input over --inputs-json and rejects a non-object file', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whizzy-outcomes-'));
    const good = path.join(dir, 'in.json');
    fs.writeFileSync(good, JSON.stringify({ prompt: 'file', n: 1 }));
    expect(buildInputs(['n=4'], good)).toEqual({ prompt: 'file', n: 4 });
    const bad = path.join(dir, 'bad.json');
    fs.writeFileSync(bad, '[1,2]');
    expect(() => buildInputs([], bad)).toThrow(/JSON object/);
  });
});

describe('rendering', () => {
  it('isTerminal follows the SDK terminal list', () => {
    expect(isTerminal({ status: 'RUNNING' })).toBe(false);
    expect(isTerminal({ status: 'CANCELLED' })).toBe(true);
  });

  it('formatRun shows status, ACU, error and result', () => {
    const out = formatRun({ ...doneRun, status: 'FAILED', errorCode: 'STEP_FAILED', errorMessage: 'boom' } as never);
    expect(out).toMatch(/Status:\s+FAILED/);
    expect(out).toMatch(/ACU:\s+10 used \(est\. 12\)/);
    expect(out).toMatch(/Error:\s+STEP_FAILED boom/);
    expect(out).toMatch(/"image": "a1"/);
  });

  it('formatAssets lists id, type, storageRef', () => {
    expect(formatAssets([])).toBe('No assets.');
    expect(
      formatAssets([{ id: 'a1', type: 'image.generated', storageRef: 's3://b/a1.png', metadata: null, tags: [], createdAt: '' }])
    ).toMatch(/a1\s+image\.generated\s+s3:\/\/b\/a1\.png/);
  });
});

describe('whizzy outcomes run --wait', () => {
  let log: jest.SpyInstance;
  let err: jest.SpyInstance;
  let exit: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    exit = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  });
  afterEach(() => {
    log.mockRestore();
    err.mockRestore();
    exit.mockRestore();
  });

  it('runs through the SDK, waits, and prints run + assets as JSON', async () => {
    mockOutcomes.run.mockResolvedValue({ id: 'or_1', status: 'PENDING' });
    mockOutcomes.pollUntilDone.mockResolvedValue(doneRun);
    mockOutcomes.assets.mockResolvedValue([{ id: 'a1' }]);

    await makeOutcomesCommand(auth).parseAsync(
      ['run', 'product-shot', '-i', 'prompt=a red bicycle', '--input', 'n=2', '--variant', 'square', '--wait', '--interval', '50', '--json'],
      { from: 'user' }
    );

    expect(mockCtor).toHaveBeenCalledWith({ apiKey: 'sk_test_1', baseUrl: 'https://api.staging.whizur.ai' });
    expect(mockOutcomes.run).toHaveBeenCalledWith(
      'product-shot',
      { prompt: 'a red bicycle', n: 2 },
      { variant: 'square', idempotencyKey: undefined, appId: undefined }
    );
    expect(mockOutcomes.pollUntilDone).toHaveBeenCalledWith('or_1', expect.objectContaining({ interval: 50, timeout: 600000 }));
    expect(JSON.parse(log.mock.calls[0][0])).toEqual({ outcomeRun: doneRun, assets: [{ id: 'a1' }] });
    expect(exit).not.toHaveBeenCalled();
  });

  it('exits 1 when the run FAILED and skips the assets call', async () => {
    mockOutcomes.run.mockResolvedValue({ id: 'or_1', status: 'PENDING' });
    mockOutcomes.pollUntilDone.mockResolvedValue({ ...doneRun, status: 'FAILED', result: null });

    await makeOutcomesCommand(auth).parseAsync(['run', 'product-shot', '--wait'], { from: 'user' });

    expect(mockOutcomes.assets).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('prints the error code and purchase link on INSUFFICIENT_BALANCE', async () => {
    mockOutcomes.run.mockRejectedValue(
      Object.assign(new Error('Not enough ACU.'), {
        code: 'INSUFFICIENT_BALANCE',
        details: { details: { purchase: { url: 'https://app.whizur.ai/app/billing?intent=topup' } } },
      })
    );

    await makeOutcomesCommand(auth).parseAsync(['run', 'product-shot'], { from: 'user' });

    expect(err.mock.calls.flat().join(' ')).toMatch(/INSUFFICIENT_BALANCE: Not enough ACU\./);
    expect(err.mock.calls.flat().join(' ')).toMatch(/billing\?intent=topup/);
    expect(exit).toHaveBeenCalledWith(1);
  });
});

const slot = (status: string, extra: Record<string, unknown> = {}) => ({
  slot: 'image',
  label: 'Image',
  status,
  chosen: null,
  decision: null,
  decisionActor: null,
  selectionRevisionId: null,
  versions: [],
  active: null,
  lastFailure: null,
  next: null,
  tryAnother: null,
  ...extra,
});

const workspace = {
  runId: 'or_1',
  status: 'RUNNING',
  mode: 'review',
  controlRevision: 3,
  manifestRevision: 1,
  paused: false,
  summary: '1 shot awaiting review',
  spend: { incurredAcu: 4, outstandingAcu: 2, committedAcu: 6, reservedAcu: 40, reservationStatus: 'ACTIVE', automaticCapAcu: null },
  items: [
    {
      id: 'it_1',
      position: 0,
      number: 1,
      label: 'Shot 1',
      description: slot('Ready to review', {
        slot: 'description',
        chosen: { id: 'rev_1', number: 1, current: true },
      }),
      stages: [slot('Not generated', { next: { enabled: false, reason: 'Choose a description first' } })],
    },
  ],
  assembly: { ...slot('Not generated', { slot: 'assembly' }), readyCount: 0, requiredCount: 5, blocker: 'Shot 1 has no clip' },
  finishRemaining: { enabled: true, reason: null, estimateAcu: 30 },
};

describe('whizzy outcomes quote', () => {
  let log: jest.SpyInstance;
  let err: jest.SpyInstance;
  let exit: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    exit = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  });
  afterEach(() => {
    log.mockRestore();
    err.mockRestore();
    exit.mockRestore();
  });

  const quote = {
    estimatedACU: 12,
    source: 'quoted' as const,
    unlimited: false,
    availableACU: 40,
    canStart: true,
    refusal: null,
  };

  it('quotes through the SDK with inputs, variant and app, and prints JSON', async () => {
    mockOutcomes.quote.mockResolvedValue(quote);
    await makeOutcomesCommand(auth).parseAsync(
      ['quote', 'product-shot', '-i', 'n=2', '--variant', 'square', '--app-id', 'app_1', '--json'],
      { from: 'user' }
    );
    expect(mockOutcomes.quote).toHaveBeenCalledWith('product-shot', {
      inputs: { n: 2 },
      variant: 'square',
      appId: 'app_1',
    });
    expect(JSON.parse(log.mock.calls[0][0])).toEqual({ quote });
    expect(exit).not.toHaveBeenCalled();
  });

  it('list, get and versions read the catalog through the SDK', async () => {
    const summary = {
      slug: 'product-shot',
      name: 'Product shot',
      tagline: 'A studio photo',
      description: null,
      category: null,
      tags: [],
      visibility: 'private' as const,
      owned: true,
      latestVersion: 'v2',
      publishedAt: '2026-12-01T00:00:00.000Z',
      estimatedACU: 3,
    };
    mockOutcomes.list.mockResolvedValue({ outcomes: [summary], nextCursor: 'c1' });
    await makeOutcomesCommand(auth).parseAsync(['list', '--marketplace', '--search', 'shot', '--limit', '5'], { from: 'user' });
    expect(mockOutcomes.list).toHaveBeenCalledWith({ scope: 'marketplace', search: 'shot', limit: 5 });
    expect(log.mock.calls[0][0]).toContain('product-shot');
    expect(log.mock.calls[0][0]).toContain('--cursor c1');

    const detail = {
      ...summary,
      version: 'v1',
      longDescription: null,
      estimatedDuration: null,
      inputs: { fields: [{ fieldKey: 'prompt', type: 'text', required: true }], satisfied: [], executionValues: {} },
      results: [{ key: 'image', label: 'Image' }],
      variants: [{ slug: 'square' }],
    };
    mockOutcomes.get.mockResolvedValue(detail);
    await makeOutcomesCommand(auth).parseAsync(['get', 'product-shot', '--outcome-version', 'v1'], { from: 'user' });
    expect(mockOutcomes.get).toHaveBeenCalledWith('product-shot', 'v1');
    const shown = log.mock.calls[1][0] as string;
    expect(shown).toContain('prompt');
    expect(shown).toContain('required');
    expect(shown).toContain('Latest published: v2');
    expect(shown).toContain('image');

    mockOutcomes.versions.mockResolvedValue([{ version: 'v2', publishedAt: '2026-12-01T00:00:00.000Z' }]);
    await makeOutcomesCommand(auth).parseAsync(['versions', 'product-shot', '--json'], { from: 'user' });
    expect(JSON.parse(log.mock.calls[2][0])).toEqual({ versions: [{ version: 'v2', publishedAt: '2026-12-01T00:00:00.000Z' }] });
  });

  it('draft create, update, validate and publish go through the SDK with the revision', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whizzy-draft-'));
    const file = path.join(dir, 'draft.json');
    const composition = { steps: [{ id: 'render', capabilityId: 'image:generate', bindings: {} }], fields: [], results: [] };
    fs.writeFileSync(file, JSON.stringify({ name: 'Poster', composition }));
    const draft = { id: 'd1', slug: 'poster', name: 'Poster', version: 'v1', status: 'draft', revision: 1, composition };

    mockOutcomes.createDraft.mockResolvedValue(draft);
    await makeOutcomesCommand(auth).parseAsync(['draft', 'create', '--file', file], { from: 'user' });
    expect(mockOutcomes.createDraft).toHaveBeenCalledWith({ name: 'Poster', composition });
    expect(log.mock.calls[0][0]).toContain('Revision: 1');

    mockOutcomes.updateDraft.mockResolvedValue({ ...draft, revision: 2 });
    await makeOutcomesCommand(auth).parseAsync(['draft', 'update', 'd1', '--expected-revision', '1', '--file', file, '--json'], { from: 'user' });
    expect(mockOutcomes.updateDraft).toHaveBeenCalledWith('d1', { name: 'Poster', composition, expectedRevision: 1 });

    mockOutcomes.validateDraft.mockResolvedValue({ revision: 2, publishable: false, issues: [{ code: 'missing_source', message: 'Prompt has no source', stepId: 'render' }] });
    await makeOutcomesCommand(auth).parseAsync(['draft', 'validate', 'd1'], { from: 'user' });
    expect(log.mock.calls[2][0]).toContain('Prompt has no source');
    expect(exit).toHaveBeenCalledWith(1);

    mockOutcomes.publishDraft.mockResolvedValue({ slug: 'poster', version: 'v1', publishedAt: 'now', outcomeId: 'd1', revision: 2 });
    await makeOutcomesCommand(auth).parseAsync(['draft', 'publish', 'd1', '--expected-revision', '2'], { from: 'user' });
    expect(mockOutcomes.publishDraft).toHaveBeenCalledWith('d1', 2);
    expect(log.mock.calls[3][0]).toContain('--outcome-version v1');
  });

  it('draft publish and update refuse to guess the revision', async () => {
    await makeOutcomesCommand(auth).parseAsync(['draft', 'publish', 'd1'], { from: 'user' });
    expect(mockOutcomes.publishDraft).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('list refuses a limit outside 1 to 100 before calling the API', async () => {
    await makeOutcomesCommand(auth).parseAsync(['list', '--limit', '0'], { from: 'user' });
    expect(mockOutcomes.list).not.toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('--outcome-version pins the version on quote and on run', async () => {
    mockOutcomes.quote.mockResolvedValue({ ...quote, outcomeVersion: 'v2' });
    await makeOutcomesCommand(auth).parseAsync(['quote', 'product-shot', '--outcome-version', 'v2'], { from: 'user' });
    expect(mockOutcomes.quote).toHaveBeenCalledWith('product-shot', { inputs: {}, outcomeVersion: 'v2' });
    expect(log.mock.calls[0][0]).toContain('product-shot v2');

    mockOutcomes.run.mockResolvedValue({ id: 'or_1', status: 'PENDING', outcomeVersion: 'v2', statusUrl: '/v1/outcomes/runs/or_1' });
    await makeOutcomesCommand(auth).parseAsync(['run', 'product-shot', '--outcome-version', 'v2', '--json'], { from: 'user' });
    expect(mockOutcomes.run.mock.calls[0][2]).toMatchObject({ outcomeVersion: 'v2' });
  });

  it('sends only inputs when nothing else is given', async () => {
    mockOutcomes.quote.mockResolvedValue(quote);
    await makeOutcomesCommand(auth).parseAsync(['quote', 'product-shot'], { from: 'user' });
    expect(mockOutcomes.quote).toHaveBeenCalledWith('product-shot', { inputs: {} });
  });

  it('formatQuote shows the estimate, balance and refusal', () => {
    const text = formatQuote('product-shot', {
      ...quote,
      availableACU: 3,
      canStart: false,
      refusal: { code: 'INSUFFICIENT_BALANCE', message: 'Not enough ACU.' },
    });
    expect(text).toMatch(/Est\. ACU:\s+12 \(quoted\)/);
    expect(text).toMatch(/3 ACU available/);
    expect(text).toMatch(/Can start: no/);
    expect(text).toMatch(/INSUFFICIENT_BALANCE: Not enough ACU\./);
    expect(formatQuote('x', { ...quote, unlimited: true, availableACU: null })).toMatch(/Balance:\s+unlimited/);
    expect(formatQuote('x', { ...quote, source: 'unquoted', canStart: false })).toMatch(/cannot be priced/);
  });

  it('prints the error code on OUTCOME_NOT_FOUND and exits 1', async () => {
    mockOutcomes.quote.mockRejectedValue(Object.assign(new Error('No such outcome.'), { code: 'OUTCOME_NOT_FOUND' }));
    await makeOutcomesCommand(auth).parseAsync(['quote', 'missing'], { from: 'user' });
    expect(err.mock.calls.flat().join(' ')).toMatch(/OUTCOME_NOT_FOUND: No such outcome\./);
    expect(exit).toHaveBeenCalledWith(1);
  });
});

describe('interactive runs', () => {
  let log: jest.SpyInstance;
  let err: jest.SpyInstance;
  let exit: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    exit = jest.spyOn(process, 'exit').mockImplementation((() => undefined) as never);
  });
  afterEach(() => {
    log.mockRestore();
    err.mockRestore();
    exit.mockRestore();
  });

  it('parseExecutionPolicy accepts automatic/review only', () => {
    expect(parseExecutionPolicy(undefined)).toBeUndefined();
    expect(parseExecutionPolicy('review')).toBe('review');
    expect(() => parseExecutionPolicy('manual')).toThrow(/automatic, review/);
  });

  it('parseCommand requires a JSON object with an action', () => {
    expect(parseCommand('{"action":"pause","expectedControlRevision":3}')).toEqual({ action: 'pause', expectedControlRevision: 3 });
    expect(() => parseCommand('nope')).toThrow(/JSON object/);
    expect(() => parseCommand('[1]')).toThrow(/"action"/);
    expect(() => parseCommand('{"x":1}')).toThrow(/"action"/);
  });

  it('formatWorkspace shows summary, spend, slots and assembly blocker', () => {
    const out = formatWorkspace(workspace as never);
    expect(out).toMatch(/Summary:\s+1 shot awaiting review/);
    expect(out).toMatch(/4 ACU incurred, 2 outstanding of 40 reserved/);
    expect(out).toMatch(/description\s+Ready to review v1/);
    expect(out).toMatch(/image\s+Not generated — Choose a description first/);
    expect(out).toMatch(/0\/5 ready — Shot 1 has no clip/);
    expect(out).toMatch(/Finish:\s+30 ACU estimate/);
  });

  it('parseCommand accepts a revise command as it is', () => {
    const revise = {
      action: 'revise',
      edits: [{ itemId: 'it_1', slot: 'description', expectedRevisionId: 'rev_1', fields: { text: 'a fox at dusk' } }],
      expectedControlRevision: 3,
      preview: true,
    };
    expect(parseCommand(JSON.stringify(revise))).toEqual(revise);
  });

  it('formatWorkspace shows named results and the revised run when there is no assembly', () => {
    const out = formatWorkspace({
      ...workspace,
      revisionOfRunId: 'or_0',
      assembly: null,
      plan: null,
      results: [
        { key: 'cover', label: 'Cover', stage: 'image', kind: 'image', current: true, revisionId: 'rev_9', asset: null, value: null },
        { key: 'notes', label: 'Notes', stage: 'notes', kind: 'json', current: false, revisionId: 'rev_8', asset: null, value: {} },
        { key: 'pack', label: 'Pack', stage: 'pack', kind: 'file', current: false, revisionId: null, asset: null, value: null },
      ],
    } as never);
    expect(out).toMatch(/Revises:\s+or_0/);
    expect(out).not.toMatch(/Assembly:/);
    expect(out).toMatch(/Cover \(cover\)\s+image\s+current/);
    expect(out).toMatch(/Notes \(notes\)\s+json\s+out of date/);
    expect(out).toMatch(/Pack \(pack\)\s+file\s+not produced/);
  });

  it('formatRun shows the run a revision revises and that a finished run is revisable', () => {
    expect(formatRun({ ...doneRun, interactive: true, revisionOfRunId: 'or_0' } as never)).toMatch(/Revises:\s+or_0/);
    expect(formatRun({ ...doneRun, interactive: true, revisable: true } as never)).toMatch(/whizzy outcomes revise or_1/);
    expect(formatRun(doneRun as never)).not.toMatch(/Revis/);
  });

  describe('revise', () => {
    const revision = {
      outcomeRun: {
        id: 'or_2',
        status: 'RUNNING',
        outcomeSlug: 'interactive-five-shot-story',
        outcomeVersion: '3',
        interactive: true,
        revisionOfRunId: 'or_1',
        startedAt: '2026-12-15T00:00:00.000Z',
      },
      statusUrl: '/v1/outcomes/runs/or_2',
      workspace,
    };

    it('opens a revision through the SDK and prints the new run and the workspace hint', async () => {
      mockOutcomes.createRevision.mockResolvedValue(revision);
      await makeOutcomesCommand(auth).parseAsync(['revise', 'or_1'], { from: 'user' });
      expect(mockOutcomes.createRevision).toHaveBeenCalledWith('or_1');
      const printed = log.mock.calls[0][0] as string;
      expect(printed).toBe(formatRevision(revision as never));
      expect(printed).toMatch(/Run:\s+or_2/);
      expect(printed).toMatch(/Revises:\s+or_1/);
      expect(printed).toMatch(/whizzy outcomes workspace or_2/);
    });

    it('--json prints the whole response', async () => {
      mockOutcomes.createRevision.mockResolvedValue(revision);
      await makeOutcomesCommand(auth).parseAsync(['revise', 'or_1', '--json'], { from: 'user' });
      expect(JSON.parse(log.mock.calls[0][0])).toEqual(revision);
    });

    it('prints the code on NOT_REVISABLE and exits 1', async () => {
      mockOutcomes.createRevision.mockRejectedValue(
        Object.assign(new Error('Only a finished run can be revised.'), { code: 'NOT_REVISABLE' })
      );
      await makeOutcomesCommand(auth).parseAsync(['revise', 'or_1'], { from: 'user' });
      expect(err.mock.calls.flat().join(' ')).toMatch(/NOT_REVISABLE: Only a finished run/);
      expect(exit).toHaveBeenCalledWith(1);
    });
  });

  it('run --execution-policy review passes it to the SDK', async () => {
    mockOutcomes.run.mockResolvedValue({ id: 'or_1', status: 'PENDING' });
    await makeOutcomesCommand(auth).parseAsync(
      ['run', 'interactive-five-shot-story', '-i', 'idea=a fox', '--execution-policy', 'review', '--json'],
      { from: 'user' }
    );
    expect(mockOutcomes.run).toHaveBeenCalledWith(
      'interactive-five-shot-story',
      { idea: 'a fox' },
      expect.objectContaining({ executionPolicy: 'review' })
    );
  });

  it('workspace --json prints the workspace', async () => {
    mockOutcomes.workspace.mockResolvedValue(workspace);
    await makeOutcomesCommand(auth).parseAsync(['workspace', 'or_1', '--json'], { from: 'user' });
    expect(mockOutcomes.workspace).toHaveBeenCalledWith('or_1');
    expect(JSON.parse(log.mock.calls[0][0])).toEqual(workspace);
  });

  it('command sends the parsed command and the client action id', async () => {
    mockOutcomes.command.mockResolvedValue({ result: { dispatch: false }, workspace });
    await makeOutcomesCommand(auth).parseAsync(
      ['command', 'or_1', '--json', '{"action":"pause","expectedControlRevision":3}', '--client-action-id', 'action-0001'],
      { from: 'user' }
    );
    expect(mockOutcomes.command).toHaveBeenCalledWith(
      'or_1',
      { action: 'pause', expectedControlRevision: 3 },
      { clientActionId: 'action-0001' }
    );
    expect(JSON.parse(log.mock.calls[0][0]).result).toEqual({ dispatch: false });
  });

  it('command prints the code and current control revision on STATE_CHANGED', async () => {
    mockOutcomes.command.mockRejectedValue(
      Object.assign(new Error('Refresh.'), { code: 'STATE_CHANGED', details: { workspace: { controlRevision: 4 } } })
    );
    await makeOutcomesCommand(auth).parseAsync(['command', 'or_1', '--json', '{"action":"cancel"}'], { from: 'user' });
    const printed = err.mock.calls.flat().join(' ');
    expect(printed).toMatch(/STATE_CHANGED: Refresh\./);
    expect(printed).toMatch(/control revision: 4/);
    expect(exit).toHaveBeenCalledWith(1);
  });
});

describe('what a run delivered', () => {
  it('formatRun says how many declared results the run has and which are missing', () => {
    const run = { ...doneRun, outputContract: { status: 'partial' as const, declared: ['summary', 'document'], produced: ['summary'], missing: ['document'] } };
    expect(formatRun(run as never)).toContain('Results:   1 of 2 declared, missing document');
    expect(formatRun({ ...doneRun, outputContract: { status: 'undeclared', declared: [], produced: [], missing: [] } } as never)).not.toContain('Results:');
    expect(formatRun(doneRun as never)).not.toContain('Results:');
  });
});

describe('outcomes draft generate', () => {
  const pending = { id: 'op1', kind: 'outcome_draft_generation' as const, status: 'pending' as const, createdAt: '2026-12-16T00:00:00.000Z' };
  const done = {
    ...pending,
    status: 'succeeded' as const,
    result: { draft: { id: 'd1', slug: 'poster', revision: 1, publishable: false }, problems: ['The result is not connected.'], missing: 'video' },
  };

  it('formatOperation shows the draft, what stops a publish and what is missing', () => {
    const text = formatOperation(done);
    expect(text).toContain('Draft d1');
    expect(text).toContain('not publishable');
    expect(text).toContain('The result is not connected.');
    expect(text).toContain('No capability for: video');
    expect(formatOperation(pending)).toContain('whizzy outcomes operation op1 --wait');
    expect(formatOperation({ ...pending, status: 'failed', error: { code: 'PLANNING_FAILED', message: 'No plan.' } })).toContain('No plan.');
  });

  it('generate --wait starts the operation, waits and prints the draft', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    mockOutcomes.generateDraft.mockResolvedValue({ operationId: 'op1', statusUrl: '/v1/operations/op1', operation: pending });
    mockOutcomes.waitForOperation.mockResolvedValue(done);
    await makeOutcomesCommand(auth).parseAsync(
      ['draft', 'generate', 'A poster from a product photo', '--idempotency-key', 'k-12345678', '--wait', '--timeout', '1000'],
      { from: 'user' },
    );
    expect(mockOutcomes.generateDraft).toHaveBeenCalledWith({ description: 'A poster from a product photo', idempotencyKey: 'k-12345678' });
    expect(mockOutcomes.waitForOperation).toHaveBeenCalledWith('op1', { timeout: 1000 });
    expect(log.mock.calls[log.mock.calls.length - 1][0]).toContain('Draft d1');
    log.mockRestore();
  });

  it('operation --json prints the operation without waiting', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    mockOutcomes.waitForOperation.mockClear();
    mockOutcomes.getOperation.mockResolvedValue(pending);
    await makeOutcomesCommand(auth).parseAsync(['operation', 'op1', '--json'], { from: 'user' });
    expect(mockOutcomes.getOperation).toHaveBeenCalledWith('op1');
    expect(mockOutcomes.waitForOperation).not.toHaveBeenCalled();
    expect(JSON.parse(log.mock.calls[log.mock.calls.length - 1][0])).toEqual({ operation: pending });
    log.mockRestore();
  });
});
