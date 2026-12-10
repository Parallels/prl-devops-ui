import { describe, expect, it, vi, beforeEach } from 'vitest';
import { devicesService } from './devicesService';
import { apiService } from '../api';
import { authService } from '../authService';
import { trackOperation } from '../analytics/trackEvent';
import { AnalyticsEvent } from '../analytics/events';

vi.mock('../api', () => ({
  apiService: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock('../authService', () => ({
  authService: { currentHostname: 'test-host' },
}));

vi.mock('../analytics/trackEvent', () => ({
  trackOperation: vi.fn(
    (_success: unknown, _failure: unknown, _props: unknown, op: () => Promise<unknown>) => op(),
  ),
}));

const mockedGet = vi.mocked(apiService.get);
const mockedPost = vi.mocked(apiService.post);
const mockedPatch = vi.mocked(apiService.patch);
const mockedDelete = vi.mocked(apiService.delete);
const mockedTrack = vi.mocked(trackOperation);

beforeEach(() => {
  vi.clearAllMocks();
  (authService as { currentHostname?: string }).currentHostname = 'test-host';
});

describe('devicesService — routing', () => {
  it('lists devices on the host v2 route', async () => {
    mockedGet.mockResolvedValue({ devices: [], boot_order: 'hdd0', vm_state: 'running' });
    const list = await devicesService.listDevices(undefined, 'vm-1');
    expect(mockedGet).toHaveBeenCalledWith('test-host', '/api/v2/machines/vm-1/devices', {
      errorPrefix: 'Failed to get devices',
    });
    expect(list.boot_order).toBe('hdd0');
  });

  it('lists devices on the orchestrator v2 route', async () => {
    mockedGet.mockResolvedValue({ devices: [] });
    await devicesService.listDevices('other-host', 'vm-1', true);
    expect(mockedGet).toHaveBeenCalledWith(
      'other-host',
      '/api/v2/orchestrator/machines/vm-1/devices',
      expect.objectContaining({ errorPrefix: 'Failed to get devices' }),
    );
  });

  it('defaults to an empty list when the response is empty', async () => {
    mockedGet.mockResolvedValue(undefined as never);
    const list = await devicesService.listDevices(undefined, 'vm-1');
    expect(list.devices).toEqual([]);
  });

  it('url-encodes vm ids and device names', async () => {
    mockedGet.mockResolvedValue({} as never);
    await devicesService.getDevice(undefined, 'My VM/1', 'hdd1');
    expect(mockedGet).toHaveBeenCalledWith(
      'test-host',
      '/api/v2/machines/My%20VM%2F1/devices/hdd1',
      expect.anything(),
    );
  });

  it('throws without a hostname and without an active session', async () => {
    (authService as { currentHostname?: string }).currentHostname = undefined;
    await expect(devicesService.listDevices(undefined, 'vm-1')).rejects.toThrow(/hostname/i);
  });
});

describe('devicesService — mutations', () => {
  it('posts the add request and tracks the add event with the device type', async () => {
    const request = { type: 'hdd' as const, hdd: { size_mb: 128 } };
    mockedPost.mockResolvedValue({
      operation: 'add',
      vm_id: 'vm-1',
      vm_state: 'stopped',
      requires_restart: false,
    });

    const response = await devicesService.addDevice(undefined, 'vm-1', request);

    expect(mockedPost).toHaveBeenCalledWith(
      'test-host',
      '/api/v2/machines/vm-1/devices',
      request,
      expect.objectContaining({ errorPrefix: 'Failed to add device' }),
    );
    expect(response.operation).toBe('add');
    expect(mockedTrack).toHaveBeenCalledWith(
      AnalyticsEvent.VM_DEVICE_ADDED,
      AnalyticsEvent.VM_DEVICE_ADD_FAILED,
      { device_type: 'hdd' },
      expect.any(Function),
    );
  });

  it('patches the named device and tracks the update event with the name-derived type', async () => {
    mockedPatch.mockResolvedValue({ operation: 'set', vm_id: 'vm-1', vm_state: 'stopped', requires_restart: false });
    await devicesService.patchDevice(undefined, 'vm-1', 'net0', { enabled: false });
    expect(mockedPatch).toHaveBeenCalledWith(
      'test-host',
      '/api/v2/machines/vm-1/devices/net0',
      { enabled: false },
      expect.objectContaining({ errorPrefix: 'Failed to update device net0' }),
    );
    expect(mockedTrack).toHaveBeenCalledWith(
      AnalyticsEvent.VM_DEVICE_UPDATED,
      AnalyticsEvent.VM_DEVICE_UPDATE_FAILED,
      { device_type: 'net' },
      expect.any(Function),
    );
  });

  it('removes without a query string when image mode is default', async () => {
    mockedDelete.mockResolvedValue({ operation: 'remove', vm_id: 'vm-1', vm_state: 'stopped', requires_restart: false });
    await devicesService.removeDevice(undefined, 'vm-1', 'cdrom0');
    expect(mockedDelete).toHaveBeenCalledWith(
      'test-host',
      '/api/v2/machines/vm-1/devices/cdrom0',
      expect.objectContaining({ errorPrefix: 'Failed to remove device cdrom0' }),
    );
    expect(mockedTrack).toHaveBeenCalledWith(
      AnalyticsEvent.VM_DEVICE_REMOVED,
      AnalyticsEvent.VM_DEVICE_REMOVE_FAILED,
      { device_type: 'cdrom', image_mode: 'detach' },
      expect.any(Function),
    );
  });

  it('removes with image modes and confirm in the query string', async () => {
    mockedDelete.mockResolvedValue({ operation: 'remove', vm_id: 'vm-1', vm_state: 'stopped', requires_restart: false });
    await devicesService.removeDevice(undefined, 'vm-1', 'hdd2', { image: 'destroy' });
    expect(mockedDelete).toHaveBeenCalledWith(
      'test-host',
      '/api/v2/machines/vm-1/devices/hdd2?image=destroy',
      expect.anything(),
    );

    await devicesService.removeDevice(undefined, 'vm-1', 'hdd2', { image: 'destroy_force', confirm: 'hdd2' });
    expect(mockedDelete).toHaveBeenLastCalledWith(
      'test-host',
      '/api/v2/machines/vm-1/devices/hdd2?image=destroy_force&confirm=hdd2',
      expect.anything(),
    );
    expect(mockedTrack).toHaveBeenLastCalledWith(
      AnalyticsEvent.VM_DEVICE_REMOVED,
      AnalyticsEvent.VM_DEVICE_REMOVE_FAILED,
      { device_type: 'hdd', image_mode: 'destroy_force' },
      expect.any(Function),
    );
  });

  it('posts to the connect and disconnect sub-resources', async () => {
    mockedPost.mockResolvedValue({ operation: 'connect', vm_id: 'vm-1', vm_state: 'running', requires_restart: false });
    await devicesService.connectDevice(undefined, 'vm-1', 'cdrom0');
    expect(mockedPost).toHaveBeenCalledWith(
      'test-host',
      '/api/v2/machines/vm-1/devices/cdrom0/connect',
      undefined,
      expect.anything(),
    );
    expect(mockedTrack).toHaveBeenLastCalledWith(
      AnalyticsEvent.VM_DEVICE_CONNECTED,
      AnalyticsEvent.VM_DEVICE_CONNECT_FAILED,
      { device_type: 'cdrom' },
      expect.any(Function),
    );

    await devicesService.disconnectDevice(undefined, 'vm-1', 'serial0', true);
    expect(mockedPost).toHaveBeenLastCalledWith(
      'test-host',
      '/api/v2/orchestrator/machines/vm-1/devices/serial0/disconnect',
      undefined,
      expect.anything(),
    );
    expect(mockedTrack).toHaveBeenLastCalledWith(
      AnalyticsEvent.VM_DEVICE_DISCONNECTED,
      AnalyticsEvent.VM_DEVICE_DISCONNECT_FAILED,
      { device_type: 'serial' },
      expect.any(Function),
    );
  });
});
