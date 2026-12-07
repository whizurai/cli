/** whizzy files, and `outcomes run --file`, over a mocked @whizurai/sdk-js client. */

import fs from 'fs';
import os from 'os';
import path from 'path';

const mockFiles = { privacy: jest.fn(), upload: jest.fn(), get: jest.fn(), download: jest.fn() };
const mockRun = jest.fn();
jest.mock('@whizurai/sdk-js', () => ({
  TERMINAL_OUTCOME_RUN_STATUSES: ['SUCCEEDED', 'FAILED', 'CANCELLED'],
  WhizuraiClient: jest.fn().mockImplementation(() => ({ files: mockFiles, outcomes: { run: mockRun } })),
}));

import { contentTypeOf, downloadTarget, makeFilesCommand, uploadInputs } from '../src/commands/files';
import { makeOutcomesCommand } from '../src/commands/outcomes';
import type { AuthManager } from '../src/auth';

const auth = { getConfig: () => ({ apiKey: 'k', baseUrl: 'https://x' }) } as unknown as AuthManager;
let dir: string;
let log: jest.SpyInstance;
let err: jest.SpyInstance;
let exit: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whizzy-files-'));
  log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  exit = jest.spyOn(process, 'exit').mockImplementation((() => { throw new Error('exit'); }) as never);
  mockFiles.upload.mockImplementation(async (p: { filename: string; contentType: string }) => ({ id: `id-${p.filename}`, url: `https://f/${p.filename}`, filename: p.filename, contentType: p.contentType, sizeBytes: 3 }));
});
afterEach(() => {
  [log, err, exit].forEach((s) => s.mockRestore());
  fs.rmSync(dir, { recursive: true, force: true });
});
const put = (name: string, text = 'a,b') => { const p = path.join(dir, name); fs.writeFileSync(p, text); return p; };

it('takes the type from the extension', () => {
  expect(['a.CSV', 'b.docx', 'c.unknown'].map(contentTypeOf)).toEqual(['text/csv', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/octet-stream']);
});

it('uploads inputs, makes a repeated key a list, and checks every path first', async () => {
  const client = { files: mockFiles } as never;
  expect(await uploadInputs(client, [`lines=${put('l.csv')}`, `photos=${put('1.png')}`, `photos=${put('2.png')}`, `photos=${put('3.png')}`])).toEqual({ lines: 'https://f/l.csv', photos: ['https://f/1.png', 'https://f/2.png', 'https://f/3.png'] });
  mockFiles.upload.mockClear();
  await expect(uploadInputs(client, [`a=${put('a.csv')}`, `b=${dir}/missing.csv`])).rejects.toThrow('no such file');
  expect(mockFiles.upload).not.toHaveBeenCalled();
  await expect(uploadInputs(client, ['oops'])).rejects.toThrow('key=path');
});

it('gives a run its uploaded files beside its other inputs', async () => {
  mockRun.mockResolvedValue({ id: 'r', status: 'PENDING', outcomeSlug: 's', outcomeVersion: 'v1', variantSlug: null, estimatedACU: 1 });
  await makeOutcomesCommand(auth).parseAsync(['run', 's', '-i', 'n=2', '-f', `lines=${put('l.csv')}`], { from: 'user' });
  expect(mockRun).toHaveBeenCalledWith('s', { n: 2, lines: 'https://f/l.csv' }, expect.anything());
});

it('saves a download under its own last name part and never replaces a file without --force', async () => {
  expect(downloadTarget({ id: 'i', filename: '../../etc/passwd' }, dir)).toBe(path.join(dir, 'passwd'));
  expect(downloadTarget({ id: 'i', filename: '..\\x.csv' }, dir)).toBe(path.join(dir, 'x.csv'));
  expect(downloadTarget({ id: 'i', filename: null })).toBe('i');
  mockFiles.get.mockResolvedValue({ id: 'i', filename: 'r.csv' });
  mockFiles.download.mockResolvedValue(new TextEncoder().encode('x,y').buffer);
  const run = (...more: string[]) => makeFilesCommand(auth).parseAsync(['download', 'i', '-o', dir, ...more], { from: 'user' });
  await run();
  expect(fs.readFileSync(path.join(dir, 'r.csv'), 'utf8')).toBe('x,y');
  put('r.csv', 'mine');
  await expect(run()).rejects.toThrow('exit');
  expect(fs.readFileSync(path.join(dir, 'r.csv'), 'utf8')).toBe('mine');
  await run('--force');
  expect(fs.readFileSync(path.join(dir, 'r.csv'), 'utf8')).toBe('x,y');
});

it('checks private readiness and explicitly uploads privately', async () => {
  mockFiles.privacy.mockResolvedValue({ storage: { access: 'private-signed-v1', ready: true, grantSeconds: 604800 } });
  await makeFilesCommand(auth).parseAsync(['privacy', '--json'], { from: 'user' });
  expect(mockFiles.privacy).toHaveBeenCalledTimes(1);
  await makeFilesCommand(auth).parseAsync(['upload', put('pet.png'), '--private'], { from: 'user' });
  expect(mockFiles.upload).toHaveBeenCalledWith(expect.objectContaining({ storageAccess: 'private' }));
});
