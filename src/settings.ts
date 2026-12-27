/**
 * A site's settings: values the site has one of (its name, footer, contact
 * details, the address its emails come from), like Options in WordPress.
 *
 * They aren't content: there's no title, address, list, draft or publishing.
 * Each site defines its own in code, in groups of fields; the admin's
 * Settings screen edits them, and saving changes the site at once. They're
 * stored per site in cera_settings, apart from pages.
 *
 *   // sites/shop/settings.ts
 *   export const shopSettings = defineSettings({
 *     groups: {
 *       footer: { copyright: field.text(), instagram: field.url() },
 *       contactForm: { from: field.email({ label: 'Sends from' }) },
 *     },
 *   });
 *
 *   // sites/shop/site.tsx
 *   export const shopSite = defineSite({ key: 'shop', contentTypes, settings: shopSettings });
 *   // sites/shop/admin-client.tsx
 *   <AdminClient {...props} siteSettings={shopSettings} … />
 *   // anywhere on the site's server side
 *   const { footer } = await shop.loadSettings(shopSettings);
 */
import { defineContentType, type AnyContentType, type BoxMap } from './content-type.ts';
import { checkPage, preparePageForSave, readPage, type PageIssue, type PrepareResult } from './document.ts';
import type { InferFields } from './fields.ts';

/** Stored settings: values by group, then field. */
export type StoredSettings = Record<string, Record<string, unknown>>;

export interface SettingsConfig<Groups extends BoxMap> {
  /** The fields, in groups. Each group is a section of the Settings screen, headed by its name ("contactForm" → "Contact form"). */
  groups: Groups;
  /** The lowest role that sees and changes them. Default `editor`. */
  role?: 'editor' | 'admin';
}

export interface SettingsDefinition<Groups extends BoxMap = BoxMap> extends SettingsConfig<Groups> {
  role: 'editor' | 'admin';
}

/** Any site's settings definition. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnySettings = SettingsDefinition<any>;

/** The values a definition describes: `SettingsOf<typeof shopSettings>`. */
export type SettingsOf<Definition> = Definition extends SettingsDefinition<infer Groups> ? { [Group in keyof Groups]: InferFields<Groups[Group]> } : never;

export function defineSettings<const Groups extends BoxMap>(config: SettingsConfig<Groups>): SettingsDefinition<Groups> {
  return { ...config, role: config.role ?? 'editor' };
}

export type SettingsCheck = { ok: true; values: StoredSettings; issues: PageIssue[] } | { ok: false; issues: PageIssue[] };

// The field checks, defaults and cleaning are the ones pages get, which take
// groups of fields as a page's boxes. This page is only ever in memory.
const typeOf = (definition: AnySettings): AnyContentType => defineContentType({ name: 'cera_settings', label: 'Settings', boxes: definition.groups as BoxMap });
const pageOf = (values: unknown) => ({ id: 'settings', contentType: 'cera_settings', slug: 'settings', title: 'Settings', boxes: values ?? {}, panels: [] });

/** A page's issue as a setting's: its path is [group, field, …]. */
const issueOf = (issue: PageIssue): PageIssue => (issue.path[0] === 'boxes' ? { ...issue, path: issue.path.slice(1) } : issue);
function checked(result: PrepareResult): SettingsCheck {
  const issues = result.issues.map(issueOf);
  return result.ok ? { ok: true, values: result.page.boxes as StoredSettings, issues } : { ok: false, issues };
}

/** Stored values as the site uses them: defaults filled in, a value that no longer fits its field left out. Never throws over a value. */
export function readSettings<Definition extends AnySettings>(definition: Definition, stored: unknown): SettingsOf<Definition> {
  const values = typeof stored === 'object' && stored !== null && !Array.isArray(stored) ? stored : {};
  return readPage(typeOf(definition), pageOf(values)).page.boxes as SettingsOf<Definition>;
}

/** Stored values as the Settings screen shows them: with the defaults the site is using, and nothing left out, valid or not. */
export function settingsForEditing(definition: AnySettings, stored: StoredSettings): StoredSettings {
  return (checkPage(typeOf(definition), pageOf(stored), 'draft').page?.boxes as StoredSettings | undefined) ?? stored;
}

/** The checks a save runs, without the cleaning: what the Settings screen runs in the browser first. */
export function checkSettings(definition: AnySettings, values: unknown): SettingsCheck {
  return checked(checkPage(typeOf(definition), pageOf(values), 'publish'));
}

/** Checks values and cleans their rich text and SVGs: what to store. Groups and fields the definition doesn't have are kept. */
export async function prepareSettings(definition: AnySettings, values: unknown): Promise<SettingsCheck> {
  return checked(await preparePageForSave(typeOf(definition), pageOf(values), { mode: 'publish' }));
}
