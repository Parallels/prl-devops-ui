import React from 'react';
import { Pill, Tooltip } from '@prl/ui-kit';
import type { SettingSyncStatus } from '@/interfaces/Settings';
import { formatSettingTimestamp, settingSyncStatusTone } from './settingsHelpers';

export interface SyncStatusPillProps {
    status: SettingSyncStatus | string | undefined;
    lastError?: string;
    lastSyncedAt?: string;
    revision?: number;
    size?: 'sm' | 'md';
}

const STATUS_LABELS: Record<string, string> = {
    synced: 'Synced',
    pending: 'Pending',
    error: 'Error',
    never: 'Never synced',
};

/**
 * Drift-state pill for a host's managed settings bundle. Shows the status,
 * the last sync timestamp, and (when present) the last delivery error.
 */
export const SyncStatusPill: React.FC<SyncStatusPillProps> = ({ status, lastError, lastSyncedAt, revision, size = 'sm' }) => {
    const key = (status ?? 'never').toLowerCase();
    const label = STATUS_LABELS[key] ?? key;

    const tooltip = [
        revision !== undefined ? `Revision ${revision}` : null,
        lastSyncedAt ? `Last synced ${formatSettingTimestamp(lastSyncedAt)}` : null,
        lastError ? `Last error: ${lastError}` : null,
    ].filter(Boolean).join(' · ');

    return (
        <div className="inline-flex items-center gap-2 min-w-0">
            <Tooltip text={tooltip || label} position="top">
                <span className="inline-flex">
                    <Pill size={size} tone={settingSyncStatusTone(key)} variant="soft">
                        {label}
                    </Pill>
                </span>
            </Tooltip>
            {lastError && (
                <Tooltip text={lastError} position="top">
                    <span className="text-xs text-rose-500 truncate max-w-[240px] cursor-default">{lastError}</span>
                </Tooltip>
            )}
        </div>
    );
};

export default SyncStatusPill;
