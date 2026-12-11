import React, { useCallback, useMemo, useState } from 'react';
import {
    Button,
    EmptyState,
    FormField,
    IconButton,
    Select,
    Table,
    type TableColumn,
    type ThemeColor,
} from '@prl/ui-kit';
import type { SettingDefinition, SettingValueRow } from '@/interfaces/Settings';
import {
    formatSettingTimestamp,
    isDefinitionAllowedAtScope,
    type SettingsScopeKind,
} from './settingsHelpers';
import { SettingEditorModal } from './SettingEditorModal';

export interface ScopeValuePanelProps {
    /** Stored overrides for this scope (orchestrator / hosts / host:<id> / local). */
    rows: SettingValueRow[];
    /** Curated catalog used for key picking and value validation. */
    definitions: SettingDefinition[];
    /** Which scope writes target — filters addable keys and validates server-side. */
    scopeKind: SettingsScopeKind;
    /** Human label for the layer ("Orchestrator", "Hosts global", "This host", "This host (local)"). */
    scopeLabel: string;
    canWrite: boolean;
    loading?: boolean;
    themeColor?: ThemeColor;
    emptyMessage?: string;
    /** Persist a value at this scope. Rejections surface in the editor. */
    onSet: (key: string, value: string) => Promise<void>;
    /** Remove the stored override at this scope. */
    onDelete: (key: string) => Promise<void>;
}

/**
 * Stored-override console for a single settings scope: the rows kept at the
 * layer, plus add/edit/remove flows driven by the curated catalog.
 */
export const ScopeValuePanel: React.FC<ScopeValuePanelProps> = ({
    rows,
    definitions,
    scopeKind,
    scopeLabel,
    canWrite,
    loading = false,
    themeColor = 'blue',
    emptyMessage = 'No overrides stored at this layer',
    onSet,
    onDelete,
}) => {
    const [pickedKey, setPickedKey] = useState('');
    const [editorKey, setEditorKey] = useState<string | null>(null);
    const [editorInitial, setEditorInitial] = useState<string | undefined>(undefined);
    const [saving, setSaving] = useState(false);
    const [deletingKey, setDeletingKey] = useState<string | null>(null);

    const definitionByKey = useMemo(() => {
        const map = new Map<string, SettingDefinition>();
        definitions.forEach((d) => map.set(d.key, d));
        return map;
    }, [definitions]);

    const addableDefinitions = useMemo(
        () => definitions.filter((d) => isDefinitionAllowedAtScope(d, scopeKind) && !rows.some((r) => r.key === d.key)),
        [definitions, scopeKind, rows],
    );

    const editorDefinition = editorKey ? definitionByKey.get(editorKey) ?? null : null;

    const openEditor = useCallback((key: string, current: string | undefined) => {
        setEditorKey(key);
        setEditorInitial(current);
    }, []);

    const handleSave = useCallback(async (value: string) => {
        if (!editorKey) return;
        setSaving(true);
        try {
            await onSet(editorKey, value);
            setEditorKey(null);
            setPickedKey('');
        } finally {
            setSaving(false);
        }
    }, [editorKey, onSet]);

    const handleDelete = useCallback(async (key: string) => {
        setDeletingKey(key);
        try {
            await onDelete(key);
        } finally {
            setDeletingKey(null);
        }
    }, [onDelete]);

    const columns = useMemo<TableColumn<SettingValueRow>[]>(() => {
        const cols: TableColumn<SettingValueRow>[] = [
            {
                id: 'key',
                header: 'Key',
                sortable: true,
                sortValue: (row) => row.key,
                width: 260,
                render: (row) => (
                    <div className="flex flex-col gap-0.5 min-w-0">
                        <span className="font-mono text-xs font-medium truncate" title={row.key}>{row.key}</span>
                        {definitionByKey.get(row.key)?.description && (
                            <span className="text-xs text-neutral-500 dark:text-neutral-400 line-clamp-1" title={definitionByKey.get(row.key)?.description}>
                                {definitionByKey.get(row.key)?.description}
                            </span>
                        )}
                    </div>
                ),
            },
            {
                id: 'value',
                header: 'Value',
                sortable: true,
                sortValue: (row) => row.value,
                width: 200,
                render: (row) => (
                    <span className="font-mono text-xs break-all">{row.value === '' ? <em className="text-neutral-400">(empty)</em> : row.value}</span>
                ),
            },
            {
                id: 'updated_by',
                header: 'Updated by',
                sortable: true,
                sortValue: (row) => row.updated_by,
                width: 140,
                render: (row) => <span className="text-xs">{row.updated_by || '—'}</span>,
            },
            {
                id: 'updated_at',
                header: 'Updated at',
                sortable: true,
                sortValue: (row) => row.updated_at,
                width: 180,
                render: (row) => <span className="text-xs text-neutral-500 dark:text-neutral-400">{formatSettingTimestamp(row.updated_at)}</span>,
            },
        ];

        if (canWrite) {
            cols.push({
                id: 'actions',
                header: '',
                isActionsColumn: true,
                hideable: false,
                groupable: false,
                sortable: false,
                align: 'right',
                width: 90,
                render: (row) => (
                    <div className="flex items-center justify-end gap-1">
                        <IconButton
                            icon="Edit"
                            size="xs"
                            variant="ghost"
                            color={themeColor}
                            tooltip={`Edit ${row.key}`}
                            onClick={() => openEditor(row.key, row.value)}
                        />
                        <IconButton
                            icon="Trash"
                            size="xs"
                            variant="ghost"
                            color="rose"
                            tooltip={`Remove ${row.key}`}
                            loading={deletingKey === row.key}
                            onClick={() => void handleDelete(row.key)}
                        />
                    </div>
                ),
            });
        }

        return cols;
    }, [canWrite, definitionByKey, deletingKey, handleDelete, openEditor, themeColor]);

    return (
        <div className="flex flex-col gap-3">
            <Table<SettingValueRow>
                columns={columns}
                data={rows}
                rowKey={(row) => row.id || `${row.scope}:${row.key}`}
                loading={loading}
                color={themeColor}
                hoverable
                stickyHeader
                headerTitle={`${scopeLabel} — ${rows.length} stored`}
                emptyState={<EmptyState title={emptyMessage} subtitle={`Values here override the catalog default for ${scopeLabel.toLowerCase()}.`} />}
            />

            {canWrite && (
                <div className="flex items-end gap-2">
                    <FormField label="Add override" className="flex-1">
                        <Select
                            tone={themeColor}
                            value={pickedKey}
                            onChange={(e) => setPickedKey(e.target.value)}
                        >
                            <option value="">Choose a catalogued key…</option>
                            {addableDefinitions.map((d) => (
                                <option key={d.key} value={d.key}>
                                    {d.key}
                                    {d.description ? ` — ${d.description}` : ''}
                                </option>
                            ))}
                        </Select>
                    </FormField>
                    <Button
                        variant="soft"
                        color={themeColor}
                        size="md"
                        leadingIcon="Add"
                        disabled={!pickedKey}
                        onClick={() => openEditor(pickedKey, undefined)}
                    >
                        Add
                    </Button>
                </div>
            )}

            <SettingEditorModal
                isOpen={editorKey !== null}
                definition={editorDefinition}
                scopeLabel={scopeLabel}
                currentRawValue={editorInitial}
                saving={saving}
                themeColor={themeColor}
                onClose={() => setEditorKey(null)}
                onSave={handleSave}
            />
        </div>
    );
};

export default ScopeValuePanel;
