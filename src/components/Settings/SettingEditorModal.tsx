import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    Alert,
    Button,
    FormField,
    FormLayout,
    Input,
    Modal,
    ModalActions,
    Panel,
    Select,
    type ThemeColor,
} from '@prl/ui-kit';
import type { SettingDefinition } from '@/interfaces/Settings';
import { parseValidValues, settingAppliesToLabel, validateSettingValue } from './settingsHelpers';

export interface SettingEditorModalProps {
    isOpen: boolean;
    /** The catalogued key being written; null closes content-less. */
    definition: SettingDefinition | null;
    /** Scope label shown under the title (e.g. "Orchestrator", "Hosts global", "This host (local)"). */
    scopeLabel?: string;
    /** Current value stored in the layer being edited; undefined = creating a new override. */
    currentRawValue?: string;
    saving: boolean;
    themeColor?: ThemeColor;
    onClose: () => void;
    /** Persist the raw value; throwing keeps the modal open and shows the message. */
    onSave: (value: string) => Promise<void>;
}

/**
 * Single-key value editor. The control follows the catalogued type (bool /
 * allow-list → select, int → numeric text, string → text), values pre-validate
 * against the server rules and server 400 diagnostics surface verbatim.
 */
export const SettingEditorModal: React.FC<SettingEditorModalProps> = ({
    isOpen,
    definition,
    scopeLabel,
    currentRawValue,
    saving,
    themeColor = 'blue',
    onClose,
    onSave,
}) => {
    const [rawValue, setRawValue] = useState('');
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (isOpen) {
            setRawValue(currentRawValue ?? definition?.default_value ?? '');
            setError(null);
        }
    }, [isOpen, currentRawValue, definition]);

    const options = useMemo(() => {
        if (!definition) return [];
        if (definition.type === 'bool') return ['true', 'false'];
        return parseValidValues(definition.valid_values);
    }, [definition]);

    const useSelect = !!definition && (definition.type === 'bool' || options.length > 0);

    const handleClose = useCallback(() => {
        setError(null);
        onClose();
    }, [onClose]);

    const handleSave = useCallback(async () => {
        if (!definition) return;
        const validation = validateSettingValue(definition, rawValue);
        if (!validation.ok) {
            setError(validation.message);
            return;
        }
        setError(null);
        try {
            await onSave(validation.normalized);
        } catch (err: any) {
            // Server-side truth: the 400 diagnostics message carries the
            // remediation text (applies_to refusals, unknown key, …) — show it verbatim.
            setError(err?.message ?? 'Failed to save setting');
        }
    }, [definition, rawValue, onSave]);

    if (!definition) return null;

    return (
        <Modal
            isOpen={isOpen}
            onClose={handleClose}
            title={definition.key}
            description={[scopeLabel, settingAppliesToLabel(definition.applies_to)].filter(Boolean).join(' · ')}
            size="sm"
            icon="Settings"
            actions={
                <ModalActions>
                    <Button variant="soft" color="rose" size="sm" onClick={handleClose} disabled={saving}>
                        Cancel
                    </Button>
                    <Button variant="soft" color={themeColor} size="sm" loading={saving} onClick={() => void handleSave()}>
                        Save
                    </Button>
                </ModalActions>
            }
        >
            <Panel variant="glass" padding="xs" backgroundColor="white">
                <FormLayout columns={1}>
                    {definition.description && (
                        <p className="text-xs text-neutral-500 dark:text-neutral-400">{definition.description}</p>
                    )}

                    <FormField label="Value" required>
                        {useSelect ? (
                            <Select
                                tone={themeColor}
                                value={rawValue}
                                onChange={(e) => {
                                    setRawValue(e.target.value);
                                    if (error) setError(null);
                                }}
                                validationStatus={error ? 'error' : 'none'}
                            >
                                <option value="" disabled>
                                    Select a value
                                </option>
                                {options.map((opt) => (
                                    <option key={opt} value={opt}>
                                        {opt}
                                    </option>
                                ))}
                                {/* Allow values outside the allow-list only when the stored value already is one (defensive). */}
                                {currentRawValue !== undefined && !options.includes(currentRawValue) && currentRawValue !== '' && (
                                    <option value={currentRawValue}>{currentRawValue} (stored)</option>
                                )}
                            </Select>
                        ) : (
                            <Input
                                tone={themeColor}
                                value={rawValue}
                                onChange={(e) => {
                                    setRawValue(e.target.value);
                                    if (error) setError(null);
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter') void handleSave();
                                    if (e.key === 'Escape') handleClose();
                                }}
                                placeholder={definition.default_value || 'Value'}
                                validationStatus={error ? 'error' : 'none'}
                            />
                        )}
                    </FormField>

                    <div className="text-xs text-neutral-400 dark:text-neutral-500">
                        Default: <span className="font-mono">{definition.default_value === '' ? '(empty)' : definition.default_value}</span>
                        {currentRawValue !== undefined && (
                            <>
                                {' · '}Current stored: <span className="font-mono">{currentRawValue === '' ? '(empty)' : currentRawValue}</span>
                            </>
                        )}
                    </div>

                    {definition.requires_restart && (
                        <Alert
                            color="amber"
                            variant="subtle"
                            title="Restart required"
                            description="This key only takes effect after the service restarts. The change is stored and will apply on the next restart."
                        />
                    )}

                    {error && <p className="text-xs text-rose-500 whitespace-pre-wrap">{error}</p>}
                </FormLayout>
            </Panel>
        </Modal>
    );
};

export default SettingEditorModal;
