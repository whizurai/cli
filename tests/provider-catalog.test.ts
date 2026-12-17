/**
 * whizzy models provider-catalog: rendering and flag handling.
 */

import { formatProviderCatalog, formatProviderPrice } from '../src/commands/provider-catalog';
import { makeModelsCommand } from '../src/commands/models';
import { ApiClient } from '../src/core/api-client';
import type { AuthManager } from '../src/auth';
import type { ProviderCatalog } from '../src/core/types';

const catalog: ProviderCatalog = {
  version: 1,
  useCases: ['talking-picture', 'image-to-video', 'text-to-video', 'text-to-image', 'image-edit'],
  useCase: 'talking-picture',
  models: [
    {
      id: 'kieai/bytedance/omnihuman-1-5',
      host: 'kieai',
      model: 'bytedance/omnihuman-1-5',
      modality: 'video',
      status: 'candidate',
      useCases: ['talking-picture'],
      modes: [
        {
          mode: 'default',
          useCases: ['talking-picture'],
          fields: { image: 'image_url', audio: 'audio_url' },
          prices: [{ usd: 0.14, unit: 'second', label: '720p' }],
        },
      ],
    },
    {
      id: 'wivy/nova-v2',
      host: 'wivy',
      model: 'nova-v2',
      status: 'validated',
      useCases: ['talking-picture'],
      modes: [{ mode: 'default', useCases: ['talking-picture'], fields: {}, prices: [] }],
    },
  ],
};

describe('formatProviderCatalog', () => {
  it('lists each model with status, modality, use cases and prices', () => {
    const out = formatProviderCatalog(catalog);
    expect(out).toContain('Provider catalogue: talking-picture (2 models)');
    expect(out).toMatch(/kieai\/bytedance\/omnihuman-1-5\s+candidate\s+video\s+talking-picture\s+720p \$0\.14\/second/);
    expect(out).toMatch(/wivy\/nova-v2\s+validated\s+talking-picture\s+unpriced/);
  });

  it('says so when nothing matches', () => {
    expect(formatProviderCatalog({ version: 1, useCases: [], models: [] })).toContain('(no models)');
  });
});

describe('formatProviderPrice', () => {
  it('prints the label, then $ per unit', () => {
    expect(formatProviderPrice({ usd: 0.04, unit: 'image', label: '' })).toBe('$0.04/image');
    expect(formatProviderPrice({ usd: 0.5, unit: 'video', label: '5s 1080p' })).toBe('5s 1080p $0.5/video');
  });
});

describe('whizzy models provider-catalog', () => {
  const auth = { getConfig: () => ({ apiKey: 'test', baseUrl: 'http://localhost' }) } as unknown as AuthManager;
  let get: jest.SpyInstance;
  let log: jest.SpyInstance;

  beforeEach(() => {
    get = jest.spyOn(ApiClient.prototype, 'getProviderCatalog').mockResolvedValue(catalog);
    // tests/setup.js already makes console.log a jest.fn, so spyOn returns it: clear its calls.
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    log.mockClear();
  });
  afterEach(() => jest.restoreAllMocks());

  it('passes --use-case, --host and --status and prints JSON with --json', async () => {
    await makeModelsCommand(auth).parseAsync(
      ['provider-catalog', '--use-case', 'talking-picture', '--host', 'kieai', '--status', 'candidate', '--json'],
      { from: 'user' },
    );
    expect(get).toHaveBeenCalledWith({ useCase: 'talking-picture', host: 'kieai', status: 'candidate' });
    expect(JSON.parse(log.mock.calls[0][0])).toEqual(catalog);
  });

  it('prints the table without --json', async () => {
    await makeModelsCommand(auth).parseAsync(['provider-catalog'], { from: 'user' });
    expect(get).toHaveBeenCalledWith({ useCase: undefined, host: undefined, status: undefined });
    expect(log.mock.calls[0][0]).toContain('Provider catalogue');
  });
});
