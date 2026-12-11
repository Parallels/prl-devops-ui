/**
 * Settings API interfaces — mirror of the devops-service settings domain
 * (src/models/settings.go). Centralized configuration for the catalog/
 * orchestrator node, the hosts-global tier and individual remote hosts.
 *
 * Layer fields on SettingEffectiveEntry are nullable: null/absent means the
 * layer does not carry the key at all (vs. deliberately set to "").
 */

/** Type of a catalogued setting value. All values travel as strings. */
export type SettingValueType = 'string' | 'int' | 'bool';

/** Which persona a key applies to. */
export type SettingAppliesTo = 'all' | 'host' | 'orchestrator';

/** Where the effective value actually comes from. */
export type SettingSource =
  | 'managed_db'
  | 'orchestrator_db'
  | 'hosts_db'
  | 'host_db'
  | 'local_db'
  | 'env'
  | 'config_file'
  | 'default';

/** Drift state of a host's managed bundle. */
export type SettingSyncStatus = 'never' | 'pending' | 'synced' | 'error';

/** Well-known stored-value scopes (plus the "host:<id>" and "node:<id>" shapes). */
export type SettingScope = 'orchestrator' | 'hosts' | 'local' | (string & {});

/** One catalogued key (static metadata from GET /settings/definitions). */
export interface SettingDefinition {
  key: string;
  type: SettingValueType;
  default_value: string;
  valid_values?: string;
  description: string;
  applies_to: SettingAppliesTo;
  requires_restart: boolean;
}

/** GET /settings/definitions payload. */
export interface SettingsDefinitionsResponse {
  definitions: SettingDefinition[];
}

/** One stored override row. */
export interface SettingValueRow {
  id: string;
  scope: SettingScope;
  key: string;
  value: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
}

/** One key resolved against every layer that could supply it. */
export interface SettingEffectiveEntry {
  key: string;
  type: SettingValueType;
  default_value: string;
  valid_values?: string;
  description: string;
  applies_to: SettingAppliesTo;
  requires_restart: boolean;
  /** Orchestrator-managed value pushed to a host (host view only). */
  managed_value?: string | null;
  /** Override addressed to this replica alone (orchestrator view only). */
  node_value?: string | null;
  orchestrator_value?: string | null;
  hosts_value?: string | null;
  host_value?: string | null;
  local_value?: string | null;
  effective: string;
  source: SettingSource;
  /** Set when a lower settings layer is hidden by a higher one. */
  shadowed_by?: string;
}

/** Per-host drift row (orchestrator side). */
export interface SettingSyncState {
  host_id: string;
  host_name?: string;
  revision: number;
  content_hash: string;
  status: SettingSyncStatus;
  last_error?: string;
  last_synced_at?: string;
}

/** This node's settings posture. */
export interface SettingsNodeInfo {
  managed: boolean;
  revision: number;
  managed_hash?: string;
}

/** GET /settings/values payload. */
export interface SettingsValuesResponse {
  values: SettingValueRow[];
  effective: SettingEffectiveEntry[];
  sync?: SettingSyncState[];
  node: SettingsNodeInfo;
}

/** GET /orchestrator/hosts/{hostId}/settings/values payload. */
export interface SettingsHostValuesResponse {
  host_id: string;
  host_name?: string;
  /** The managed bundle the host will hold after the next successful sync. */
  bundle: Record<string, string>;
  effective: SettingEffectiveEntry[];
  revision: number;
  content_hash: string;
  status: SettingSyncStatus;
  last_error?: string;
  last_synced_at?: string;
}

/** One host's outcome of a fan-out sync (POST /orchestrator/settings/sync). */
export interface SettingsSyncResult {
  host_id: string;
  host_name?: string;
  status: string;
  skipped: boolean;
  unchanged: boolean;
  revision: number;
  error?: string;
}

/** Builds the per-host scope key for a host id. */
export function hostSettingScope(hostId: string): string {
  return `host:${hostId}`;
}

/** Builds the per-replica scope key for a machine id. */
export function nodeSettingScope(machineId: string): string {
  return `node:${machineId}`;
}

/** True when the scope addresses a single host ("host:<id>"). */
export function isHostSettingScope(scope: string): boolean {
  return scope.startsWith('host:');
}

/** True when the scope addresses a single replica ("node:<id>"). */
export function isNodeSettingScope(scope: string): boolean {
  return scope.startsWith('node:');
}
