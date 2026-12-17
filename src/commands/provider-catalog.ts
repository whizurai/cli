/**
 * whizzy models provider-catalog — every kie.ai and Wivy model WhizAI synced
 * from the providers' own lists, with use cases, status and prices.
 *
 * Usage:
 *   whizzy models provider-catalog                              # runnable models (candidate, validated)
 *   whizzy models provider-catalog --use-case talking-picture   # one use case
 *   whizzy models provider-catalog --host wivy --status validated
 *   whizzy models provider-catalog --json                       # raw GET /v1/model-router/provider-catalog
 */

import { Command } from 'commander';
import chalk from 'chalk';
import { ApiClient } from '../core/api-client';
import { AuthManager } from '../auth';
import {
  PROVIDER_CATALOG_HOSTS,
  PROVIDER_CATALOG_STATUSES,
  PROVIDER_CATALOG_USE_CASES,
  type ProviderCatalog,
  type ProviderCatalogPrice,
  type ProviderCatalogQuery,
} from '../core/types';

/** "720p $0.14/second", "$0.04/image". */
export function formatProviderPrice(price: ProviderCatalogPrice): string {
  return `${price.label ? `${price.label} ` : ''}$${price.usd}/${price.unit}`;
}

/** Plain-text rendering of the provider catalogue (pure; tested). */
export function formatProviderCatalog(catalog: ProviderCatalog): string {
  const heading = catalog.useCase ? `Provider catalogue: ${catalog.useCase}` : 'Provider catalogue';
  const lines: string[] = [`${heading} (${catalog.models.length} models)`];
  if (catalog.models.length === 0) {
    lines.push('  (no models)');
    return lines.join('\n');
  }
  for (const m of catalog.models) {
    const prices = m.modes.flatMap((mode) => mode.prices).map(formatProviderPrice);
    lines.push(
      `  ${m.id.padEnd(44)} ${m.status.padEnd(10)} ${(m.modality ?? '').padEnd(6)} ` +
        `${m.useCases.join(',').padEnd(32)} ${prices.length ? prices.join('; ') : 'unpriced'}`,
    );
  }
  return lines.join('\n');
}

function checkChoice(flag: string, value: string | undefined, choices: readonly string[]): void {
  if (value && !choices.includes(value)) {
    console.error(chalk.red('Error:'), `${flag} must be one of ${choices.join(', ')}`);
    process.exit(1);
  }
}

export function makeProviderCatalogCommand(authManager: AuthManager): Command {
  return new Command('provider-catalog')
    .description('Show the provider catalogue: synced kie.ai and Wivy models with use cases, status and prices')
    .option('--use-case <useCase>', `Only one use case (${PROVIDER_CATALOG_USE_CASES.join(' | ')})`)
    .option('--host <host>', `Only one host (${PROVIDER_CATALOG_HOSTS.join(' | ')})`)
    .option('--status <status>', `Only one status (${PROVIDER_CATALOG_STATUSES.join(' | ')}); default: runnable models`)
    .option('--json', 'Output raw JSON')
    .action(async (_opts: unknown, cmd: Command) => {
      // `models` has its own --json, which commander gives to the parent; read both.
      const opts = cmd.optsWithGlobals<{ useCase?: string; host?: string; status?: string; json?: boolean }>();
      try {
        checkChoice('--use-case', opts.useCase, PROVIDER_CATALOG_USE_CASES);
        checkChoice('--host', opts.host, PROVIDER_CATALOG_HOSTS);
        checkChoice('--status', opts.status, PROVIDER_CATALOG_STATUSES);
        const config = authManager.getConfig();
        const client = new ApiClient({ apiKey: config.apiKey, baseUrl: config.baseUrl });
        const catalog = await client.getProviderCatalog({
          useCase: opts.useCase,
          host: opts.host,
          status: opts.status,
        } as ProviderCatalogQuery);
        if (opts.json) {
          console.log(JSON.stringify(catalog, null, 2));
          return;
        }
        console.log(formatProviderCatalog(catalog));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(chalk.red('Error:'), message);
        process.exit(1);
      }
    });
}
