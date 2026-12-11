import { describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { isSettingsUnavailableError, markSettingsUnavailable, useSettingsAvailable } from './useSettingsAvailable';

vi.mock('@/services/devops', () => ({
  devopsService: {
    settings: {
      getDefinitions: vi.fn(),
    },
  },
}));

import { devopsService } from '@/services/devops';

const mockedGetDefinitions = vi.mocked(devopsService.settings.getDefinitions);

describe('isSettingsUnavailableError', () => {
  it('treats 404 (routes not registered) as not served', () => {
    expect(isSettingsUnavailableError({ statusCode: 404, message: 'resource not found' })).toBe(true);
  });

  it('treats the backend’s int `code` as not served (real not-found format)', () => {
    // The server's not-found body is {"message":"...","code":404} with no statusCode.
    expect(isSettingsUnavailableError({ message: 'resource /api/v1/settings/definitions not found', code: 404 })).toBe(true);
    expect(isSettingsUnavailableError({ message: 'resource /api/v1/settings/values not found', code: 503 })).toBe(true);
    expect(isSettingsUnavailableError({ message: 'boom', code: '404' })).toBe(true);
  });

  it('does not treat unrelated int codes as not served', () => {
    expect(isSettingsUnavailableError({ statusCode: 500, code: 404 })).toBe(false);
    expect(isSettingsUnavailableError({ message: 'bad request', code: 400 })).toBe(false);
  });

  it('treats 503 (settings domain inert) as not served', () => {
    expect(isSettingsUnavailableError({ statusCode: 503 })).toBe(true);
  });

  it('does not treat other failures as not served', () => {
    expect(isSettingsUnavailableError({ statusCode: 500 })).toBe(false);
    expect(isSettingsUnavailableError({ statusCode: 403 })).toBe(false);
    expect(isSettingsUnavailableError(new Error('network'))).toBe(false);
    expect(isSettingsUnavailableError(null)).toBe(false);
    expect(isSettingsUnavailableError(undefined)).toBe(false);
  });
});

describe('useSettingsAvailable', () => {
  it('probes and reports available', async () => {
    mockedGetDefinitions.mockResolvedValue([]);

    const { result } = renderHook(() => useSettingsAvailable('node-up'));

    expect(result.current).toBe('unknown');
    await waitFor(() => expect(result.current).toBe('available'));
    expect(mockedGetDefinitions).toHaveBeenCalledWith('node-up');
  });

  it('reports unavailable on 404', async () => {
    mockedGetDefinitions.mockRejectedValue({ statusCode: 404, message: 'resource /api/v1/settings/definitions not found' });

    const { result } = renderHook(() => useSettingsAvailable('node-old-build'));

    await waitFor(() => expect(result.current).toBe('unavailable'));
  });

  it('reports unavailable on 503', async () => {
    mockedGetDefinitions.mockRejectedValue({ statusCode: 503, message: 'settings service is not available' });

    const { result } = renderHook(() => useSettingsAvailable('node-json-db'));

    await waitFor(() => expect(result.current).toBe('unavailable'));
  });

  it('keeps the item visible on transient errors', async () => {
    mockedGetDefinitions.mockRejectedValue({ statusCode: 500, message: 'boom' });

    const { result } = renderHook(() => useSettingsAvailable('node-flaky'));

    await waitFor(() => expect(result.current).toBe('available'));
  });

  it('serves the cached verdict without re-probing', async () => {
    mockedGetDefinitions.mockResolvedValue([]);

    const first = renderHook(() => useSettingsAvailable('node-cached'));
    await waitFor(() => expect(first.result.current).toBe('available'));

    mockedGetDefinitions.mockClear();
    const second = renderHook(() => useSettingsAvailable('node-cached'));
    expect(second.result.current).toBe('available');
    expect(mockedGetDefinitions).not.toHaveBeenCalled();
  });

  it('does not probe when disabled', async () => {
    const { result } = renderHook(() => useSettingsAvailable('node-disabled', false));

    expect(result.current).toBe('unknown');
    expect(mockedGetDefinitions).not.toHaveBeenCalledWith('node-disabled');
  });

  it('flips to unavailable when live traffic marks the node', async () => {
    mockedGetDefinitions.mockResolvedValue([]);

    const { result } = renderHook(() => useSettingsAvailable('node-marked'));
    await waitFor(() => expect(result.current).toBe('available'));

    markSettingsUnavailable('node-marked');
    await waitFor(() => expect(result.current).toBe('unavailable'));
  });
});
