import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Button,
    EmptyState,
    Pill,
    SplitView,
    type SplitViewItem,
    type ThemeColor,
} from '@prl/ui-kit';
import { devopsService } from '@/services/devops';
import { toastService } from '@/services/ToastService';
import type { DevOpsRemoteHost } from '@/interfaces/devops';
import {
    type SettingDefinition,
    type SettingSyncState,
    type SettingsValuesResponse,
} from '@/interfaces/Settings';
import { HostSettingsPanel, ScopeValuePanel, settingSyncStatusTone } from '@/components/Settings';

/** Pseudo-item id for the hosts-global base console at the top of the list. */
const BASE_ITEM_ID = '__hosts_base__';

export interface HostsConsolePanelProps {
    hostname: string;
    state: SettingsValuesResponse | null;
    definitions: SettingDefinition[];
    /** Registered hosts (drift rows are matched against them). */
    hosts: DevOpsRemoteHost[];
    loading?: boolean;
    /** UPDATE_SETTINGS claim — tier writes. */
    canUpdate: boolean;
    /** SYNC_SETTINGS claim — manual push. */
    canSync: boolean;
    themeColor?: ThemeColor;
    /** Refresh the node state after a write. */
    onReload: () => Promise<void> | void;
}

/**
 * Hosts console: the shared base every host starts from ("All hosts" first
 * item) plus each registered host. The base is the hosts-global tier; the
 * per-host items add host:<id> overrides on top. Drift pills come from the
 * node-state sync rows.
 */
export const HostsConsolePanel: React.FC<HostsConsolePanelProps> = ({
    hostname,
    state,
    definitions,
    hosts,
    loading = false,
    canUpdate,
    canSync,
    themeColor = 'blue',
    onReload,
}) => {
    const [selectedId, setSelectedId] = useState<string>(BASE_ITEM_ID);
    const [syncingAll, setSyncingAll] = useState(false);

    const syncStates = useMemo(() => state?.sync ?? [], [state]);
    const syncByHostId = useMemo(() => {
        const map = new Map<string, SettingSyncState>();
        syncStates.forEach((s) => map.set(s.host_id, s));
        return map;
    }, [syncStates]);

    const baseRows = useMemo(
        () => (state?.values ?? []).filter((row) => row.scope === 'hosts'),
        [state],
    );

    const handleBaseSet = useCallback(async (key: string, value: string) => {
        await devopsService.settings.setHostsGlobalValue(hostname, key, value);
        await onReload();
        toastService.showSuccess({ message: `Saved ${key} on the hosts base` });
    }, [hostname, onReload]);

    const handleBaseDelete = useCallback(async (key: string) => {
        try {
            await devopsService.settings.deleteHostsGlobalValue(hostname, key);
            await onReload();
            toastService.showSuccess({ message: `Removed ${key} from the hosts base` });
        } catch (err: any) {
            toastService.showError({ message: err?.message ?? `Failed to remove ${key}` });
        }
    }, [hostname, onReload]);

    const handleSyncAll = useCallback(async () => {
        setSyncingAll(true);
        try {
            const results = await devopsService.settings.sync(hostname, 'all');
            const failed = results.filter((r) => r.error);
            const synced = results.filter((r) => !r.error && !r.skipped && !r.unchanged).length;
            const unchanged = results.filter((r) => r.unchanged).length;
            const skipped = results.filter((r) => r.skipped).length;
            const summary = `${synced} synced · ${unchanged} unchanged · ${skipped} skipped`;
            if (failed.length > 0) {
                toastService.showWarning({
                    message: `Settings sync finished with ${failed.length} failure(s): ${summary}`,
                    details: failed.map((f) => `${f.host_name || f.host_id}: ${f.error}`).join('\n'),
                });
            } else {
                toastService.showSuccess({ message: `Settings sync finished: ${summary}` });
            }
            await onReload();
        } catch (err: any) {
            toastService.showError({ message: err?.message ?? 'Failed to sync settings' });
        } finally {
            setSyncingAll(false);
        }
    }, [hostname, onReload]);

    const items = useMemo<SplitViewItem[]>(() => {
        const baseItem: SplitViewItem = {
            id: BASE_ITEM_ID,
            label: (
                <div className="flex items-center justify-between gap-2 min-w-0 w-full">
                    <span className="truncate font-medium">All hosts (base)</span>
                    <Pill size="sm" tone="cyan" variant="soft">{baseRows.length}</Pill>
                </div>
            ),
            icon: 'Globe',
            panel: (
                <div className="flex flex-col gap-3 p-1">
                    <p className="text-xs text-neutral-500 dark:text-neutral-400">
                        The shared base every host starts from — the hosts-global tier. Per-host overrides win
                        over these. Values are pushed by the sync engine (automatic within ~30s, or use Sync all).
                    </p>
                    <ScopeValuePanel
                        rows={baseRows}
                        definitions={definitions}
                        scopeKind="hosts"
                        scopeLabel="Hosts base"
                        canWrite={canUpdate}
                        loading={loading}
                        themeColor={themeColor}
                        emptyMessage="The base tier has no stored overrides yet"
                        onSet={handleBaseSet}
                        onDelete={handleBaseDelete}
                    />
                </div>
            ),
        };

        const hostItems: SplitViewItem[] = hosts.map((host, index) => {
            const rawId = host.id ?? '';
            // SplitView keys items by id — never let two hosts share one
            // (hosts without an id would collapse into the same row).
            const itemId = rawId || `${host.host || 'host'}-${index}`;
            const name = host.description || host.host || rawId || itemId;
            const drift = rawId ? syncByHostId.get(rawId) : undefined;
            return {
                id: itemId,
                label: (
                    <div className="flex items-center justify-between gap-2 min-w-0 w-full">
                        <span className="truncate">{name}</span>
                        {drift && <Pill size="sm" tone={settingSyncStatusTone(drift.status)} variant="soft">{drift.status}</Pill>}
                    </div>
                ),
                // Plain string so SplitView's Search box can match it.
                subtitle: host.host || rawId || name,
                icon: 'Host',
                panel: (
                    <HostSettingsPanel
                        hostname={hostname}
                        hostId={rawId}
                        hostName={name}
                        canManage={canUpdate}
                        canSync={canSync}
                        themeColor={themeColor}
                    />
                ),
            };
        });

        return [baseItem, ...hostItems];
    }, [hosts, hostname, state, definitions, baseRows, syncByHostId, canUpdate, canSync, loading, themeColor, handleBaseSet, handleBaseDelete]);

    // Keep the selection valid when the host list changes (same id fallbacks as the items).
    useEffect(() => {
        if (selectedId === BASE_ITEM_ID) return;
        const known = hosts.some((h, i) => (h.id || `${h.host || 'host'}-${i}`) === selectedId);
        if (!known) setSelectedId(BASE_ITEM_ID);
    }, [hosts, selectedId]);

    return (
        <div className="relative flex flex-col h-full min-h-0 gap-2">
            <div className="flex items-center justify-end gap-2">
                {canSync && hosts.length > 0 && (
                    <Button
                        variant="soft"
                        color={themeColor}
                        size="sm"
                        leadingIcon="Send"
                        loading={syncingAll}
                        onClick={() => void handleSyncAll()}
                    >
                        Sync all hosts
                    </Button>
                )}
            </div>
            {hosts.length === 0 && selectedId === BASE_ITEM_ID ? (
                <div className="flex flex-col gap-3">
                    {items[0]?.panel}
                    <EmptyState
                        disableBorder
                        icon="Host"
                        title="No hosts registered"
                        subtitle="Register a host to manage its per-host overrides and drift."
                        tone="neutral"
                    />
                </div>
            ) : (
                <div className="relative flex flex-1 min-h-[420px]">
                    <SplitView
                        className="flex-1 min-w-0"
                        items={items}
                        value={selectedId}
                        onChange={setSelectedId}
                        listTitle="Hosts"
                        autoHideList={false}
                        borderLeft
                        color={themeColor}
                        collapsible
                        resizable
                        autoExpand={false}
                        minListWidth={240}
                        panelScrollable
                    />
                </div>
            )}
        </div>
    );
};

export default HostsConsolePanel;
