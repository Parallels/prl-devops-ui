import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Button, Panel, SectionCard, Spinner, type ThemeColor } from '@prl/ui-kit';
import { devopsService } from '@/services/devops';
import { toastService } from '@/services/ToastService';
import type {
    SettingDefinition,
    SettingEffectiveEntry,
    SettingsHostValuesResponse,
} from '@/interfaces/Settings';
import { EffectiveSettingsTable } from './EffectiveSettingsTable';
import { SettingEditorModal } from './SettingEditorModal';
import { SyncStatusPill } from './SyncStatusPill';
import { isSettingsUnavailableError, markSettingsAvailable, markSettingsUnavailable } from '@/hooks/useSettingsAvailable';

export interface HostSettingsPanelProps {
    hostname: string;
    hostId: string;
    hostName?: string;
    /** UPDATE_SETTINGS claim — per-host override writes. */
    canManage: boolean;
    /** SYNC_SETTINGS claim — manual push to this host. */
    canSync: boolean;
    themeColor?: ThemeColor;
}

/**
 * Per-host settings console: what the host will hold after the next
 * successful sync, with inline edits writing the per-host (host:<id>) layer,
 * and the manual push action. The table's edit creates a per-host override,
 * the trash (only on rows that have one) removes it — a separate stored-rows
 * console would just mirror the same layer.
 * Shared by the Settings page (orchestrator console) and the Hosts detail tab.
 */
export const HostSettingsPanel: React.FC<HostSettingsPanelProps> = ({
    hostname,
    hostId,
    hostName,
    canManage,
    canSync,
    themeColor = 'blue',
}) => {
    const [data, setData] = useState<SettingsHostValuesResponse | null>(null);
    const [definitions, setDefinitions] = useState<SettingDefinition[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [unsupported, setUnsupported] = useState(false);

    const [editorEntry, setEditorEntry] = useState<SettingEffectiveEntry | null>(null);
    const [saving, setSaving] = useState(false);
    const [syncing, setSyncing] = useState(false);

    const label = hostName || data?.host_name || hostId;

    const load = useCallback(async () => {
        if (!hostname || !hostId) return;
        setLoading(true);
        setError(null);
        try {
            const [hostValues, defs] = await Promise.all([
                devopsService.settings.getHostValues(hostname, hostId),
                devopsService.settings.getDefinitions(hostname),
            ]);
            setData(hostValues);
            setDefinitions(defs);
            setUnsupported(false);
            markSettingsAvailable(hostname);
        } catch (err: any) {
            if (isSettingsUnavailableError(err)) {
                setUnsupported(true);
                markSettingsUnavailable(hostname);
            } else {
                setError(err?.message ?? 'Failed to load host settings');
            }
        } finally {
            setLoading(false);
        }
    }, [hostname, hostId]);

    useEffect(() => {
        setData(null);
        void load();
    }, [load]);

    const definitionByKey = useMemo(() => {
        const map = new Map<string, SettingDefinition>();
        definitions.forEach((d) => map.set(d.key, d));
        return map;
    }, [definitions]);

    const editorDefinition = editorEntry ? definitionByKey.get(editorEntry.key) ?? null : null;

    const handleSave = useCallback(async (value: string) => {
        if (!editorEntry) return;
        setSaving(true);
        try {
            await devopsService.settings.setHostValue(hostname, hostId, editorEntry.key, value);
            setEditorEntry(null);
            await load();
            toastService.showSuccess({ message: `Saved ${editorEntry.key} for ${label}` });
        } finally {
            setSaving(false);
        }
    }, [editorEntry, hostname, hostId, label, load]);

    const handleDeleteRow = useCallback(async (key: string) => {
        try {
            await devopsService.settings.deleteHostValue(hostname, hostId, key);
            await load();
            toastService.showSuccess({ message: `Removed ${key} for ${label}` });
        } catch (err: any) {
            toastService.showError({ message: err?.message ?? `Failed to remove ${key}` });
        }
    }, [hostname, hostId, label, load]);

    const handleSync = useCallback(async () => {
        setSyncing(true);
        try {
            const results = await devopsService.settings.sync(hostname, `host:${hostId}`);
            const result = results[0];
            if (result?.error) {
                toastService.showError({ message: `Sync to ${label} failed: ${result.error}` });
            } else if (result?.skipped) {
                toastService.showWarning({ message: `${label} was skipped (offline or disabled)` });
            } else if (result?.unchanged) {
                toastService.showInfo({ message: `${label} is already up to date (revision ${result.revision})` });
            } else {
                toastService.showSuccess({ message: `Settings synced to ${label}` });
            }
            await load();
        } catch (err: any) {
            toastService.showError({ message: err?.message ?? 'Failed to sync settings' });
        } finally {
            setSyncing(false);
        }
    }, [hostname, hostId, label, load]);

    if (loading && !data) {
        return (
            <div className="flex items-center justify-center py-12">
                <Spinner />
            </div>
        );
    }

    if (unsupported) {
        return (
            <Alert
                color="neutral"
                variant="subtle"
                title="Settings not available"
                description="This node does not expose the settings domain (SQL database mode required)."
            />
        );
    }

    if (error && !data) {
        return <ApiErrorish message={error} onRetry={() => void load()} />;
    }

    return (
        <div className="flex flex-col gap-4">
            <Panel variant="glass" padding="sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-col gap-1 min-w-0">
                        <span className="text-sm font-semibold truncate">{label}</span>
                        <div className="flex items-center gap-3 flex-wrap">
                            <SyncStatusPill
                                status={data?.status}
                                lastError={data?.last_error}
                                lastSyncedAt={data?.last_synced_at}
                                revision={data?.revision}
                            />
                            <span className="text-xs text-neutral-500 dark:text-neutral-400">
                                Bundle revision {data?.revision ?? 0}
                                {data?.content_hash ? ` · hash ${data.content_hash.slice(0, 12)}` : ''}
                            </span>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button variant="ghost" color="neutral" size="sm" leadingIcon="Refresh" onClick={() => void load()} disabled={loading}>
                            Reload
                        </Button>
                        {canSync && (
                            <Button variant="soft" color={themeColor} size="sm" leadingIcon="Send" loading={syncing} onClick={() => void handleSync()}>
                                Sync now
                            </Button>
                        )}
                    </div>
                </div>
                {data?.last_error && data.status === 'error' && (
                    <Alert
                        className="mt-3"
                        color="rose"
                        variant="subtle"
                        title="Last sync failed"
                        description={data.last_error}
                    />
                )}
            </Panel>

            <SectionCard title="What this host will hold">
                <p className="mb-3 text-xs text-neutral-500 dark:text-neutral-400">
                    Hosts-global tier plus per-host overrides — the per-host value wins. Editing a key stores a
                    per-host override; the trash removes it and the hosts-global value takes over again.
                </p>
                <EffectiveSettingsTable
                    entries={data?.effective ?? []}
                    loading={loading}
                    themeColor={themeColor}
                    canEdit={canManage}
                    onEdit={setEditorEntry}
                    onDelete={(entry) => void handleDeleteRow(entry.key)}
                    canDeleteRow={(entry) => entry.host_value != null}
                />
            </SectionCard>

            <SettingEditorModal
                isOpen={editorEntry !== null}
                definition={editorDefinition}
                scopeLabel={`Host: ${label}`}
                currentRawValue={editorEntry?.host_value ?? undefined}
                saving={saving}
                themeColor={themeColor}
                onClose={() => setEditorEntry(null)}
                onSave={handleSave}
            />
        </div>
    );
};

/** Minimal retry state for load failures (kept local to the panel). */
const ApiErrorish: React.FC<{ message: string; onRetry: () => void }> = ({ message, onRetry }) => (
    <Alert
        color="rose"
        variant="subtle"
        title="Could not load host settings"
        description={message}
        actions={
            <Button variant="soft" color="rose" size="sm" onClick={onRetry}>
                Try again
            </Button>
        }
    />
);

export default HostSettingsPanel;
