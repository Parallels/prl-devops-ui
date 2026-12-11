import React, { useCallback, useMemo, useState } from 'react';
import { FormField, Input, Panel, Pill, SectionCard, Select, type ThemeColor } from '@prl/ui-kit';
import { devopsService } from '@/services/devops';
import { toastService } from '@/services/ToastService';
import {
    nodeSettingScope,
    type SettingDefinition,
    type SettingEffectiveEntry,
    type SettingValueRow,
    type SettingsValuesResponse,
} from '@/interfaces/Settings';
import { EffectiveSettingsTable, ScopeValuePanel, SettingEditorModal } from '@/components/Settings';

/** Which layer the console writes to: the shared orchestrator scope, this replica's own layer, or another replica by machine id. */
export type OrchestratorLayer = 'shared' | 'node' | 'custom';

export interface ThisOrchestratorPanelProps {
    hostname: string;
    state: SettingsValuesResponse | null;
    definitions: SettingDefinition[];
    loading?: boolean;
    /** UPDATE_SETTINGS claim — orchestrator-layer writes. */
    canUpdate: boolean;
    /** Machine id of the connected orchestrator (from /config/hardware). */
    machineId?: string;
    themeColor?: ThemeColor;
    /** Refresh the node state after a write. */
    onReload: () => Promise<void> | void;
}

/**
 * The orchestrator's own configuration: effective view with inline edits to
 * its managed layer. The layer selector addresses either the shared
 * "orchestrator" scope or a single replica's "node:<machine-id>" layer
 * (required for per-replica keys such as ORCHESTRATOR_NODE_ID).
 */
export const ThisOrchestratorPanel: React.FC<ThisOrchestratorPanelProps> = ({
    hostname,
    state,
    definitions,
    loading = false,
    canUpdate,
    machineId,
    themeColor = 'blue',
    onReload,
}) => {
    const [layer, setLayer] = useState<OrchestratorLayer>('shared');
    const [customMachineId, setCustomMachineId] = useState('');
    const [editorEntry, setEditorEntry] = useState<SettingEffectiveEntry | null>(null);
    const [saving, setSaving] = useState(false);

    const nodeParam = useMemo(() => {
        if (layer === 'node' && machineId) return machineId;
        if (layer === 'custom' && customMachineId.trim()) return customMachineId.trim();
        return undefined;
    }, [layer, machineId, customMachineId]);

    const customRows = useMemo<SettingValueRow[]>(
        () => (nodeParam && layer === 'custom'
            ? (state?.values ?? []).filter((row) => row.scope === nodeSettingScope(nodeParam))
            : []),
        [state, nodeParam, layer],
    );

    const definitionByKey = useMemo(() => {
        const map = new Map<string, SettingDefinition>();
        definitions.forEach((d) => map.set(d.key, d));
        return map;
    }, [definitions]);

    const editorDefinition = editorEntry ? definitionByKey.get(editorEntry.key) ?? null : null;

    /** The value the current layer holds for a row (null = not set there). */
    const layerValue = useCallback((entry: SettingEffectiveEntry): string | null => {
        return nodeParam ? entry.node_value ?? null : entry.orchestrator_value ?? null;
    }, [nodeParam]);

    const layerLabel = nodeParam ? `Orchestrator replica ${nodeParam}` : 'Orchestrator';

    const handleSave = useCallback(async (value: string) => {
        if (!editorEntry) return;
        setSaving(true);
        try {
            await devopsService.settings.setOrchestratorValue(hostname, editorEntry.key, value, nodeParam);
            setEditorEntry(null);
            await onReload();
            toastService.showSuccess({ message: `Saved ${editorEntry.key} on ${layerLabel}` });
        } finally {
            setSaving(false);
        }
    }, [hostname, editorEntry, nodeParam, layerLabel, onReload]);

    const handleDelete = useCallback(async (key: string) => {
        try {
            await devopsService.settings.deleteOrchestratorValue(hostname, key, nodeParam);
            await onReload();
            toastService.showSuccess({ message: `Removed ${key} on ${layerLabel}` });
        } catch (err: any) {
            toastService.showError({ message: err?.message ?? `Failed to remove ${key}` });
        }
    }, [hostname, nodeParam, layerLabel, onReload]);

    return (
        <div className="flex flex-col gap-4">
            <Panel variant="glass" padding="sm">
                <div className="flex flex-wrap items-end gap-3">
                    <div className="flex flex-col gap-1 mr-2">
                        <Pill size="sm" tone="blue" variant="soft">This orchestrator</Pill>
                        <span className="text-xs text-neutral-500 dark:text-neutral-400">
                            Revision {state?.node.revision ?? 0}
                            {state?.node.managed_hash ? ` · managed hash ${state.node.managed_hash.slice(0, 12)}` : ''}
                        </span>
                    </div>
                    <FormField label="Write layer" className="w-64">
                        <Select tone={themeColor} value={layer} onChange={(e) => setLayer(e.target.value as OrchestratorLayer)}>
                            <option value="shared">Shared (orchestrator scope)</option>
                            <option value="node" disabled={!machineId}>This replica (node:&lt;machine-id&gt;)</option>
                            <option value="custom">Another replica…</option>
                        </Select>
                    </FormField>
                    {layer === 'custom' && (
                        <FormField label="Replica machine id" className="w-72">
                            <Input
                                tone={themeColor}
                                value={customMachineId}
                                onChange={(e) => setCustomMachineId(e.target.value)}
                                placeholder="Machine id from /config/hardware"
                            />
                        </FormField>
                    )}
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 max-w-md pb-1">
                        Shared writes apply to every orchestrator replica on this database. Per-replica keys
                        (e.g. <span className="font-mono">ORCHESTRATOR_NODE_ID</span>) must be written to a
                        replica's own layer.
                    </p>
                </div>
            </Panel>

            {layer === 'custom' ? (
                <SectionCard title={`Stored overrides — replica ${customMachineId.trim() || '(machine id required)'}`}>
                    {nodeParam ? (
                        <ScopeValuePanel
                            rows={customRows}
                            definitions={definitions}
                            scopeKind="node"
                            scopeLabel={layerLabel}
                            canWrite={canUpdate && !!customMachineId.trim()}
                            themeColor={themeColor}
                            emptyMessage="This replica has no stored overrides yet"
                            onSet={async (key, value) => {
                                await devopsService.settings.setOrchestratorValue(hostname, key, value, nodeParam);
                                await onReload();
                                toastService.showSuccess({ message: `Saved ${key} on ${layerLabel}` });
                            }}
                            onDelete={async (key) => {
                                try {
                                    await devopsService.settings.deleteOrchestratorValue(hostname, key, nodeParam);
                                    await onReload();
                                    toastService.showSuccess({ message: `Removed ${key} on ${layerLabel}` });
                                } catch (err: any) {
                                    toastService.showError({ message: err?.message ?? `Failed to remove ${key}` });
                                }
                            }}
                        />
                    ) : (
                        <p className="py-6 text-center text-sm text-neutral-400 dark:text-neutral-500">
                            Enter a replica machine id to manage its own layer.
                        </p>
                    )}
                </SectionCard>
            ) : (
                <SectionCard title="Effective settings">
                    <EffectiveSettingsTable
                        entries={state?.effective ?? []}
                        loading={loading}
                        themeColor={themeColor}
                        canEdit={canUpdate}
                        onEdit={setEditorEntry}
                        onDelete={(entry) => void handleDelete(entry.key)}
                        canDeleteRow={(entry) => layerValue(entry) != null}
                        emptyMessage="No catalogued settings reported"
                    />
                </SectionCard>
            )}

            <SettingEditorModal
                isOpen={editorEntry !== null}
                definition={editorDefinition}
                scopeLabel={layerLabel}
                currentRawValue={editorEntry ? layerValue(editorEntry) ?? undefined : undefined}
                saving={saving}
                themeColor={themeColor}
                onClose={() => setEditorEntry(null)}
                onSave={handleSave}
            />
        </div>
    );
};

export default ThisOrchestratorPanel;
