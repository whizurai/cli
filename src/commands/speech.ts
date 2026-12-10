/**
 * whizzy speech — register a recording so cloned speech can name it.
 *
 * Usage:
 *   whizzy speech register-reference <wav> --name <label> [--json]
 *
 * Speaking a line is the `speech:synthesize` capability (`whizzy run`); this is
 * the step before it for the engines that read a recording: a voice to clone
 * (qwen3-tts, chatterbox) or, for voice conversion (chatterbox-vc), the voice
 * to speak in and the performance to re-voice.
 * Talks to the platform through @whizurai/sdk-js (`client.speech`).
 */

import fs from 'fs';
import path from 'path';
import { Command } from 'commander';
import chalk from 'chalk';
import { WhizuraiClient } from '@whizurai/sdk-js';
import type { SpeechReference } from '@whizurai/sdk-js';
import { AuthManager } from '../auth';

export function formatReference(r: SpeechReference): string {
  return [
    `${r.artifactId}  ${(r.durationMs / 1000).toFixed(1)} s  ${r.sampleRate} Hz  ${r.sizeBytes} bytes`,
    r.created ? '  registered' : '  already registered: the same recording, the same artifact',
    '  send it as referenceAudioArtifactId (a voice), or as performanceAudioArtifactId (a performance for chatterbox-vc)',
  ].join('\n');
}

/** Reads the file and registers it. The label defaults to the file's name. */
export async function registerPath(client: Pick<WhizuraiClient, 'speech'>, file: string, name?: string): Promise<SpeechReference> {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`${file}: no such file`);
  return client.speech.registerReference({ data: fs.readFileSync(file), name: name?.trim() || path.basename(file) });
}

function makeClient(authManager: AuthManager): WhizuraiClient {
  const config = authManager.getConfig();
  if (!config.apiKey) throw new Error('No API key. Run `whizzy auth set-key <key>` or set WHIZ_API_KEY.');
  return new WhizuraiClient({ apiKey: config.apiKey, baseUrl: config.baseUrl });
}

function fail(err: unknown): never {
  const e = err as { message?: string; code?: string };
  console.error(chalk.red('Error:'), e?.code ? `${e.code}: ${e.message}` : e?.message ?? String(err));
  process.exit(1);
}

export function makeSpeechCommand(authManager: AuthManager): Command {
  const cmd = new Command('speech').description('Register a recording as a speech reference');

  cmd
    .command('register-reference <wav>')
    .description('Register a PCM mono WAV (1 to 60 s, at most 16 MB); prints the artifact id to clone a voice from, or to re-voice as a performance')
    .option('--name <label>', 'A label for the recording (default: the file name)')
    .option('--json', 'Output raw JSON')
    .action(async (wav: string, opts: { name?: string; json?: boolean }) => {
      try {
        const reference = await registerPath(makeClient(authManager), wav, opts.name);
        console.log(opts.json ? JSON.stringify({ reference }, null, 2) : formatReference(reference));
      } catch (err) {
        fail(err);
      }
    });

  return cmd;
}
