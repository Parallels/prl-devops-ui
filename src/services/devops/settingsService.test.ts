import { describe, expect, it, vi, beforeEach } from 'vitest';
import { settingsService } from './settingsService';
import { apiService } from '../api';

vi.mock('../api', () => ({
  apiService: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('../authService', () => ({
  authService: { currentHostname: 'test-host' },
}));

const mockedGet = vi.mocked(apiService.get);
const mockedPost = vi.mocked(apiService.post);
const mockedPut = vi.mocked(apiService.put);
const mockedDelete = vi.mocked(apiService.delete);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('settingsService — self console', () => {
  it('lists catalogued definitions', async () => {
    mockedGet.mockResolvedValue({
      definitions: [{ key: 'LOG_LEVEL', type: 'string', default_value: 'info', description: '', applies_to: 'all', requires_restart: false }],
    });

    const defs = await settingsService.getDefinitions('host-1');

    expect(mockedGet).toHaveBeenCalledWith('host-1', '/api/v1/settings/definitions', {
      errorPrefix: 'Failed to get settings definitions',
    });
    expect(defs).toHaveLength(1);
    expect(defs[0].key).toBe('LOG_LEVEL');
  });

  it('defaults every collection to empty when the node answers with nothing', async () => {
    mockedGet.mockResolvedValue(undefined as never);

    const state = await settingsService.getValues('host-1');

    expect(state.values).toEqual([]);
    expect(state.effective).toEqual([]);
    expect(state.sync).toEqual([]);
    expect(state.node).toEqual({ managed: false, revision: 0 });
  });

  it('reads this node state from /settings/values', async () => {
    mockedGet.mockResolvedValue({
      values: [],
      effective: [{ key: 'LOG_LEVEL', type: 'string', default_value: 'info', description: '', applies_to: 'all', requires_restart: false, effective: 'debug', source: 'local_db' }],
      node: { managed: false, revision: 3 },
    });

    const state = await settingsService.getValues('host-1');

    expect(mockedGet).toHaveBeenCalledWith('host-1', '/api/v1/settings/values', expect.objectContaining({ errorPrefix: 'Failed to get settings values' }));
    expect(state.effective[0].source).toBe('local_db');
    expect(state.node.revision).toBe(3);
  });

  it('writes the local layer with a string-payload body', async () => {
    mockedPut.mockResolvedValue({ id: 'local:LOG_LEVEL', scope: 'local', key: 'LOG_LEVEL', value: 'debug', updated_by: 'admin', created_at: '', updated_at: '' });

    await settingsService.setLocalValue('host-1', 'LOG_LEVEL', 'debug');

    expect(mockedPut).toHaveBeenCalledWith(
      'host-1',
      '/api/v1/settings/values/LOG_LEVEL',
      { value: 'debug' },
      expect.objectContaining({ errorPrefix: 'Failed to set local setting LOG_LEVEL' }),
    );
  });

  it('removes a local override', async () => {
    mockedDelete.mockResolvedValue(undefined as never);

    await settingsService.deleteLocalValue('host-1', 'LOG_LEVEL');

    expect(mockedDelete).toHaveBeenCalledWith(
      'host-1',
      '/api/v1/settings/values/LOG_LEVEL',
      expect.objectContaining({ errorPrefix: 'Failed to remove local setting LOG_LEVEL' }),
    );
  });
});

describe('settingsService — orchestrator console', () => {
  it('writes the shared orchestrator layer without a node query', async () => {
    mockedPut.mockResolvedValue({} as never);

    await settingsService.setOrchestratorValue('orch-1', 'LOG_LEVEL', 'warn');

    expect(mockedPut).toHaveBeenCalledWith(
      'orch-1',
      '/api/v1/orchestrator/settings/values/LOG_LEVEL',
      { value: 'warn' },
      expect.anything(),
    );
  });

  it('addresses one replica through ?node= with an encoded machine id', async () => {
    mockedPut.mockResolvedValue({} as never);

    await settingsService.setOrchestratorValue('orch-1', 'ORCHESTRATOR_NODE_ID', 'replica-a', '6E2B F1C4-1B2A');

    expect(mockedPut).toHaveBeenCalledWith(
      'orch-1',
      '/api/v1/orchestrator/settings/values/ORCHESTRATOR_NODE_ID?node=6E2B%20F1C4-1B2A',
      { value: 'replica-a' },
      expect.anything(),
    );
  });

  it('omits the node query when the machine id is blank', async () => {
    mockedPut.mockResolvedValue({} as never);

    await settingsService.setOrchestratorValue('orch-1', 'LOG_LEVEL', 'warn', '   ');

    expect(mockedPut).toHaveBeenCalledWith('orch-1', '/api/v1/orchestrator/settings/values/LOG_LEVEL', expect.anything(), expect.anything());
  });

  it('deletes the orchestrator override with the same ?node= addressing', async () => {
    mockedDelete.mockResolvedValue(undefined as never);

    await settingsService.deleteOrchestratorValue('orch-1', 'LOG_LEVEL', 'mach-9');

    expect(mockedDelete).toHaveBeenCalledWith(
      'orch-1',
      '/api/v1/orchestrator/settings/values/LOG_LEVEL?node=mach-9',
      expect.anything(),
    );
  });

  it('writes and removes the hosts-global tier', async () => {
    mockedPut.mockResolvedValue({} as never);
    mockedDelete.mockResolvedValue(undefined as never);

    await settingsService.setHostsGlobalValue('orch-1', 'MAX_VMS_PER_HOST', '12');
    await settingsService.deleteHostsGlobalValue('orch-1', 'MAX_VMS_PER_HOST');

    expect(mockedPut).toHaveBeenCalledWith('orch-1', '/api/v1/orchestrator/hosts/settings/values/MAX_VMS_PER_HOST', { value: '12' }, expect.anything());
    expect(mockedDelete).toHaveBeenCalledWith('orch-1', '/api/v1/orchestrator/hosts/settings/values/MAX_VMS_PER_HOST', expect.anything());
  });

  it('writes, removes and reads per-host overrides with the encoded host id', async () => {
    mockedPut.mockResolvedValue({} as never);
    mockedDelete.mockResolvedValue(undefined as never);
    mockedGet.mockResolvedValue({ host_id: 'h/1', bundle: { LOG_LEVEL: 'debug' }, effective: [], revision: 7, content_hash: 'abc', status: 'pending' });

    await settingsService.setHostValue('orch-1', 'h/1', 'LOG_LEVEL', 'debug');
    await settingsService.deleteHostValue('orch-1', 'h/1', 'LOG_LEVEL');
    const hostValues = await settingsService.getHostValues('orch-1', 'h/1');

    expect(mockedPut).toHaveBeenCalledWith('orch-1', '/api/v1/orchestrator/hosts/h%2F1/settings/values/LOG_LEVEL', { value: 'debug' }, expect.anything());
    expect(mockedDelete).toHaveBeenCalledWith('orch-1', '/api/v1/orchestrator/hosts/h%2F1/settings/values/LOG_LEVEL', expect.anything());
    expect(mockedGet).toHaveBeenCalledWith('orch-1', '/api/v1/orchestrator/hosts/h%2F1/settings/values', expect.anything());
    expect(hostValues.bundle.LOG_LEVEL).toBe('debug');
    expect(hostValues.status).toBe('pending');
  });

  it('defaults the per-host read fields when the response is partial', async () => {
    mockedGet.mockResolvedValue(undefined as never);

    const hostValues = await settingsService.getHostValues('orch-1', 'h-1');

    expect(hostValues).toMatchObject({ host_id: 'h-1', bundle: {}, effective: [], revision: 0, content_hash: '', status: 'never' });
  });

  it('syncs all hosts by default and a single host when targeted', async () => {
    mockedPost.mockResolvedValue([{ host_id: 'h-1', status: 'synced', skipped: false, unchanged: false, revision: 4 }]);

    await settingsService.sync('orch-1');
    await settingsService.sync('orch-1', 'host:h-1');

    expect(mockedPost).toHaveBeenNthCalledWith(1, 'orch-1', '/api/v1/orchestrator/settings/sync', { target: 'all' }, expect.anything());
    expect(mockedPost).toHaveBeenNthCalledWith(2, 'orch-1', '/api/v1/orchestrator/settings/sync', { target: 'host:h-1' }, expect.anything());
  });

  it('surfaces the 503 error untouched when the settings domain is inert', async () => {
    mockedGet.mockRejectedValue({ message: 'settings service is not available', statusCode: 503 });

    await expect(settingsService.getValues('host-1')).rejects.toMatchObject({ statusCode: 503 });
  });
});
