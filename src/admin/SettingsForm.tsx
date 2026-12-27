'use client';
/**
 * The Settings screen's form for the site's own settings (defineSettings): a
 * section per group, and one Save, which changes the site at once.
 */
import { useEffect, useState, useTransition, type FormEvent } from 'react';
import type { PageIssue } from '../document.ts';
import { checkSettings, settingsForEditing, type AnySettings, type StoredSettings } from '../settings.ts';
import type { SaveSettingsResult } from '../supabase/settings.ts';
import type { BoxMap } from '../content-type.ts';
import { FieldMapForm, type FormContext } from './fields.tsx';
import { humanize } from './state.ts';

export interface SettingsFormProps {
  definition: AnySettings;
  /** As stored (getStoredSettings). */
  values: StoredSettings;
  /** 0 when never saved. */
  version: number;
  /** What the fields' controls need: colors, the page picker, the media library, icons. */
  context: Omit<FormContext, 'issues' | 'readOnly'>;
  /** Saves them (a server action that calls `saveSettings`). */
  onSave: (input: { values: StoredSettings; expectedVersion: number }) => Promise<SaveSettingsResult>;
}

export function SettingsForm({ definition, values: initial, version: initialVersion, context, onSave }: SettingsFormProps) {
  const [values, setValues] = useState(() => settingsForEditing(definition, initial));
  const [version, setVersion] = useState(initialVersion);
  const [issues, setIssues] = useState<PageIssue[]>([]);
  const [dirty, setDirty] = useState(false);
  const [status, setStatus] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [saving, startSaving] = useTransition();

  // Warn before leaving with unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const save = (event: FormEvent) => {
    event.preventDefault();
    // The server's own checks, first, so errors show without a round trip.
    const check = checkSettings(definition, values);
    if (!check.ok) {
      setIssues(check.issues);
      setStatus({ kind: 'error', text: 'Not saved. Fix the errors above.' });
      return;
    }
    startSaving(async () => {
      try {
        const result = await onSave({ values, expectedVersion: version });
        setIssues(result.issues);
        if (!result.ok) {
          setStatus({ kind: 'error', text: result.reason === 'invalid' ? 'Not saved. Fix the errors above.' : result.message });
          return;
        }
        setValues(result.values);
        setVersion(result.version);
        setDirty(false);
        setStatus({ kind: 'success', text: 'Settings saved. The site shows them now.' });
      } catch (error) {
        setStatus({ kind: 'error', text: `Not saved: ${error instanceof Error ? error.message : String(error)}` });
      }
    });
  };

  return (
    <form className="cera-settings" onSubmit={save} noValidate>
      {/* Fields can't change while a save is on its way: what comes back replaces them. */}
      {Object.entries(definition.groups as BoxMap).map(([group, fields]) => (
        <section key={group} className="cera-section">
          <h2>{humanize(group)}</h2>
          <FieldMapForm
            fields={fields}
            value={values[group]}
            onChange={(value) => {
              setValues((previous) => ({ ...previous, [group]: value as Record<string, unknown> }));
              setDirty(true);
              setStatus(null);
            }}
            path={[group]}
            context={{ ...context, issues, readOnly: saving }}
          />
        </section>
      ))}
      {status && (
        <p className={`cera-status cera-status--${status.kind}`} role={status.kind === 'error' ? 'alert' : 'status'}>
          {status.text}
        </p>
      )}
      <div className="cera-settings__buttons">
        <button type="submit" className="cera-button cera-button--lg cera-button--primary" disabled={saving || !dirty}>
          {saving ? 'Saving…' : 'Save settings'}
        </button>
        <span className="cera-note">Saving changes the live site right away.</span>
      </div>
    </form>
  );
}
