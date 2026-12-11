import { describe, expect, it, vi, beforeEach } from 'vitest';

// Mock authService so no real network/cache is touched; only api.ts internals are exercised.
vi.mock('./authService', () => ({
  authService: {
    getAccessToken: vi.fn().mockResolvedValue('token'),
    getHostUrl: vi.fn().mockResolvedValue('http://localhost:5080'),
  },
}));

import { apiService } from './api';

const jsonResponse = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

describe('ApiService error handling', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('surfaces the HTTP status and code for a 404 body with a numeric `code`', async () => {
    // The backend's own not-found format: {"message":"resource ... not found","code":404}
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(404, { message: 'resource /api/v1/settings/definitions not found', code: 404 }),
    );

    await expect(apiService.get('node', '/api/v1/settings/definitions')).rejects.toMatchObject({
      message: 'resource /api/v1/settings/definitions not found',
      statusCode: 404,
    });

    fetchSpy.mockRestore();
  });

  it('keeps the HTTP status even when the body is a bare message with a numeric code', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      jsonResponse(503, { message: 'settings service is not available', code: 503 }),
    );

    await expect(apiService.get('node', '/api/v1/settings/values')).rejects.toMatchObject({
      statusCode: 503,
    });

    fetchSpy.mockRestore();
  });

  it('survives an error body that carries no status at all (non-JSON fallback keeps the HTTP status)', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('gateway timeout', { status: 504, headers: { 'Content-Type': 'text/plain' } }),
    );

    await expect(apiService.get('node', '/api/v1/settings/values')).rejects.toMatchObject({
      statusCode: 504,
    });

    fetchSpy.mockRestore();
  });
});
