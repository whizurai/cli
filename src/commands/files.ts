/**
 * whizzy files — upload a run's input files and download result files by id.
 *
 * Usage:
 *   whizzy files upload <path...> [--content-type t] [--json]
 *   whizzy files get <id> [--json]
 *   whizzy files download <id> [-o path] [--force]
 *
 * Talks to the platform through @whizurai/sdk-js (`client.files`).
 */

import fs from 'fs';
import path from 'path';
import { Command } from 'commander';
import chalk from 'chalk';
import { WhizuraiClient } from '@whizurai/sdk-js';
import type { StoredFile } from '@whizurai/sdk-js';
import { AuthManager } from '../auth';

const TYPES: Record<string, string> = {
  '.csv': 'text/csv', '.txt': 'text/plain', '.md': 'text/markdown', '.json': 'application/json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.gif': 'image/gif',
  '.pdf': 'application/pdf', '.zip': 'application/zip',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.flac': 'audio/flac', '.aiff': 'audio/aiff',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime',
};

export function contentTypeOf(file: string): string {
  return TYPES[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
}

export function formatFile(f: StoredFile): string {
  return [`${f.id}  ${f.filename ?? '-'}  ${f.contentType ?? '-'}  ${f.sizeBytes ?? '-'} bytes`, ...(f.url ? [`  ${f.url}`] : [])].join('\n');
}

export async function uploadPath(client: Pick<WhizuraiClient, 'files'>, file: string, contentType?: string, storageAccess?: 'private'): Promise<StoredFile> {
  return client.files.upload({ data: fs.readFileSync(file), filename: path.basename(file), contentType: contentType ?? contentTypeOf(file), storageAccess });
}

/**
 * `key=path` → uploads the file and gives the run its URL. A key given more
 * than once is a list, in the order given (a form's several-files field).
 * Every path is checked before the first upload.
 */
export async function uploadInputs(client: Pick<WhizuraiClient, 'files'>, pairs: string[]): Promise<Record<string, unknown>> {
  const parsed = pairs.map((pair) => {
    const eq = pair.indexOf('=');
    if (eq <= 0 || eq === pair.length - 1) throw new Error(`--file expects key=path, got "${pair}"`);
    const file = pair.slice(eq + 1);
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) throw new Error(`--file ${pair}: no such file`);
    return { key: pair.slice(0, eq), file };
  });
  const out: Record<string, unknown> = {};
  for (const { key, file } of parsed) {
    const stored = await uploadPath(client, file);
    const value = stored.url ?? stored.id;
    out[key] = key in out ? [...(Array.isArray(out[key]) ? (out[key] as unknown[]) : [out[key]]), value] : value;
  }
  return out;
}

/** Where a download goes. The server's name is reduced to its last part, so it cannot leave the folder. */
export function downloadTarget(stored: Pick<StoredFile, 'id' | 'filename'>, output?: string): string {
  const name = path.basename((stored.filename ?? '').replace(/\\/g, '/')) || stored.id;
  if (!output) return name;
  return fs.existsSync(output) && fs.statSync(output).isDirectory() ? path.join(output, name) : output;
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

export function makeFilesCommand(authManager: AuthManager): Command {
  const cmd = new Command('files').description('Upload input files and download result files');

  cmd
    .command('upload <paths...>')
    .description('Upload files (at most 50 MB each); prints an id and URL to use as an input')
    .option('--content-type <type>', 'MIME type (default: from the extension)')
    .option('--private', 'Require verified private storage')
    .option('--json', 'Output raw JSON')
    .action(async (paths: string[], opts: { contentType?: string; json?: boolean; private?: boolean }) => {
      try {
        const client = makeClient(authManager);
        const files: StoredFile[] = [];
        for (const file of paths) files.push(await uploadPath(client, file, opts.contentType, opts.private ? 'private' : undefined));
        console.log(opts.json ? JSON.stringify({ files }, null, 2) : files.map(formatFile).join('\n'));
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('privacy')
    .description('Verify private processing storage for your application')
    .option('--json', 'Output raw JSON')
    .action(async () => {
      try { console.log(JSON.stringify(await makeClient(authManager).files.privacy(), null, 2)); }
      catch (err) { fail(err); }
    });

  cmd
    .command('get <id>')
    .description("Show a file's name, type and size")
    .option('--json', 'Output raw JSON')
    .action(async (id: string, opts: { json?: boolean }) => {
      try {
        const file = await makeClient(authManager).files.get(id);
        console.log(opts.json ? JSON.stringify({ file }, null, 2) : formatFile(file));
      } catch (err) {
        fail(err);
      }
    });

  cmd
    .command('download <id>')
    .description('Save a file')
    .option('-o, --output <path>', 'File or folder to save to (default: its own name, here)')
    .option('--force', 'Replace a file that already exists')
    .action(async (id: string, opts: { output?: string; force?: boolean }) => {
      try {
        const client = makeClient(authManager);
        const target = downloadTarget(await client.files.get(id), opts.output);
        if (fs.existsSync(target) && !opts.force) throw new Error(`${target} already exists. Use --force to replace it.`);
        const bytes = Buffer.from(await client.files.download(id));
        fs.writeFileSync(target, bytes);
        console.log(`${target} (${bytes.length} bytes)`);
      } catch (err) {
        fail(err);
      }
    });

  return cmd;
}
