import React, { useMemo, useState } from 'react';
import { IconButton, Pill, Table, Tooltip, type TableColumn, type ThemeColor } from '@prl/ui-kit';
import type { SettingEffectiveEntry } from '@/interfaces/Settings';
import {
    settingAppliesToLabel,
    settingSourceLabel,
    settingSourceTone,
} from './settingsHelpers';

export interface EffectiveSettingsTableProps {
    entries: SettingEffectiveEntry[];
    loading?: boolean;
    themeColor?: ThemeColor;
    /** UPDATE_SETTINGS claim — shows the row edit action. */
    canEdit: boolean;
    /** Called for the row edit action; the parent decides which layer the write targets. */
    onEdit?: (entry: SettingEffectiveEntry) => void;
    /** Called for the row delete action; the parent decides which layer the delete targets. */
    onDelete?: (entry: SettingEffectiveEntry) => void;
    /** Render the delete action for a row (e.g. only where a local override exists). */
    canDeleteRow?: (entry: SettingEffectiveEntry) => boolean;
    emptyMessage?: string;
}

/**
 * Effective view of the settings catalog: one row per key with the resolved
 * value, the layer it came from, shadowing warnings and a restart badge.
 * Edit/delete actions are rendered only when the caller grants them — the
 * caller (self console, orchestrator console…) decides the target layer.
 */
export const EffectiveSettingsTable: React.FC<EffectiveSettingsTableProps> = ({
    entries,
    loading = false,
    themeColor = 'blue',
    canEdit,
    onEdit,
    onDelete,
    canDeleteRow,
    emptyMessage = 'No settings to show',
}) => {
    const [showExtras, setShowExtras] = useState(false);
    const hasActions = canEdit && (!!onEdit || !!onDelete);

    const columns = useMemo<TableColumn<SettingEffectiveEntry>[]>(() => {
        const cols: TableColumn<SettingEffectiveEntry>[] = [
            {
                id: 'key',
                header: 'Key',
                sortable: true,
                sortValue: (row) => row.key,
                width: 280,
                render: (row) => (
                    <div className="flex flex-col gap-0.5 min-w-0">
                        <span className="font-mono text-xs font-medium truncate" title={row.key}>{row.key}</span>
                        {row.description && (
                            <span className="text-xs text-neutral-500 dark:text-neutral-400 line-clamp-1" title={row.description}>
                                {row.description}
                            </span>
                        )}
                    </div>
                ),
            },
            {
                id: 'effective',
                header: 'Effective value',
                sortable: true,
                sortValue: (row) => row.effective,
                align: 'center',
                width: 220,
                render: (row) => (
                    <span className="font-mono text-xs break-all">{row.effective === '' ? <em className="text-neutral-400 not-italic">(empty)</em> : row.effective}</span>
                ),
            },
        ];

        if (showExtras) {
            cols.push(
                {
                    id: 'source',
                    header: 'Source',
                    sortable: true,
                    sortValue: (row) => row.source,
                    align: 'center',
                    width: 130,
                    render: (row) => <Pill size="sm" tone={settingSourceTone(row.source)} variant="soft">{settingSourceLabel(row.source)}</Pill>,
                },
                {
                    id: 'flags',
                    header: 'Flags',
                    align: 'center',
                    width: 200,
                    render: (row) => (
                        <div className="flex flex-wrap items-center justify-center gap-1">
                            {row.shadowed_by && (
                                <Tooltip text={`Hidden by the ${settingSourceLabel(row.shadowed_by)} layer — this value is stored but not applied`} position="top">
                                    <span>
                                        <Pill size="sm" tone="amber" variant="outline">Shadowed</Pill>
                                    </span>
                                </Tooltip>
                            )}
                            {row.requires_restart && (
                                <Tooltip text="Changing this key only takes effect after a service restart" position="top">
                                    <span>
                                        <Pill size="sm" tone="orange" variant="outline">Restart required</Pill>
                                    </span>
                                </Tooltip>
                            )}
                            {row.applies_to !== 'all' && (
                                <Tooltip text={settingAppliesToLabel(row.applies_to)} position="top">
                                    <span>
                                        <Pill size="sm" tone="neutral" variant="soft">{settingAppliesToLabel(row.applies_to)}</Pill>
                                    </span>
                                </Tooltip>
                            )}
                        </div>
                    ),
                },
            );
        }

        if (hasActions) {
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
                        {canEdit && onEdit && (
                            <IconButton icon="Edit" size="xs" variant="ghost" color={themeColor} tooltip={`Edit ${row.key}`} onClick={() => onEdit(row)} />
                        )}
                        {canEdit && onDelete && canDeleteRow?.(row) && (
                            <IconButton icon="Trash" size="xs" variant="ghost" color="rose" tooltip={`Remove override for ${row.key}`} onClick={() => onDelete(row)} />
                        )}
                    </div>
                ),
            });
        }

        return cols;
    }, [canEdit, onEdit, onDelete, canDeleteRow, themeColor, showExtras]);

    return (
        <Table<SettingEffectiveEntry>
            columns={columns}
            data={entries}
            rowKey={(row) => row.key}
            loading={loading}
            color={themeColor}
            hoverable
            stickyHeader
            stickyActions={hasActions}
            headerActions={
                <IconButton
                    icon={showExtras ? 'EyeClosed' : 'EyeOpen'}
                    size="xs"
                    variant="ghost"
                    color={themeColor}
                    tooltip={showExtras ? 'Hide source and flags columns' : 'Show source and flags columns'}
                    onClick={() => setShowExtras((v) => !v)}
                />
            }
            emptyState={
                <div className="py-10 text-center text-sm text-neutral-400 dark:text-neutral-500">{emptyMessage}</div>
            }
        />
    );
};

export default EffectiveSettingsTable;
