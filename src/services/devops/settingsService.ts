import { apiService } from '../api';
import {
  SettingDefinition,
  SettingsValuesResponse,
  SettingsHostValuesResponse,
  SettingsSyncResult,
  SettingValueRow,
} from '../../interfaces/Settings';

/** Response echo of a single-value write (models.SettingValueResponse). */
export type SettingWriteEcho = SettingValueRow;

/** Encode a path segment (setting key / host id) for URL safety. */
const enc = (segment: string): string => encodeURIComponent(segment);

/**
 * Settings Service - Handles centralized configuration operations
 * (catalog/orchestrator, hosts-global and per-host tiers)
 *
 * Mirrors the devops-service settings domain:
 * - Self console:     GET /settings/definitions, GET/PUT/DELETE /settings/values
 *   (PUT/DELETE hit the host persona's LOCAL layer — host nodes only)
 * - Orchestrator console: PUT/DELETE /orchestrator/settings/values/{key}
 *   (optional ?node=<machine-id> addresses one replica's own layer),
 *   /orchestrator/hosts/settings/values/{key} (hosts-global tier),
 *   /orchestrator/hosts/{hostId}/settings/values[/{key}] (per-host tier),
 *   POST /orchestrator/settings/sync (manual fan-out push)
 */
class SettingsService {
  /**
   * Get the curated settings catalog (static metadata per key).
   *
   * @param hostname - The hostname identifier for the target server
   * @returns Array of catalogued definitions
   * @throws ApiError (503 when the settings domain is inert on this node)
   */
  async getDefinitions(hostname: string): Promise<SettingDefinition[]> {
    try {
      const response = await apiService.get<{ definitions?: SettingDefinition[] | null }>(
        hostname,
        '/api/v1/settings/definitions',
        { errorPrefix: 'Failed to get settings definitions' }
      );

      return response?.definitions ?? [];
    } catch (error) {
      console.error('Failed to get settings definitions:', error);
      throw error;
    }
  }

  /**
   * Get this node's settings state: stored overrides, effective view,
   * drift rows (orchestrator) and the node posture block.
   *
   * @param hostname - The hostname identifier for the target server
   * @returns The settings state for the connected node
   * @throws ApiError (503 when the settings domain is inert on this node)
   */
  async getValues(hostname: string): Promise<SettingsValuesResponse> {
    try {
      const response = await apiService.get<Partial<SettingsValuesResponse>>(
        hostname,
        '/api/v1/settings/values',
        { errorPrefix: 'Failed to get settings values' }
      );

      return {
        values: response?.values ?? [],
        effective: response?.effective ?? [],
        sync: response?.sync ?? [],
        node: response?.node ?? { managed: false, revision: 0 },
      };
    } catch (error) {
      console.error('Failed to get settings values:', error);
      throw error;
    }
  }

  /**
   * Write the host's LOCAL layer (host nodes only). Orchestrator-managed
   * keys keep winning over it (marked shadowed_by).
   *
   * @param hostname - The hostname identifier for the target server
   * @param key - Catalogued setting key
   * @param value - Override value (always a string on the wire)
   * @throws ApiError
   */
  async setLocalValue(hostname: string, key: string, value: string): Promise<SettingWriteEcho> {
    return apiService.put<SettingWriteEcho>(
      hostname,
      `/api/v1/settings/values/${enc(key)}`,
      { value },
      { errorPrefix: `Failed to set local setting ${key}` }
    );
  }

  /**
   * Drop the host's LOCAL override (the next layer answers again).
   * Rejects with 404 when no local override was stored.
   *
   * @param hostname - The hostname identifier for the target server
   * @param key - Catalogued setting key
   * @throws ApiError
   */
  async deleteLocalValue(hostname: string, key: string): Promise<void> {
    await apiService.delete(
      hostname,
      `/api/v1/settings/values/${enc(key)}`,
      { errorPrefix: `Failed to remove local setting ${key}` }
    );
  }

  /**
   * Write a value on the orchestrator node (scope "orchestrator", or the
   * per-replica layer "node:<node>" when node is given). Applied live.
   *
   * @param hostname - The hostname identifier for the target server
   * @param key - Catalogued setting key
   * @param value - Override value
   * @param node - Optional machine id of the replica to address (?node=)
   * @throws ApiError
   */
  async setOrchestratorValue(hostname: string, key: string, value: string, node?: string): Promise<SettingWriteEcho> {
    return apiService.put<SettingWriteEcho>(
      hostname,
      `/api/v1/orchestrator/settings/values/${enc(key)}${nodeQuery(node)}`,
      { value },
      { errorPrefix: `Failed to set orchestrator setting ${key}` }
    );
  }

  /**
   * Drop the orchestrator's own override (env, config file or catalog
   * default take over again). Accepts the same ?node= addressing as the write.
   *
   * @param hostname - The hostname identifier for the target server
   * @param key - Catalogued setting key
   * @param node - Optional machine id of the replica to address (?node=)
   * @throws ApiError
   */
  async deleteOrchestratorValue(hostname: string, key: string, node?: string): Promise<void> {
    await apiService.delete(
      hostname,
      `/api/v1/orchestrator/settings/values/${enc(key)}${nodeQuery(node)}`,
      { errorPrefix: `Failed to remove orchestrator setting ${key}` }
    );
  }

  /**
   * Write a hosts-global value (the tier every per-host override wins over).
   * Applied by the sync engine on its next push.
   *
   * @param hostname - The hostname identifier for the target server
   * @param key - Catalogued setting key
   * @param value - Override value
   * @throws ApiError
   */
  async setHostsGlobalValue(hostname: string, key: string, value: string): Promise<SettingWriteEcho> {
    return apiService.put<SettingWriteEcho>(
      hostname,
      `/api/v1/orchestrator/hosts/settings/values/${enc(key)}`,
      { value },
      { errorPrefix: `Failed to set hosts-global setting ${key}` }
    );
  }

  /**
   * Drop the hosts-global override (hosts fall back to the catalog default
   * unless a per-host override exists).
   *
   * @param hostname - The hostname identifier for the target server
   * @param key - Catalogued setting key
   * @throws ApiError
   */
  async deleteHostsGlobalValue(hostname: string, key: string): Promise<void> {
    await apiService.delete(
      hostname,
      `/api/v1/orchestrator/hosts/settings/values/${enc(key)}`,
      { errorPrefix: `Failed to remove hosts-global setting ${key}` }
    );
  }

  /**
   * Write a per-host override (wins over the hosts-global tier). Applied by
   * the sync engine on its next push.
   *
   * @param hostname - The hostname identifier for the target server
   * @param hostId - Host ID
   * @param key - Catalogued setting key
   * @param value - Override value
   * @throws ApiError
   */
  async setHostValue(hostname: string, hostId: string, key: string, value: string): Promise<SettingWriteEcho> {
    return apiService.put<SettingWriteEcho>(
      hostname,
      `/api/v1/orchestrator/hosts/${enc(hostId)}/settings/values/${enc(key)}`,
      { value },
      { errorPrefix: `Failed to set setting ${key} on host ${hostId}` }
    );
  }

  /**
   * Drop the per-host override (the hosts-global tier takes over).
   *
   * @param hostname - The hostname identifier for the target server
   * @param hostId - Host ID
   * @param key - Catalogued setting key
   * @throws ApiError
   */
  async deleteHostValue(hostname: string, hostId: string, key: string): Promise<void> {
    await apiService.delete(
      hostname,
      `/api/v1/orchestrator/hosts/${enc(hostId)}/settings/values/${enc(key)}`,
      { errorPrefix: `Failed to remove setting ${key} on host ${hostId}` }
    );
  }

  /**
   * Get what the given host will hold after the next successful sync
   * (hosts-global plus per-host overrides, host wins) with its drift state.
   *
   * @param hostname - The hostname identifier for the target server
   * @param hostId - Host ID
   * @throws ApiError
   */
  async getHostValues(hostname: string, hostId: string): Promise<SettingsHostValuesResponse> {
    try {
      const response = await apiService.get<Partial<SettingsHostValuesResponse>>(
        hostname,
        `/api/v1/orchestrator/hosts/${enc(hostId)}/settings/values`,
        { errorPrefix: `Failed to get settings for host ${hostId}` }
      );

      return {
        host_id: response?.host_id ?? hostId,
        host_name: response?.host_name,
        bundle: response?.bundle ?? {},
        effective: response?.effective ?? [],
        revision: response?.revision ?? 0,
        content_hash: response?.content_hash ?? '',
        status: response?.status ?? 'never',
        last_error: response?.last_error,
        last_synced_at: response?.last_synced_at,
      };
    } catch (error) {
      console.error(`Failed to get settings for host ${hostId}:`, error);
      throw error;
    }
  }

  /**
   * Immediately push the current managed bundles to all hosts or to a single
   * host. Idempotent: hosts already holding the current bundle answer unchanged.
   *
   * @param hostname - The hostname identifier for the target server
   * @param target - "all" (default) or "host:<hostId>"
   * @returns Per-host sync outcomes
   * @throws ApiError
   */
  async sync(hostname: string, target?: string): Promise<SettingsSyncResult[]> {
    try {
      const response = await apiService.post<SettingsSyncResult[]>(
        hostname,
        '/api/v1/orchestrator/settings/sync',
        { target: target ?? 'all' },
        { errorPrefix: 'Failed to sync settings' }
      );

      return response ?? [];
    } catch (error) {
      console.error('Failed to sync settings:', error);
      throw error;
    }
  }
}

/** Builds the optional ?node=<machine-id> query suffix. */
function nodeQuery(node?: string): string {
  const trimmed = node?.trim();
  return trimmed ? `?node=${encodeURIComponent(trimmed)}` : '';
}

// Export singleton instance
export const settingsService = new SettingsService();
export default settingsService;
