import { useSession } from '@/contexts/SessionContext';
import { useSystemSettings } from '@/contexts/SystemSettingsContext';
import { HostSettingsPanel } from '@/components/Settings';
import { Claims } from '@/interfaces/tokenTypes';
import { DevOpsRemoteHost } from '@/interfaces/devops';

/**
 * Per-host settings console in the host detail: what the host will hold
 * after the next successful sync, its per-host overrides, drift status and
 * a manual push action.
 */
export function SettingsTab({ host }: { host: DevOpsRemoteHost }) {
    const { session, hasClaim } = useSession();
    const { themeColor } = useSystemSettings();
    const hostname = session?.hostname ?? '';

    const hostId = host.id ?? '';
    const hostName = host.description || host.host || hostId;

    return (
        <HostSettingsPanel
            hostname={hostname}
            hostId={hostId}
            hostName={hostName}
            canManage={hasClaim(Claims.UPDATE_SETTINGS)}
            canSync={hasClaim(Claims.SYNC_SETTINGS)}
            themeColor={themeColor}
        />
    );
}
