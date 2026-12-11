import React, { useCallback, useMemo, useState } from 'react';
import { Panel, Pill, SectionCard, type ThemeColor } from '@prl/ui-kit';
import { devopsService } from '@/services/devops';
import { toastService } from '@/services/ToastService';
import type {
    SettingDefinition,
    SettingEffectiveEntry,
    SettingsValuesResponse,
} from '@/interfaces/Settings';
import { EffectiveSettingsTable, SettingEditorModal } from '@/components/Settings';

export interface ThisHostPanelProps {
    hostname: string;
    state: SettingsValuesResponse | null;
    definitions: SettingDefinition[];
    loading?: boolean;
    /** UPDATE_SETTINGS claim — local-layer writes. */
    canUpdate: boolean;
    themeColor?: ThemeColor;
    /** Refresh the node state after a write. */
    onReload: () => Promise<void> | void;
}

/**
 * Single-node view (connected to a host): the effective configuration of
 * this node with inline editing of its LOCAL layer. Orchestrator-managed
 * keys keep winning (the row shows "Shadowed") and local edits survive
 * every sync.
 */
export const ThisHostPanel: React.FC<ThisHostPanelProps> = ({
    hostname,
    state,
    definitions,
    loading = false,
    canUpdate,
    themeColor = 'blue',
    onReload,
}) => {
    const [editorEntry, setEditorEntry] = useState<SettingEffectiveEntry | null>(null);
    const [saving, setSaving] = useState(false);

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
            await devopsService.settings.setLocalValue(hostname, editorEntry.key, value);
            setEditorEntry(null);
            await onReload();
            toastService.showSuccess({ message: `Saved local setting ${editorEntry.key}` });
        } finally {
            setSaving(false);
        }
    }, [hostname, editorEntry, onReload]);

    const handleDelete = useCallback(async (key: string) => {
        try {
            await devopsService.settings.deleteLocalValue(hostname, key);
            await onReload();
            toastService.showSuccess({ message: `Removed local override ${key}` });
        } catch (err: any) {
            toastService.showError({ message: err?.message ?? `Failed to remove local override ${key}` });
        }
    }, [hostname, onReload]);

    return (
        <div className="flex flex-col gap-4">
            <Panel variant="glass" padding="sm">
                <div className="flex flex-wrap items-center gap-4">
                    <Pill size="sm" tone={state?.node.managed ? 'violet' : 'neutral'} variant="soft">
                        {state?.node.managed ? 'Managed by orchestrator' : 'Self-managed'}
                    </Pill>
                    <span className="text-xs text-neutral-500 dark:text-neutral-400">
                        Revision {state?.node.revision ?? 0}
                        {state?.node.managed_hash ? ` · managed hash ${state.node.managed_hash.slice(0, 12)}` : ''}
                    </span>
                    {canUpdate && (
                        <span className="text-xs text-neutral-400 dark:text-neutral-500">
                            Edits are stored in this host's local layer — orchestrator-managed values keep winning.
                        </span>
                    )}
                </div>
            </Panel>

            <SectionCard title="Effective settings">
                <EffectiveSettingsTable
                    entries={state?.effective ?? []}
                    loading={loading}
                    themeColor={themeColor}
                    canEdit={canUpdate}
                    onEdit={setEditorEntry}
                    onDelete={(entry) => void handleDelete(entry.key)}
                    canDeleteRow={(entry) => entry.local_value != null}
                    emptyMessage="No catalogued settings reported"
                />
            </SectionCard>

            <SettingEditorModal
                isOpen={editorEntry !== null}
                definition={editorDefinition}
                scopeLabel="This host (local layer)"
                currentRawValue={editorEntry?.local_value ?? undefined}
                saving={saving}
                themeColor={themeColor}
                onClose={() => setEditorEntry(null)}
                onSave={handleSave}
            />
        </div>
    );
};

export default ThisHostPanel;
