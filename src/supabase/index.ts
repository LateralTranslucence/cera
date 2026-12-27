/**
 * `@lateraltranslucence/cera/supabase` — loading and saving pages.
 *
 * Which client to pass:
 *   - getPublishedPage: any client (anon is enough).
 *   - getPageForEditing / getDraftPage / listPages / pageHistory / pageLinks:
 *     a client signed in as a staff user (row-level security limits working
 *     copies to people with a Cera role).
 *   - savePage / unpublishPage / deletePage / restoreRevision: a service-role client, on the server only.
 *     `userId` must come from a verified session (e.g. supabase.auth.getUser()
 *     on the server), never from the request body. The database checks this
 *     user's role (an author for drafts, an editor or admin for the rest) and
 *     the content type's approval settings (see ./approvals.ts).
 *
 * In an install with several sites, name the site (`site`: its id) in each
 * call's options: reads then see only that site's pages, and a new page is
 * created there. Without it, reads aren't limited to a site and a new page
 * goes to the default site, which is right for an install with one site.
 * The database checks the user's role on the page's own site either way.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { pageUrl, type AnyContentType, type PageOf } from '../content-type.ts';
import { withBase } from '../sites.ts';
import type { LinkedPage, PageResolver } from '../panel.ts';
import {
  preparePageForSave,
  readPage,
  type PageIssue,
  type ReadOptions,
  type ReadResult,
  type SaveMode,
  type StoredPage,
} from '../document.ts';
import type { StoredPanel } from '../migrate.ts';

import type { ApprovalEvent, ApproverRole, PageApproval } from '../approvals.ts';
import { approvalComment, toApprovalEvents } from './approvals.ts';
import { CeraDatabaseError, fail } from './errors.ts';

export { mediaUrl } from '../media-url.ts';
export { formatBytes } from '../media.ts';
export { listSites } from './sites.ts';
export { addSite, cleanDomain, deleteSite, listNetworkAdmins, saveSite, setNetworkAdmin, setSiteDomains, type NetworkAdmin, type NetworkResult } from './network.ts';
export { devPrefix, hostName, matchSite, siteAddress, siteBase, withBase, type SiteInfo, type SiteMatch } from '../sites.ts';
export {
  addSubmission,
  claimConfirmation,
  createFormResolver,
  DEFAULT_FORM_ENDPOINT,
  deleteSubmissions,
  getDraftForm,
  getLiveForm,
  listSubmissions,
  submissionCounts,
  type AddSubmissionResult,
  type Submission,
} from './forms.ts';
export {
  decideApproval,
  getApprovalPage,
  getApprovalSettings,
  getPageApproval,
  pendingApprovals,
  saveApprovalSettings,
  withdrawApproval,
  type ApprovalDecision,
  type DecisionResult,
  type SettingsResult,
} from './approvals.ts';
export { getSettings, getStoredSettings, saveSettings, type SaveSettingsResult } from './settings.ts';
export { supabaseIcons } from './icons.ts';
export { getMenu, type GetMenuOptions } from './menus.ts';
export { createSearchResolver, DEFAULT_SEARCH_ENDPOINT, searchableText, searchedTypes } from './search.ts';
export { cleanUpUploads, deleteMedia, finishMediaUpload, listMedia, MEDIA_BUCKET, mediaPathFor, mediaUsage, prepareMediaUpload, replaceMedia, updateMedia } from './media.ts';
export {
  CERA_ROLE_LABELS,
  CERA_ROLES,
  createCeraUser,
  getOwnRole,
  isCeraRole,
  isNetworkAdmin,
  listCeraUsers,
  putCeraMember,
  setCeraRole,
  siteIdOrDefault,
  temporaryPassword,
  type CeraRole,
  type CeraUser,
  type CreateUserResult,
  type UserResult,
} from './users.ts';

const PAGE_COLUMNS = 'content_type, slug, title, boxes, panels';

interface PageRow {
  content_type: string;
  slug: string;
  title: string;
  boxes: Record<string, Record<string, unknown>>;
  panels: StoredPanel[];
}

/** What the read functions take: readPage's options, and the site to read from. */
export type PageReadOptions = Omit<ReadOptions, 'status'> & {
  /** The site's id. Without it, pages of every site the client may read. */
  site?: string;
};

/** Limits a query to a site's rows, when one is named. */
function onSite<Query>(query: Query, site: string | undefined): Query {
  return site ? (query as unknown as { eq(column: string, value: unknown): Query }).eq('site_id', site) : query;
}

function toStored(id: string, row: PageRow): StoredPage {
  return { id, contentType: row.content_type, slug: row.slug, title: row.title, boxes: row.boxes, panels: row.panels };
}

export { CeraDatabaseError };

/** The page as the save functions take it: with its content type's address scope (see `slugScope`). */
/** The reserved key that carries private boxes to the database (see the cera_private_boxes migration). */
const PRIVATE_KEY = '$private';

function forRpc(contentType: AnyContentType, stored: StoredPage, site?: string) {
  // A new page is created on this site; an existing one must be on it.
  const page = { ...stored, ...(site && { siteId: site }) };
  const names: readonly string[] = contentType.privateBoxes ?? [];
  if (names.length === 0) return { ...page, slugScope: contentType.slugScope ?? contentType.name };
  const boxes: Record<string, unknown> = {};
  const hidden: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(page.boxes ?? {})) (names.includes(name) ? hidden : boxes)[name] = value;
  return { ...page, boxes: { ...boxes, [PRIVATE_KEY]: hidden }, slugScope: contentType.slugScope ?? contentType.name };
}

/** A stored row's boxes with its private boxes put back, for the editor and restoring. */
function withPrivateBoxes(row: PageRow & { private_boxes?: PageRow['boxes'] | null }): PageRow {
  return { ...row, boxes: { ...(row.boxes ?? {}), ...(row.private_boxes ?? {}) } };
}

/**
 * A page's private boxes (a content type's `privateBoxes`): the live
 * version's by default, or the working copy's. Null when the page or its live
 * version doesn't exist. Service-role client only: visitors can't read them.
 */
export async function getPrivateBoxes(
  service: SupabaseClient,
  pageId: string,
  options: { from?: 'live' | 'working' } = {},
): Promise<Record<string, Record<string, unknown>> | null> {
  const request =
    options.from === 'working'
      ? service.from('cera_pages').select('private_boxes').eq('id', pageId)
      : service.from('cera_page_revisions').select('private_boxes').eq('page_id', pageId).eq('is_published', true);
  const { data, error } = await request.maybeSingle();
  if (error) fail(error);
  return data ? (((data as { private_boxes?: unknown }).private_boxes ?? {}) as Record<string, Record<string, unknown>>) : null;
}

/* ------------------------------------------------------------------ */
/* Reading                                                             */
/* ------------------------------------------------------------------ */

/** The live version of a page, for the public site. `null` if there is none. */
export async function getPublishedPage<Type extends AnyContentType>(
  client: SupabaseClient,
  contentType: Type,
  slug: string,
  { site, ...options }: PageReadOptions = {},
): Promise<ReadResult<PageOf<Type>> | null> {
  const { data, error } = await onSite(
    client.from('cera_page_revisions').select(`page_id, ${PAGE_COLUMNS}`).eq('content_type', contentType.name).eq('slug', slug).eq('is_published', true),
    site,
  ).maybeSingle();
  if (error) fail(error);
  if (!data) return null;
  const row = data as PageRow & { page_id: string };
  return readPage(contentType, toStored(row.page_id, row), { ...options, status: 'published' });
}

/** The working copy by slug, typed for rendering. For draft-mode preview. */
export async function getDraftPage<Type extends AnyContentType>(
  client: SupabaseClient,
  contentType: Type,
  slug: string,
  { site, ...options }: PageReadOptions = {},
): Promise<ReadResult<PageOf<Type>> | null> {
  const { data, error } = await onSite(client.from('cera_pages').select(`id, ${PAGE_COLUMNS}`).eq('content_type', contentType.name).eq('slug', slug), site).maybeSingle();
  if (error) fail(error);
  if (!data) return null;
  const row = data as PageRow & { id: string };
  return readPage(contentType, toStored(row.id, row), { ...options, status: 'draft' });
}

/** A page found among several content types; `type` names which one it is. */
export type FoundPage<Type extends AnyContentType> = Type extends AnyContentType ? ReadResult<PageOf<Type>> & { type: Type['name'] } : never;

/**
 * The live page at `slug` among several content types, for a route they
 * share (give them one `slugScope`, so at most one can hold the slug).
 * Plain data, so it can be cached; `type` says which content type it is.
 */
export async function findPublishedPage<const Types extends readonly AnyContentType[]>(
  client: SupabaseClient,
  contentTypes: Types,
  slug: string,
  { site, ...options }: PageReadOptions = {},
): Promise<FoundPage<Types[number]> | null> {
  const { data, error } = await onSite(
    client
      .from('cera_page_revisions')
      .select(`page_id, ${PAGE_COLUMNS}`)
      .in('content_type', contentTypes.map((type) => type.name))
      .eq('slug', slug)
      .eq('is_published', true),
    site,
  )
    .limit(1)
    .maybeSingle();
  if (error) fail(error);
  if (!data) return null;
  const row = data as PageRow & { page_id: string };
  const contentType = contentTypes.find((candidate) => candidate.name === row.content_type)!;
  return { ...readPage(contentType, toStored(row.page_id, row), { ...options, status: 'published' }), type: contentType.name } as FoundPage<Types[number]>;
}

/** Like `findPublishedPage`, for the working copies (draft-mode preview). */
export async function findDraftPage<const Types extends readonly AnyContentType[]>(
  client: SupabaseClient,
  contentTypes: Types,
  slug: string,
  { site, ...options }: PageReadOptions = {},
): Promise<FoundPage<Types[number]> | null> {
  const { data, error } = await onSite(
    client
      .from('cera_pages')
      .select(`id, ${PAGE_COLUMNS}`)
      .in('content_type', contentTypes.map((type) => type.name))
      .eq('slug', slug),
    site,
  )
    .limit(1)
    .maybeSingle();
  if (error) fail(error);
  if (!data) return null;
  const row = data as PageRow & { id: string };
  const contentType = contentTypes.find((candidate) => candidate.name === row.content_type)!;
  return { ...readPage(contentType, toStored(row.id, row), { ...options, status: 'draft' }), type: contentType.name } as FoundPage<Types[number]>;
}

/**
 * One saved version of a page, read like a working copy (status 'draft'):
 * previewing an old version from the admin's History. Null when the page has
 * no such version or it isn't one of these types. Service-role client only:
 * revisions other than the live one aren't public.
 */
export async function getRevisionPage<const Types extends readonly AnyContentType[]>(
  client: SupabaseClient,
  contentTypes: Types,
  pageId: string,
  version: number,
  { site, ...options }: PageReadOptions = {},
): Promise<FoundPage<Types[number]> | null> {
  const { data, error } = await onSite(client.from('cera_page_revisions').select(PAGE_COLUMNS).eq('page_id', pageId).eq('page_version', version), site).maybeSingle();
  if (error) fail(error);
  const row = data as PageRow | null;
  const contentType = row && contentTypes.find((candidate) => candidate.name === row.content_type);
  if (!row || !contentType) return null;
  return { ...readPage(contentType, toStored(pageId, row), { ...options, status: 'draft' }), type: contentType.name } as FoundPage<Types[number]>;
}

export interface EditablePage {
  /** Exactly as stored, unknown panels and keys included. Send it back to `savePage`. */
  page: StoredPage;
  /** Pass to `savePage` as `expectedVersion`. */
  version: number;
  published: boolean;
  /** The version that's live. */
  liveVersion?: number;
  /** The slug it's live at, which the working copy may have changed. */
  liveSlug?: string;
  /** Published, and the working copy differs from what's live. */
  unpublishedChanges: boolean;
  /** When the working copy was last saved. */
  updatedAt: string;
  /** A pending scheduled publish. */
  schedule?: PageSchedule;
}

/** A scheduled publish: `version` goes live at `at` (ISO time). `failed` explains one that couldn't. */
export interface PageSchedule {
  at: string;
  version: number;
}

/**
 * The working copy for the admin. Deliberately *not* run through `readPage`:
 * the editor must receive everything, so a save can't drop what it never saw.
 */
export async function getPageForEditing(client: SupabaseClient, contentType: AnyContentType, id: string, options: { site?: string } = {}): Promise<EditablePage | null> {
  const { data, error } = await onSite(
    client.from('cera_pages').select(`id, version, updated_at, private_boxes, ${PAGE_COLUMNS}`).eq('content_type', contentType.name).eq('id', id),
    options.site,
  ).maybeSingle();
  if (error) fail(error);
  if (!data) return null;
  // The editor edits private boxes like the rest.
  const row = withPrivateBoxes(data as PageRow) as PageRow & { id: string; version: number; updated_at: string };

  const live = await client.from('cera_page_revisions').select(`page_version, private_boxes, ${PAGE_COLUMNS}`).eq('page_id', id).eq('is_published', true).maybeSingle();
  if (live.error) fail(live.error);
  const liveRow = live.data ? (withPrivateBoxes(live.data as PageRow) as PageRow & { page_version: number }) : null;
  const content = (pageRow: PageRow) => JSON.stringify([pageRow.title, pageRow.slug, pageRow.boxes, pageRow.panels]);
  const pending = await client
    .from('cera_page_revisions')
    .select('page_version, scheduled_for')
    .eq('page_id', id)
    .eq('schedule_status', 'pending')
    .maybeSingle();
  if (pending.error) fail(pending.error);
  const schedule = pending.data as { page_version: number; scheduled_for: string } | null;

  return {
    page: toStored(row.id, row),
    version: row.version,
    published: liveRow !== null,
    liveVersion: liveRow?.page_version,
    ...(liveRow && { liveSlug: liveRow.slug }),
    unpublishedChanges: liveRow !== null && content(liveRow) !== content(row),
    updatedAt: row.updated_at,
    ...(schedule && { schedule: { at: schedule.scheduled_for, version: schedule.page_version } }),
  };
}

/**
 * Looks up linked pages for panels' `load` (e.g. Featured Post).
 *
 * - Live (`draft: false`): published revisions only, never hidden pages, so a
 *   panel can't leak a draft or an unpublished page. Any client works.
 * - Draft preview (`draft: true`): working copies, hidden pages included.
 *   Needs a client that can read them (a staff user, or the secret key on the
 *   server behind draft mode).
 *
 * Pages whose content type isn't in `contentTypes` are skipped, and with
 * `site`, so are pages of other sites.
 */
export function createPageResolver(
  client: SupabaseClient,
  contentTypes: readonly AnyContentType[],
  options: { draft: boolean; site?: string; /** What the site's addresses start with, when it's served under a path prefix: `/shop`. */ base?: string },
): PageResolver {
  const byName = new Map(contentTypes.map((contentType) => [contentType.name as string, contentType]));
  return {
    async byIds(ids) {
      const wanted = [...new Set(ids)].filter((id) => UUID.test(id));
      if (wanted.length === 0) return [];
      const { data, error } = options.draft
        ? await onSite(client.from('cera_pages').select(`id, ${PAGE_COLUMNS}`).in('id', wanted), options.site)
        : await onSite(client.from('cera_page_revisions').select(`page_id, ${PAGE_COLUMNS}`).in('page_id', wanted).eq('is_published', true), options.site);
      if (error) fail(error);

      const found = new Map<string, LinkedPage>();
      for (const row of data as Array<PageRow & { id?: string; page_id?: string }>) {
        const id = (row.page_id ?? row.id) as string;
        const contentType = byName.get(row.content_type);
        if (!contentType) continue;
        const { page } = readPage(contentType, toStored(id, row), { status: options.draft ? 'draft' : 'published' });
        if (!options.draft && contentType.hidden?.(page)) continue;
        found.set(id, {
          id,
          contentType: contentType.name,
          contentTypeLabel: contentType.label,
          slug: page.slug,
          title: page.title,
          url: withBase(options.base, pageUrl(contentType, page)),
          description: contentType.seo?.description?.(page) || undefined,
          image: contentType.seo?.image?.(page),
        });
      }
      return ids.map((id) => found.get(id)).filter((linkedPage): linkedPage is LinkedPage => linkedPage !== undefined);
    },
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface PageSummary {
  id: string;
  contentType: string;
  slug: string;
  title: string;
  version: number;
  updatedAt: string;
  /** Email of whoever saved last, when the caller may see it. */
  updatedBy?: string;
  panelCount: number;
  published: boolean;
  /** Published, and the saved working copy differs from what's live. */
  unpublishedChanges: boolean;
  schedule?: PageSchedule;
  /** Why the last scheduled publish didn't happen, if nothing newer is live. */
  scheduleFailed?: string;
  /** Waiting for this role's approval, or sent back and not yet answered. */
  approval?: { status: 'pending'; awaiting: ApproverRole } | { status: 'sent_back' };
}

type SummaryRow = {
  id: string;
  content_type: string;
  slug: string;
  title: string;
  version: number;
  updated_at: string;
  updated_by_email: string | null;
  panel_count: number;
  live_version: number | null;
  live_differs: boolean | null;
  scheduled_for: string | null;
  scheduled_version: number | null;
  schedule_failed: string | null;
  approval_status: 'pending' | 'sent_back' | null;
  approval_awaiting: ApproverRole | null;
};

/** Working copies for the admin's page list, sorted by title. Staff client (row-level security). */
export async function listPages(client: SupabaseClient, options: { contentType?: string; site?: string } = {}): Promise<PageSummary[]> {
  const { data, error } = await client.rpc('cera_page_summaries', { p_content_type: options.contentType ?? null, p_site: options.site ?? null });
  if (error) fail(error);
  return ((data as SummaryRow[] | null) ?? [])
    .map((row) => ({
      id: row.id,
      contentType: row.content_type,
      slug: row.slug,
      title: row.title,
      version: row.version,
      updatedAt: row.updated_at,
      ...(row.updated_by_email && { updatedBy: row.updated_by_email }),
      panelCount: row.panel_count,
      published: row.live_version !== null,
      unpublishedChanges: row.live_differs === true,
      ...(row.scheduled_for && row.scheduled_version !== null && { schedule: { at: row.scheduled_for, version: row.scheduled_version } }),
      ...(row.schedule_failed && { scheduleFailed: row.schedule_failed }),
      ...(row.approval_status === 'pending' && { approval: { status: 'pending' as const, awaiting: row.approval_awaiting ?? 'editor' } }),
      ...(row.approval_status === 'sent_back' && { approval: { status: 'sent_back' as const } }),
    }))
    .sort((first, second) => (first.title || first.slug).localeCompare(second.title || second.slug));
}

/* ------------------------------------------------------------------ */
/* Saving                                                              */
/* ------------------------------------------------------------------ */

export interface SaveOptions {
  /**
   * 'schedule' validates like 'publish', saves, and makes this version go
   * live at `publishAt`. 'submit' validates like 'publish', saves, and asks
   * for this version to be approved.
   */
  mode: SaveMode | 'schedule' | 'submit';
  /** For 'schedule': when the page goes live (an ISO time in the future). For 'submit': when the submitter would like it to; optional. */
  publishAt?: string;
  /** For 'submit': a note to whoever approves it. */
  note?: string;
  /** 0 to create a page; otherwise the `version` from `getPageForEditing`. */
  expectedVersion: number;
  /** The signed-in user, from a verified server-side session. */
  userId: string;
  /** The site's id: a new page is created there, and an existing page must be on it. Default: the default site, or the page's own. */
  site?: string;
}

export type SaveResult =
  /** `page` is what was stored: defaults filled in, panels upgraded, rich text sanitized. */
  | {
      ok: true;
      id: string;
      version: number;
      revisionId: string;
      page: StoredPage;
      issues: PageIssue[];
      /** After a 'submit' through createAdminActions: the request. */
      approval?: PageApproval;
    }
  | { ok: false; reason: 'invalid'; issues: PageIssue[] }
  /** `needs-approval`: someone else has to approve pages of this type (`mode: 'submit'`). */
  | { ok: false; reason: SaveFailure; message: string; issues: PageIssue[] };

type SaveFailure = 'conflict' | 'forbidden' | 'not-found' | 'slug-taken' | 'bad-time' | 'needs-approval';

const REASONS: Record<string, SaveFailure> = {
  CE409: 'conflict',
  '42501': 'forbidden',
  CE404: 'not-found',
  '23505': 'slug-taken',
  CE400: 'bad-time',
  CE423: 'needs-approval',
};

/**
 * Validates and saves a page (`mode: 'publish'` also makes it live).
 * Expected failures come back as `{ ok: false, reason }`; anything else throws.
 * `afterSave` errors are logged, not thrown: the page is already saved.
 */
export async function savePage<Type extends AnyContentType>(
  client: SupabaseClient,
  contentType: Type,
  raw: unknown,
  options: SaveOptions,
): Promise<SaveResult> {
  if (contentType.publishable === false && options.mode !== 'draft') {
    return {
      ok: false,
      reason: 'invalid',
      issues: [{ severity: 'error', code: 'invalid-page', path: [], message: `${contentType.label} pages are never published; save them instead.` }],
    };
  }
  const submit = options.mode === 'submit';
  const publishAt = options.mode === 'schedule' || (submit && options.publishAt) ? new Date(String(options.publishAt ?? '')) : null;
  if (publishAt && (Number.isNaN(publishAt.getTime()) || publishAt.getTime() <= Date.now())) {
    return { ok: false, reason: 'bad-time', message: 'Pick a time in the future.', issues: [] };
  }
  // A scheduled or submitted version must be ready to go live, so it's checked like a publish.
  const prepared = await preparePageForSave(contentType, raw, { mode: options.mode === 'draft' ? 'draft' : 'publish' });
  if (!prepared.ok) return { ok: false, reason: 'invalid', issues: prepared.issues };

  if (submit) {
    const { data, error } = await client.rpc('cera_submit_page', {
      p_page: forRpc(contentType, prepared.page, options.site),
      p_expected_version: options.expectedVersion,
      p_requested_for: publishAt?.toISOString() ?? null,
      p_note: approvalComment(options.note),
      p_user: options.userId,
    });
    // CE400 here: the type's approval was turned off (the time is checked above).
    if (error?.code === 'CE400') return { ok: false, reason: 'forbidden', message: `${contentType.label} pages don’t need approval any more. Reload the page.`, issues: prepared.issues };
    const saved = data as { id: string; version: number; revisionId: string } | null;
    return finishSave(contentType, prepared, saved && { id: saved.id, version: saved.version, revisionId: saved.revisionId }, error, 'draft');
  }

  const { data, error } = publishAt
    ? await client.rpc('cera_schedule_page', {
        p_page: forRpc(contentType, prepared.page, options.site),
        p_expected_version: options.expectedVersion,
        p_publish_at: publishAt.toISOString(),
        p_user: options.userId,
      })
    : await client.rpc('cera_save_page', {
        p_page: forRpc(contentType, prepared.page, options.site),
        p_expected_version: options.expectedVersion,
        p_publish: options.mode === 'publish',
        p_user: options.userId,
      });
  return finishSave(contentType, prepared, data, error, options.mode === 'publish' ? 'published' : 'draft');
}

/** Maps a save rpc's outcome to a SaveResult and runs the content type's `afterSave`. */
async function finishSave(
  contentType: AnyContentType,
  prepared: { page: StoredPage; issues: PageIssue[] },
  data: unknown,
  error: { code?: string; message: string } | null,
  status: 'published' | 'draft',
): Promise<SaveResult> {
  if (error) {
    const reason = error.code ? REASONS[error.code] : undefined;
    if (reason) return { ok: false, reason, message: error.message, issues: prepared.issues };
    fail(error);
  }
  const saved = data as { id: string; version: number; revisionId: string };

  const afterSave = contentType.hooks?.afterSave;
  if (afterSave) {
    try {
      const { page } = readPage(contentType, prepared.page, { status });
      await afterSave(page);
    } catch (hookError) {
      console.error(`cera: afterSave failed for page ${saved.id}`, hookError);
    }
  }

  return { ok: true, ...saved, page: prepared.page, issues: prepared.issues };
}

/** Takes a page off the live site, and cancels a pending scheduled publish. Service-role client only (see top of file). */
export async function unpublishPage(client: SupabaseClient, pageId: string, userId: string): Promise<void> {
  const { error } = await client.rpc('cera_unpublish_page', { p_page_id: pageId, p_user: userId });
  if (error) fail(error);
}

/** Cancels a page's pending scheduled publish. Service-role client only. */
export async function cancelSchedule(client: SupabaseClient, pageId: string, userId: string): Promise<void> {
  const { error } = await client.rpc('cera_cancel_schedule', { p_page_id: pageId, p_user: userId });
  if (error) fail(error);
}

/**
 * Publishes every scheduled version that's due; returns how many went live.
 * On Supabase a pg_cron job already runs this every minute (migration
 * 20261121000000); call it yourself only where pg_cron isn't available.
 * Service-role client only.
 */
export async function publishDuePages(client: SupabaseClient): Promise<number> {
  const { data, error } = await client.rpc('cera_publish_due');
  if (error) fail(error);
  return Number(data ?? 0);
}

/* ------------------------------------------------------------------ */
/* Deleting                                                            */
/* ------------------------------------------------------------------ */

export type DeletePageResult =
  | { ok: true; id: string; contentType: string; slug: string }
  /**
   * `live`: unpublish it first. `conflict`: someone saved it after the caller
   * loaded it. `in-use`: other records depend on it (a form's submissions).
   */
  | { ok: false; reason: 'live' | 'conflict' | 'forbidden' | 'not-found' | 'in-use'; message: string };

const DELETE_REASONS: Record<string, 'live' | 'conflict' | 'forbidden' | 'not-found' | 'in-use'> = {
  CE422: 'live',
  '23503': 'in-use',
  '23001': 'in-use',
  CE409: 'conflict',
  '42501': 'forbidden',
  CE404: 'not-found',
};

/**
 * Deletes a page and all its history, for good. Only a page that isn't live,
 * and only at `expectedVersion` (so nobody deletes changes they haven't seen).
 * Pages linking to it stop showing it; check `pageLinks` first to warn.
 * Service-role client only (see top of file).
 */
export async function deletePage(client: SupabaseClient, pageId: string, options: { expectedVersion: number; userId: string }): Promise<DeletePageResult> {
  const { data, error } = await client.rpc('cera_delete_page', { p_page_id: pageId, p_expected_version: options.expectedVersion, p_user: options.userId });
  if (error) {
    const reason = error.code ? DELETE_REASONS[error.code] : undefined;
    if (reason) return { ok: false, reason, message: error.message };
    fail(error);
  }
  return { ok: true, ...(data as { id: string; contentType: string; slug: string }) };
}

/** Another page that links to a page: `draft` when its working copy does, `live` when its published version does. */
export interface PageLink {
  id: string;
  title: string;
  slug: string;
  contentType: string;
  draft: boolean;
  live: boolean;
}

/** The other pages that link to a page (e.g. from a Featured Post panel). Staff client (row-level security). */
export async function pageLinks(client: SupabaseClient, pageId: string): Promise<PageLink[]> {
  const { data, error } = await client.rpc('cera_page_links', { p_page_id: pageId });
  if (error) fail(error);
  return (data as PageLink[] | null) ?? [];
}

/* ------------------------------------------------------------------ */
/* History                                                             */
/* ------------------------------------------------------------------ */

/** One saved version of a page. */
export interface PageRevision {
  version: number;
  /** How it was saved. A 'schedule' revision's `schedule` says whether it went live. */
  kind: 'draft' | 'submit' | 'publish' | 'schedule';
  title: string;
  slug: string;
  /** This is the version on the live site now. */
  live: boolean;
  createdAt: string;
  /** Email of whoever saved it, when the caller may see it. */
  createdBy?: string;
  schedule?: { at: string; status: 'pending' | 'published' | 'cancelled' | 'failed' };
  /** Saved by restoring this older version. */
  restoredFrom?: number;
  /** A submitted version: what happened to its request, oldest first. */
  approval?: ApprovalEvent[];
}

type HistoryRow = {
  page_version: number;
  kind: PageRevision['kind'];
  title: string;
  slug: string;
  is_published: boolean;
  created_at: string;
  created_by_email: string | null;
  scheduled_for: string | null;
  schedule_status: 'pending' | 'published' | 'cancelled' | 'failed' | null;
  restored_from: number | null;
  approval_events: unknown;
};

/**
 * A page's saved versions, newest first: `limit` of them (default 30, at most
 * 100), older than version `before` when given. Staff client (row-level security).
 */
export async function pageHistory(client: SupabaseClient, pageId: string, options: { before?: number; limit?: number } = {}): Promise<PageRevision[]> {
  const { data, error } = await client.rpc('cera_page_history', { p_page_id: pageId, p_before: options.before ?? null, p_limit: options.limit ?? 30 });
  if (error) fail(error);
  return ((data as HistoryRow[] | null) ?? []).map((row) => ({
    version: row.page_version,
    kind: row.kind,
    title: row.title,
    slug: row.slug,
    live: row.is_published,
    createdAt: row.created_at,
    ...(row.created_by_email && { createdBy: row.created_by_email }),
    ...(row.scheduled_for && row.schedule_status && { schedule: { at: row.scheduled_for, status: row.schedule_status } }),
    ...(row.restored_from !== null && { restoredFrom: row.restored_from }),
    ...(row.approval_events !== null && { approval: toApprovalEvents(row.approval_events) }),
  }));
}

/**
 * Deletes old draft revisions: each page keeps its newest `keep` drafts
 * (default 50) and anything younger than `olderThanDays` (default 30).
 * Published and scheduled versions, the live one and the current one are
 * never deleted. The database runs this daily where pg_cron is available.
 * Service-role client only. Returns how many were deleted.
 */
export async function pruneRevisions(client: SupabaseClient, options: { keep?: number; olderThanDays?: number } = {}): Promise<number> {
  const { data, error } = await client.rpc('cera_prune_revisions', { p_keep: options.keep ?? 50, p_older_than: `${options.olderThanDays ?? 30} days` });
  if (error) fail(error);
  return data as number;
}

/**
 * Restores an old version: its content becomes the working copy, saved as a
 * new draft (checked and upgraded like any draft save). The live page is
 * unchanged until someone publishes. Returns what a draft `savePage` would;
 * `not-found` when the page has no such version. Service-role client only.
 */
export async function restoreRevision<Type extends AnyContentType>(
  client: SupabaseClient,
  contentType: Type,
  pageId: string,
  version: number,
  options: { expectedVersion: number; userId: string; site?: string },
): Promise<SaveResult> {
  const { data: row, error: readError } = await onSite(
    client.from('cera_page_revisions').select(`private_boxes, ${PAGE_COLUMNS}`).eq('page_id', pageId).eq('page_version', version),
    options.site,
  ).maybeSingle();
  if (readError) fail(readError);
  if (!row || (row as PageRow).content_type !== contentType.name) {
    return { ok: false, reason: 'not-found', message: `This page has no version ${version}.`, issues: [] };
  }

  const prepared = await preparePageForSave(contentType, toStored(pageId, withPrivateBoxes(row as PageRow)), { mode: 'draft' });
  if (!prepared.ok) return { ok: false, reason: 'invalid', issues: prepared.issues };

  const { data, error } = await client.rpc('cera_restore_revision', {
    p_page: forRpc(contentType, prepared.page, options.site),
    p_from: version,
    p_expected_version: options.expectedVersion,
    p_user: options.userId,
  });
  return finishSave(contentType, prepared, data, error, 'draft');
}
