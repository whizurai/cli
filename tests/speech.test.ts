/** whizzy speech over a mocked @whizurai/sdk-js client. */

import fs from 'fs';
import os from 'os';
import path from 'path';

const mockSpeech = { registerReference: jest.fn() };
jest.mock('@whizurai/sdk-js', () => ({
  WhizuraiClient: jest.fn().mockImplementation(() => ({ speech: mockSpeech })),
}));

import { formatReference, makeSpeechCommand } from '../src/commands/speech';
import type { AuthManager } from '../src/auth';

const auth = { getConfig: () => ({ apiKey: 'k', baseUrl: 'https://x' }) } as unknown as AuthManager;
const REFERENCE = { artifactId: 'art_1', sha256: 'a'.repeat(64), durationMs: 4000, sampleRate: 24000, sizeBytes: 5, created: true };
let dir: string;
let log: jest.SpyInstance;
let err: jest.SpyInstance;
let exit: jest.SpyInstance;

beforeEach(() => {
  jest.clearAllMocks();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whizzy-speech-'));
  log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
  err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  exit = jest.spyOn(process, 'exit').mockImplementation((() => { throw new Error('exit'); }) as never);
  mockSpeech.registerReference.mockResolvedValue(REFERENCE);
});
afterEach(() => {
  [log, err, exit].forEach((s) => s.mockRestore());
  fs.rmSync(dir, { recursive: true, force: true });
});
const run = (...args: string[]) => makeSpeechCommand(auth).parseAsync(['node', 'speech', ...args]);

it('registers the file under the given label, or its own name', async () => {
  const wav = path.join(dir, 'fefe.wav');
  fs.writeFileSync(wav, 'RIFF1');
  await run('register-reference', wav, '--name', 'FeFe, kept audition');
  await run('register-reference', wav);
  const calls = mockSpeech.registerReference.mock.calls.map(([p]) => [Buffer.from(p.data).toString(), p.name]);
  expect(calls).toEqual([['RIFF1', 'FeFe, kept audition'], ['RIFF1', 'fefe.wav']]);
  expect(log.mock.calls[0][0]).toContain('art_1  4.0 s  24000 Hz  5 bytes');
});

it('prints the reference as JSON, and says when the recording was already registered', async () => {
  const wav = path.join(dir, 'fefe.wav');
  fs.writeFileSync(wav, 'RIFF1');
  await run('register-reference', wav, '--json');
  expect(JSON.parse(log.mock.calls[0][0])).toEqual({ reference: REFERENCE });
  expect(formatReference({ ...REFERENCE, created: false })).toContain('already registered');
});

it('fails on a missing file without calling the platform', async () => {
  await expect(run('register-reference', path.join(dir, 'nope.wav'))).rejects.toThrow('exit');
  expect(mockSpeech.registerReference).not.toHaveBeenCalled();
  expect(err.mock.calls[0].join(' ')).toContain('no such file');
});
