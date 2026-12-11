import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Alert,
    Button,
    CustomIcon,
    EmptyState,
    Spinner,
    Tabs,
    type TabItem,
} from '@prl/ui-kit';
import { devopsService } from '@/services/devops';
import { useSession } from '@/contexts/SessionContext';
import { useEventsHub } from '@/contexts/EventsHubContext';
import { useSystemSettings } from '@/contexts/SystemSettingsContext';
import { drainUnseenMessages } from '@/utils/messageQueue';
import { Claims } from '@/interfaces/tokenTypes';
import type { DevOpsRemoteHost } from '@/interfaces/devops';
import type { SettingDefinition, SettingsValuesResponse } from '@/interfaces/Settings';
import { PageHeader, PageHeaderIcon } from '@/components/PageHeader';
import { isSettingsUnavailableError, markSettingsAvailable, markSettingsUnavailable, recheckSettingsAvailability } from '@/hooks/useSettingsAvailable';
import { ThisHostPanel } from './ThisHostPanel';
import { ThisOrchestratorPanel } from './ThisOrchestratorPanel';
import { HostsConsolePanel } from './HostsConsolePanel';

/**
 * Settings — centralized configuration console.
 *
 * One view per persona:
 *  - Connected to a HOST: a single "This host" console (effective view with
 *    inline edits to its local layer).
 *  - Connected to an ORCHESTRATOR: "This orchestrator" (its own values, with
 *    the shared/replica write-layer selector) and "Hosts" (the shared base
 *    every host starts from plus each host's overrides, drift and sync).
 *  - A node running BOTH modules gets all three tabs.
 */
export const Settings: React.FC = () => {
    const { session, hasClaim, hasModule } = useSession();
    const { themeColor } = useSystemSettings();
    const { containerMessages } = useEventsHub();
    const lastHostEventIdRef = useRef<string | null>(null);
    const hostname = session?.hostname ?? '';

    const isOrchestrator = hasModule('orchestrator');
    const isHost = hasModule('host');
    const canUpdate = hasClaim(Claims.UPDATE_SETTINGS);
    const canSync = hasClaim(Claims.SYNC_SETTINGS);
    const machineId = session?.hardwareInfo?.machine_id;

    const [definitions, setDefinitions] = useState<SettingDefinition[]>([]);
    const [state, setState] = useState<SettingsValuesResponse | null>(null);
    const [hosts, setHosts] = useState<DevOpsRemoteHost[]>([]);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [unsupported, setUnsupported] = useState(false);
    const [activeTab, setActiveTab] = useState<string>('host');

    const load = useCallback(async () => {
        if (!hostname) return;
        setLoading(true);
        setError(null);
        try {
            const [values, defs] = await Promise.all([
                devopsService.settings.getValues(hostname),
                devopsService.settings.getDefinitions(hostname),
            ]);
            setState(values);
            setDefinitions(defs);
            setUnsupported(false);
            markSettingsAvailable(hostname);
        } catch (err: any) {
            if (isSettingsUnavailableError(err)) {
                setUnsupported(true);
                markSettingsUnavailable(hostname);
            } else {
                setError(err?.message ?? 'Failed to load settings');
            }
        } finally {
            setLoading(false);
        }
    }, [hostname]);

    useEffect(() => {
        void load();
    }, [load]);

    const fetchHosts = useCallback(async () => {
        if (!isOrchestrator || !hostname) return;
        try {
            const data = await devopsService.orchestrator.getOrchestratorHosts(hostname);
            setHosts(data ?? []);
        } catch (err: any) {
            // Drift pills come from the state payload — keep this soft.
            console.error('Failed to load orchestrator hosts:', err);
        }
    }, [hostname, isOrchestrator]);

    useEffect(() => {
        void fetchHosts();
    }, [fetchHosts]);

    // Hosts added/removed/deployed while Settings is open keep the list
    // honest — the Hosts page gets these events; the console must too.
    useEffect(() => {
        if (!isOrchestrator) return;
        const unseen = drainUnseenMessages(containerMessages['orchestrator'], lastHostEventIdRef);
        if (unseen.length === 0) return;
        const touched = unseen.some(({ raw }) =>
            raw.message === 'HOST_ADDED' || raw.message === 'HOST_REMOVED' || raw.message === 'HOST_DEPLOYED',
        );
        if (touched) void fetchHosts();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [containerMessages['orchestrator'], isOrchestrator]);

    // Default tab: the view matching what this node actually is.
    useEffect(() => {
        setActiveTab(isOrchestrator ? 'orchestrator' : 'host');
    }, [isOrchestrator]);

    const tabItems = useMemo<TabItem[]>(() => {
        const items: TabItem[] = [];
        if (isHost) {
            items.push({
                id: 'host',
                label: 'This host',
                panel: (
                    <ThisHostPanel
                        hostname={hostname}
                        state={state}
                        definitions={definitions}
                        loading={loading}
                        canUpdate={canUpdate}
                        themeColor={themeColor}
                        onReload={load}
                    />
                ),
            });
        }
        if (isOrchestrator) {
            items.push(
                {
                    id: 'orchestrator',
                    label: 'This orchestrator',
                    panel: (
                        <ThisOrchestratorPanel
                            hostname={hostname}
                            state={state}
                            definitions={definitions}
                            loading={loading}
                            canUpdate={canUpdate}
                            machineId={machineId}
                            themeColor={themeColor}
                            onReload={load}
                        />
                    ),
                },
                {
                    id: 'hosts',
                    label: 'Hosts',
                    panel: (
                        <HostsConsolePanel
                            hostname={hostname}
                            state={state}
                            definitions={definitions}
                            hosts={hosts}
                            loading={loading}
                            canUpdate={canUpdate}
                            canSync={canSync}
                            themeColor={themeColor}
                            onReload={load}
                        />
                    ),
                },
            );
        }
        return items;
    }, [isHost, isOrchestrator, hostname, state, definitions, loading, canUpdate, canSync, machineId, themeColor, load, hosts]);

    const subtitle = isOrchestrator && isHost
        ? 'Centralized configuration for this host, this orchestrator and every registered host.'
        : isOrchestrator
            ? 'Centralized configuration for this orchestrator and every registered host.'
            : 'Centralized configuration for this host.';

    return (
        <div className="flex flex-col h-full min-h-0 gap-4 p-4 overflow-y-auto">
            <PageHeader
                icon={<PageHeaderIcon color={themeColor}><CustomIcon icon="Settings" className="w-5 h-5" /></PageHeaderIcon>}
                title="Settings"
                subtitle={subtitle}
                actions={
                    <Button
                        variant="ghost"
                        color="neutral"
                        size="sm"
                        leadingIcon="Refresh"
                        loading={loading}
                        onClick={() => { void load(); void fetchHosts(); }}
                        disabled={loading}
                    >
                        Reload
                    </Button>
                }
            />

            {unsupported ? (
                <EmptyState
                    icon="CloudOff"
                    title="Settings are not available on this node"
                    subtitle="This node does not serve the settings domain — it runs a service build without it or the legacy JSON database mode (the SQL database module is required)."
                    tone="neutral"
                    disableBorder
                    actionLabel="Retry"
                    onAction={() => {
                        recheckSettingsAvailability(hostname);
                        setUnsupported(false);
                        void load();
                    }}
                />
            ) : error && !state ? (
                <Alert
                    color="rose"
                    variant="subtle"
                    title="Could not load settings"
                    description={error}
                    actions={
                        <Button variant="soft" color="rose" size="sm" onClick={() => void load()}>Try again</Button>
                    }
                />
            ) : loading && !state ? (
                <div className="flex items-center justify-center py-16">
                    <Spinner />
                </div>
            ) : !isHost && !isOrchestrator ? (
                <EmptyState
                    icon="CloudOff"
                    title="No settings domain on this node"
                    subtitle="This node runs neither the host nor the orchestrator module, so it stores no settings tiers."
                    tone="neutral"
                    disableBorder
                />
            ) : tabItems.length === 1 ? (
                tabItems[0].panel
            ) : (
                <Tabs
                    items={tabItems}
                    value={tabItems.some((t) => t.id === activeTab) ? activeTab : tabItems[0]?.id}
                    onChange={setActiveTab}
                    variant="underline"
                    color={themeColor}
                    listClassName="pt-2"
                    scrollFade={false}
                />
            )}
        </div>
    );
};

export default Settings;
