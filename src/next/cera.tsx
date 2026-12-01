/**
 * The whole admin, the public site's pages and menus, and Cera's route
 * handlers, from one call. A site keeps a few short files in `app/` and its
 * settings in `cera/`:
 *
 *   // cera/server.tsx
 *   import 'server-only';
 *   export const cera = createCera({ contentTypes, views, Client: CeraAdminClient, mail: smtpMail() });
 *
 *   // cera/actions.ts: the admin's one server action
 *   'use server';
 *   export async function ceraAction(name, ...args) { return cera.runAction(name, args); }
 *
 *   // app/(site)/[[...path]]/page.tsx: every page of the site
 *   export default cera.SitePage;
 *   export const generateMetadata = cera.siteMetadata;
 *   export const dynamic = 'force-dynamic';
 *
 *   // app/admin/[[...path]]/page.tsx: every admin screen
 *   export default cera.Page;
 *   export const generateMetadata = cera.generateMetadata;
 *
 *   // app/api/cera/[...path]/route.ts: forms, search, preview, cleanup, the CSV export, signing out
 *   export const { GET, POST } = cera.routes;
 *
 * The site's layout shows menus with `cera.loadMenu('main')` (and NavMenu)
 * and the preview banner with `<cera.PreviewBanner />`.
 *
 * The Supabase clients and who is signed in come from the environment
 * (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
 * SUPABASE_SECRET_KEY) unless the site passes its own. Screens, handlers and
 * page loading live in the package, so updating Cera updates them. A site
 * adds screens of its own with `screens` and sidebar entries with `items`.
 */
import { cache, type ComponentType, type ReactNode } from 'react';
import { draftMode, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminPathOf, adminTitleOf, matchRoute, rootTypeOf, type AnyContentType } from '../content-type.ts';
import type { PageIssue } from '../document.ts';
import { approvalEmail, type ApprovalNotice } from '../approvals.ts';
import { CERA_ROLES, roleAtLeast } from '../roles.ts';
import { formType } from '../forms/form-type.ts';
import { iconType } from '../icons/icon-type.ts';
import { createIconLibrary, type IconLibrary } from '../icons/library.ts';
import { lucideIcons } from '../icons/lucide.ts';
import { menuType } from '../menus/menu-type.ts';
import type { MenuLink } from '../menus/model.ts';
import { mediaUrl } from '../media-url.ts';
import type { AdminScreenProps } from '../admin/AdminClient.tsx';
import { adminPage } from '../pages/admin-page.ts';
import { landingPage } from '../pages/landing-page.ts';
import { simplePage } from '../pages/simple-page.ts';
import { LandingPageView, SimplePageView } from '../pages/views.tsx';
import { findDraftPage, findPublishedPage, getApprovalSettings, getMenu, getRevisionPage, listCeraUsers, listPages, listSubmissions, supabaseIcons } from '../supabase/index.ts';
import { createAdminActions, type AdminActions, type AdminActionsOptions } from './admin-actions.ts';
import { createAdminScreens, type AdminItem, type ShellProps } from './admin-screens.tsx';
import { createStaffAuth, type StaffAuth, type Staff } from './auth.ts';
import { cacheLive, createLoadContexts, pagesChanged } from './cache.ts';
import { createCleanupHandler } from './cleanup.ts';
import { publicClientFromEnv, requiredEnv, serviceClientFromEnv } from './env.ts';
import { ExitPreviewLink } from './ExitPreviewLink.tsx';
import { createFormHandler, type FormHandlerOptions } from './forms.ts';
import { pageMetadata } from './metadata.ts';
import { createExitPreviewHandler, createPreviewHandler, previewedVersion, previewSecret } from './preview.ts';
import { createSearchHandler } from './search.ts';
import { createSubmissionsExportHandler } from './submissions.ts';
import { TeamScreen, teamItems } from './team.tsx';
import { defineViews, type ViewProps, type Views } from './views.ts';

/** One email Cera sends: what createCera's `mail` gets (cera/smtp's smtpMail makes one). */
export interface CeraEmail {
  to: string[];
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}

/** A screen of the site's own, at `<basePath>/<key>/…`, inside the admin's frame. */
export interface CeraScreen {
  /** Its title, for the browser tab. */
  title: string | ((path: string[]) => string);
  /** Draws it. `path` is what follows the key (e.g. ['about'] for /admin/team/about). Wrap the content in `Shell`. */
  render: (props: { staff: Staff; path: string[]; searchParams: Record<string, string | undefined>; Shell: ComponentType<ShellProps> }) => ReactNode | Promise<ReactNode>;
  /** The role it needs. Default: anyone with access. */
  role?: Staff['role'];
}

export interface CeraOptions<Types extends readonly AnyContentType[] = readonly AnyContentType[]> {
  contentTypes: Types;
  /**
   * Which component shows each routed type's pages on the site (`SitePage`),
   * by type name. Cera's landing and simple pages (cera/pages), and types
   * extended from them, have views already; naming one here replaces it.
   */
  views?: Views<Types>;
  /** Who is signed in (createStaffAuth's result). Default: createStaffAuth from NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. */
  auth?: Pick<StaffAuth, 'requireStaff' | 'userClient'>;
  /** Reads live pages: the anonymous (publishable key) client. Default: from the environment. */
  publicClient?: () => SupabaseClient;
  /** The secret-key client, for writes. Server only. Default: from the environment (SUPABASE_SECRET_KEY). */
  serviceClient?: () => SupabaseClient;
  /** The site's browser wrapper around AdminClient (it adds the content types and the server action). */
  Client: ComponentType<AdminScreenProps>;
  /**
   * The site's icon sets, in the picker's order; `draft` includes the site's
   * own icons' working copies. Default: the Icon type's icons (when the site
   * has it), then Lucide. `false` for none.
   */
  icons?: ((client: SupabaseClient, draft: boolean) => IconLibrary) | false;
  /**
   * Sends Cera's emails: form alerts and confirmations, and approval notices
   * (cera/smtp's smtpMail() sends them by SMTP). Without it, form emails are
   * logged and skipped, and approvals send none.
   */
  mail?: (emails: CeraEmail[]) => Promise<void>;
  /** The site's public address, for links in emails. Default: CERA_SITE_URL, else the Vercel production domain, else the request's own. */
  siteUrl?: () => string | undefined | Promise<string | undefined>;
  /** Sends form emails, instead of `mail` (createFormHandler's `sendEmails`). */
  sendEmails?: FormHandlerOptions['sendEmails'];
  /** Tells people about approvals, instead of `mail` (createAdminActions' `approvalChanged`). */
  approvalChanged?: AdminActionsOptions['approvalChanged'];
  /** Called after the live site changes. Default: pagesChanged(). */
  liveChanged?: () => void;
  /** Secrets, read per request. Defaults: CERA_PREVIEW_SECRET, CRON_SECRET and SUPABASE_SECRET_KEY. */
  secrets?: { preview?: () => string | undefined; cron?: () => string | undefined; forms?: () => string | undefined };
  /** Screens of the site's own, by the first part of their address. */
  screens?: Record<string, CeraScreen>;
  /** Sidebar entries for them, for this person (leave out what their role can't open). */
  items?: (staff: Staff) => AdminItem[] | Promise<AdminItem[]>;
  /** The order of the sidebar's groups. Default: Content, Library, Site. */
  sections?: readonly string[];
  /** The admin's address. Default `/admin`. */
  basePath?: string;
  /** Where `routes` is mounted. Default `/api/cera`. */
  apiPath?: string;
}

type Params = { params: Promise<{ path?: string[] }>; searchParams?: Promise<Record<string, string | string[] | undefined>> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUILT_IN = new Set(['login', 'account', 'users', 'settings', 'approvals', 'media', 'submissions']);
const SUBMISSIONS_BATCH = 50;

/** One value per name: the first of repeated ones. */
function flat(searchParams: Record<string, string | string[] | undefined>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(searchParams).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]));
}

export function createCera<const Types extends readonly AnyContentType[]>(options: CeraOptions<Types>) {
  const basePath = options.basePath ?? '/admin';
  const apiPath = options.apiPath ?? '/api/cera';
  const { contentTypes, Client } = options;
  const places = { basePath, apiPath };
  const publicClient = options.publicClient ?? publicClientFromEnv;
  const serviceClient = options.serviceClient ?? serviceClientFromEnv;
  // Made on first use, so a missing variable is reported then (not at build time).
  let envAuth: StaffAuth | undefined;
  const fromEnv = () =>
    (envAuth ??= createStaffAuth({
      url: requiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
      publishableKey: requiredEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'),
      signInPath: `${basePath}/login`,
      forbiddenPath: `${basePath}?error=forbidden`,
    }));
  const auth: Pick<StaffAuth, 'requireStaff' | 'userClient'> = options.auth ?? {
    userClient: () => fromEnv().userClient(),
    requireStaff: (minimum) => fromEnv().requireStaff(minimum),
  };
  const requireStaff = auth.requireStaff;
  const hasForms = contentTypes.some((contentType) => contentType.name === formType.name);
  const formsType = contentTypes.find((contentType) => contentType.name === formType.name);
  const iconsType = contentTypes.find((contentType) => contentType.name === iconType.name);
  const menusType = contentTypes.find((contentType) => contentType.name === menuType.name);
  const icons =
    options.icons === false
      ? undefined
      : (options.icons ?? ((client: SupabaseClient, draft: boolean) => createIconLibrary(iconsType ? [supabaseIcons(client, { draft }), lucideIcons] : [lucideIcons])));
  // Admin pages (cera/pages' adminPage, or a type extended from it) are read under Team.
  const adminPagesType = contentTypes.find((contentType) => rootTypeOf(contentType) === adminPage);
  const ownScreens: Record<string, CeraScreen> = {
    ...(adminPagesType && {
      team: { title: 'Team', render: (props) => <TeamScreen {...props} contentType={adminPagesType} basePath={basePath} /> },
    }),
    // The site's own; one called `team` replaces Cera's.
    ...options.screens,
  };
  for (const key of Object.keys(options.screens ?? {})) {
    if (BUILT_IN.has(key) || contentTypes.some((contentType) => adminPathOf(contentType) === key)) throw new Error(`createCera: the screen "${key}" has the same address as one of Cera's (${basePath}/${key}). Pick another key.`);
  }

  /** The site's public address, for links in emails. */
  async function siteUrl(): Promise<string> {
    const own = await options.siteUrl?.();
    if (own) return own;
    if (process.env.CERA_SITE_URL) return process.env.CERA_SITE_URL;
    if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
    try {
      const request = await headers();
      const host = request.get('x-forwarded-host') ?? request.get('host');
      if (host) return `${request.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https')}://${host}`;
    } catch {
      // Outside a request: no address to go by.
    }
    return 'http://localhost:3000';
  }

  const mail = options.mail;
  const sendEmails = options.sendEmails ?? mail;
  /** Approval notices by `mail`: one email per person, so recipients don't see each other's addresses. */
  const approvalChanged =
    options.approvalChanged ??
    (mail &&
      (async (notice: ApprovalNotice) => {
        const contentType = contentTypes.find((candidate) => candidate.name === notice.page.contentType);
        if (!contentType) return;
        const email = approvalEmail(notice, new URL(`${basePath}/${adminPathOf(contentType)}/${notice.page.id}`, await siteUrl()).href);
        if (!email) return;
        for (const to of email.to) await mail([{ to: [to], subject: email.subject, text: email.text, html: email.html }]);
      }));

  const actions = createAdminActions({
    contentTypes,
    staff: requireStaff,
    userClient: auth.userClient,
    serviceClient,
    ...(icons && { icons: (client: SupabaseClient) => icons(client, true) }),
    liveChanged: options.liveChanged ?? pagesChanged,
    approvalChanged,
    paths: { afterSignIn: basePath, signIn: `${basePath}/login` },
  });

  /** Cera's own sidebar entries, before the site's. */
  async function builtInItems(staff: Staff): Promise<AdminItem[]> {
    return [
      ...(await screens.approvalsItem(staff)),
      // Submissions are personal data: editors and admins only.
      ...(hasForms && roleAtLeast(staff.role, 'editor')
        ? [{ key: 'submissions', section: 'Content', label: 'Submissions', href: `${basePath}/submissions`, icon: 'inbox' as const, ...(formsType && { after: adminPathOf(formsType) }) }]
        : []),
      { key: 'media', section: 'Library', label: 'Media', href: `${basePath}/media`, icon: 'media' as const, ...(iconsType && { before: adminPathOf(iconsType) }) },
      ...(staff.role === 'admin'
        ? [
            { key: 'people', section: 'Site', label: 'People', href: `${basePath}/users`, icon: 'people' as const },
            { key: 'settings', section: 'Site', label: 'Settings', href: `${basePath}/settings`, icon: 'sliders' as const },
          ]
        : []),
      ...(adminPagesType && !options.screens?.team ? await teamItems(staff, adminPagesType, basePath) : []),
    ];
  }

  const screens = createAdminScreens({
    contentTypes,
    requireStaff,
    Editor: (props) => <Client screen="editor" icons={Boolean(icons)} {...places} {...props} />,
    signOut: `${apiPath}/sign-out`,
    items: async (staff) => [...(await builtInItems(staff)), ...((await options.items?.(staff)) ?? [])],
    sections: options.sections,
    basePath,
    submissionsHref: `${basePath}/submissions?form=`,
  });
  const { Shell } = screens;

  /** A screen's head: the breadcrumb and title. */
  const Head = ({ section, title, children }: { section: string; title: string; children?: ReactNode }) => (
    <div className="cera-screen__head">
      <div>
        <p className="cera-breadcrumb">{section}</p>
        <h1 className="cera-screen__title">{title}</h1>
      </div>
      {children}
    </div>
  );

  async function Account() {
    const staff = await requireStaff();
    return (
      <Shell staff={staff} active="account">
        <div className="cera-screen">
          <Head section="You" title="Account" />
          <section className="cera-section">
            <h2>Your password</h2>
            <p className="cera-note" style={{ marginBottom: 16 }}>
              Signed in as {staff.user.email}. If an admin gave you a temporary password, change it here.
            </p>
            <Client screen="password" {...places} />
          </section>
        </div>
      </Shell>
    );
  }

  async function People() {
    const staff = await requireStaff('admin');
    const users = await listCeraUsers(serviceClient());
    return (
      <Shell staff={staff} active="people">
        <div className="cera-screen">
          <Head section="Site" title="People" />
          <p className="cera-note">
            Admins add people and set roles. A role change applies to saving and publishing at once; someone already signed in may still see their old view of the admin
            until they sign in again (at most an hour).
          </p>
          <Client screen="users" users={users} currentUserId={staff.user.id} {...places} />
        </div>
      </Shell>
    );
  }

  async function Settings() {
    const staff = await requireStaff('admin');
    const [{ settings, version }, users] = await Promise.all([getApprovalSettings(staff.client), listCeraUsers(serviceClient())]);
    return (
      <Shell staff={staff} active="settings">
        <div className="cera-screen">
          <Head section="Site" title="Settings" />
          <Client
            screen="settings"
            settings={settings}
            version={version}
            types={contentTypes
              .filter((contentType) => contentType.publishable !== false)
              .map((contentType) => ({ name: contentType.name, title: adminTitleOf(contentType), ...(contentType.editRoles && { editRoles: contentType.editRoles }) }))}
            people={Object.fromEntries(CERA_ROLES.map((role) => [role, users.filter((user) => user.role === role).length]))}
            {...places}
          />
        </div>
      </Shell>
    );
  }

  async function Media() {
    const staff = await requireStaff();
    return (
      <Shell staff={staff} active="media">
        <div className="cera-screen">
          <Head section="Library" title="Media" />
          <Client screen="media" canEdit={roleAtLeast(staff.role, 'editor')} {...places} />
        </div>
      </Shell>
    );
  }

  /** What visitors sent through forms. Admins and editors only: it's personal data. */
  async function Submissions({ searchParams }: { searchParams: Record<string, string | undefined> }) {
    const staff = await requireStaff('editor');
    const formId = searchParams.form && UUID.test(searchParams.form) ? searchParams.form : undefined;
    const before = searchParams.before && !Number.isNaN(Date.parse(searchParams.before)) ? searchParams.before : undefined;
    const [forms, submissions] = await Promise.all([
      listPages(staff.client, { contentType: formType.name }),
      // One extra, to know whether there are older ones.
      listSubmissions(staff.client, { formId, before, limit: SUBMISSIONS_BATCH + 1 }),
    ]);
    const shown = submissions.slice(0, SUBMISSIONS_BATCH);
    const query = (extra: Record<string, string | undefined>) => {
      const params = new URLSearchParams(Object.entries({ form: formId, ...extra }).filter((entry): entry is [string, string] => Boolean(entry[1])));
      return params.size ? `?${params}` : '';
    };
    return (
      <Shell staff={staff} active="submissions">
        <div className="cera-screen">
          <Head section="Content" title="Submissions" />
          <Client
            key={`${formId ?? ''}-${before ?? ''}`}
            screen="submissions"
            submissions={shown}
            forms={forms.map((form) => ({ id: form.id, title: form.title, slug: form.slug }))}
            formId={formId}
            canDelete
            csvHref={`${apiPath}/submissions.csv${query({})}`}
            olderHref={submissions.length > SUBMISSIONS_BATCH ? `${basePath}/submissions${query({ before: shown[shown.length - 1]!.createdAt })}` : undefined}
            newestHref={before ? `${basePath}/submissions${query({})}` : undefined}
            {...places}
          />
        </div>
      </Shell>
    );
  }

  /** Every admin screen, by its address: `app/admin/[[...path]]/page.tsx` exports it. */
  async function Page({ params, searchParams }: Params) {
    const path = (await params).path ?? [];
    const query = flat((await searchParams) ?? {});
    const [first, second] = path;

    if (!first) {
      // The admin's home: the first content type's list, keeping ?error= and ?deleted=.
      const kept = new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined)).toString();
      redirect(kept ? `${screens.homePath}?${kept}` : screens.homePath);
    }
    if (path.length === 1) {
      switch (first) {
        case 'login':
          return <Client screen="login" notice={query.error === 'no-role' ? 'This account has no Cera role. Ask an admin to give it one.' : undefined} {...places} />;
        case 'account':
          return <Account />;
        case 'users':
          return <People />;
        case 'settings':
          return <Settings />;
        case 'approvals':
          return <screens.ApprovalsScreen />;
        case 'media':
          return <Media />;
        case 'submissions':
          return <Submissions searchParams={query} />;
      }
    }
    const own = Object.hasOwn(ownScreens, first) ? ownScreens[first] : undefined;
    if (own) {
      const staff = await requireStaff(own.role);
      return own.render({ staff, path: path.slice(1), searchParams: query, Shell });
    }
    if (path.length === 1) return <screens.ListScreen path={first} error={query.error} deleted={query.deleted} />;
    if (path.length === 2 && second === 'new') return <screens.NewScreen path={first} />;
    if (path.length === 2) return <screens.EditScreen path={first} id={second!} />;
    notFound();
  }

  /** Each screen's title, for the browser tab. */
  async function generateMetadata({ params }: Params): Promise<{ title: string }> {
    const path = (await params).path ?? [];
    const [first, second] = path;
    const titles: Record<string, string> = { login: 'Sign in', account: 'Account', users: 'People', settings: 'Settings', approvals: 'Approvals', media: 'Media', submissions: 'Submissions' };
    if (!first) return { title: 'Cera admin' };
    if (path.length === 1 && titles[first]) return { title: titles[first] };
    const own = Object.hasOwn(ownScreens, first) ? ownScreens[first] : undefined;
    if (own) return { title: typeof own.title === 'function' ? own.title(path.slice(1)) : own.title };
    return screens.metadataFor(first, path.length === 1 ? 'list' : second === 'new' ? 'new' : 'edit');
  }

  /* ---------------------------------------------------------------- */
  /* Route handlers                                                    */
  /* ---------------------------------------------------------------- */

  const secrets = {
    preview: options.secrets?.preview ?? (() => process.env.CERA_PREVIEW_SECRET),
    cron: options.secrets?.cron ?? (() => process.env.CRON_SECRET),
    forms: options.secrets?.forms ?? (() => process.env.SUPABASE_SECRET_KEY),
  };
  const forms = createFormHandler({
    client: serviceClient,
    secret: () => {
      const key = secrets.forms();
      if (!key) throw new Error('Missing environment variable SUPABASE_SECRET_KEY (or createCera secrets.forms).');
      return key;
    },
    sendEmails,
  });
  const search = createSearchHandler({
    client: publicClient,
    draftClient: serviceClient,
    isDraft: async () => (await draftMode()).isEnabled,
    contentTypes,
    cache: (key, run) => cacheLive(`search:${key}`, run)(),
  });
  const cleanup = createCleanupHandler({ client: serviceClient, secret: secrets.cron });
  // Outside tools preview with the shared secret (?secret=…&slug=about); the admin with its session, so the secret never reaches a browser.
  const draft = createPreviewHandler({ authorize: previewSecret(secrets.preview) });
  const preview = createPreviewHandler({ authorize: async () => Boolean(await requireStaff()) });
  const exitPreview = createExitPreviewHandler();
  const csv = createSubmissionsExportHandler({ client: async () => (await requireStaff('editor')).client });

  async function signOut(): Promise<Response> {
    await (await auth.userClient()).auth.signOut();
    return new Response(null, { status: 303, headers: { Location: `${basePath}/login` } });
  }

  type Handler = (request: Request) => Promise<Response>;
  const handlers: Record<string, { GET?: Handler; POST?: Handler }> = {
    forms: { GET: forms.GET, POST: forms.POST },
    search: { GET: search.GET },
    cleanup: { GET: cleanup.GET },
    draft: { GET: draft.GET },
    preview: { GET: preview.GET },
    'exit-preview': { GET: exitPreview.GET },
    'submissions.csv': { GET: csv.GET },
    'sign-out': { POST: signOut },
  };
  const dispatch = (method: 'GET' | 'POST') => async (request: Request, context: { params: Promise<{ path?: string[] }> }) => {
    const path = (await context.params).path ?? [];
    const route = path.length === 1 && Object.hasOwn(handlers, path[0]!) ? handlers[path[0]!] : undefined;
    if (!route) return new Response('Not found.', { status: 404 });
    const handler = route[method];
    return handler ? handler(request) : new Response('Method not allowed.', { status: 405, headers: { Allow: Object.keys(route).join(', ') } });
  };

  /**
   * Runs one of the admin's actions by name: the site's server action calls
   * it (a 'use server' file must be the site's). Every action checks who is
   * signed in and what their role allows itself.
   */
  async function runAction(name: string, args: unknown[]): Promise<unknown> {
    if (!Object.hasOwn(actions, name)) throw new Error(`Cera has no admin action "${name}".`);
    const action = actions[name as keyof AdminActions] as (...callArguments: unknown[]) => Promise<unknown>;
    return action(...(Array.isArray(args) ? args : []));
  }

  /* ---------------------------------------------------------------- */
  /* The public site                                                   */
  /* ---------------------------------------------------------------- */

  /** Cera's views for its own page types, by the type they're built on. */
  const builtInViews = new Map<AnyContentType, ComponentType<ViewProps<AnyContentType>>>([
    [landingPage, LandingPageView as ComponentType<ViewProps<AnyContentType>>],
    [simplePage, SimplePageView as ComponentType<ViewProps<AnyContentType>>],
  ]);
  const views = defineViews(contentTypes, {
    ...Object.fromEntries(contentTypes.flatMap((contentType) => (builtInViews.has(rootTypeOf(contentType)) ? [[contentType.name, builtInViews.get(rootTypeOf(contentType))!]] : []))),
    ...options.views,
  } as Views<Types>);
  /** How panels' `load` looks up linked pages, forms, icons and searches: live (cached) for visitors, working copies in draft mode. */
  const loadContext = createLoadContexts({ contentTypes, publicClient, serviceClient, ...(icons && { icons }) });

  const logIssue = (slug: string) => (issue: PageIssue) => console.warn(`cera: [${slug}] ${issue.severity} ${issue.code} at ${issue.path.join('.')}: ${issue.message}`);
  /** The content types routed at `route` (e.g. `/[slug]`). */
  const typesAt = (route: string) => views.routedTypes.filter((contentType) => contentType.route === route);
  // Live reads go through Next's data cache (tag cera:pages); publishing clears it. Issues are logged on a real read, not a cache hit.
  const publishedPage = cacheLive('routed-page', (route: string, slug: string) => findPublishedPage(publicClient(), typesAt(route), slug, { onIssue: logIssue(slug) }));

  /** Keyed by the address as a string, so the page and its metadata share one read per request. */
  const pageAt = cache(async (address: string) => {
    const match = matchRoute(views.routedTypes, address ? address.split('/') : []);
    if (!match) return null;
    const { types, slug } = match;
    const { isEnabled: draft } = await draftMode();
    const working = draft ? await findDraftPage(serviceClient(), types, slug, { onIssue: logIssue(slug) }) : await publishedPage(types[0]!.route!, slug);
    const wanted = draft && working ? await previewedVersion() : null;
    const old = wanted && wanted.pageId === working!.page.id ? await getRevisionPage(serviceClient(), types, wanted.pageId, wanted.version, { onIssue: logIssue(slug) }) : null;
    const found = old ?? working;
    if (!found) return null;
    const contentType = types.find((routedType) => routedType.name === found.type)!;
    if (!draft && contentType.hidden?.(found.page as never)) return null;
    return { ...found, draft, version: old ? wanted!.version : undefined };
  });

  /**
   * The page at an address, of whichever type is routed there (each type's
   * `route`; `/` is the page whose type's `url` gives it): the live revision
   * (cached), the working copy in draft mode, or an old version History asked
   * to preview. Null when there's nothing to show (nothing routed there,
   * missing, or hidden outside draft mode). `path` is the address's segments.
   */
  const loadPage = (path: readonly string[]) => pageAt(path.join('/'));

  /** Every page of the site, at the addresses its type's `route` gives it: `app/(site)/[[...path]]/page.tsx` exports it. */
  async function SitePage({ params }: Params) {
    const loaded = await loadPage((await params).path ?? []);
    if (!loaded) notFound();
    const View = views.viewFor(loaded.type);
    return <View page={loaded.page as never} contentType={views.typeOf(loaded.type)} loadContext={loadContext(loaded.draft)} />;
  }

  /** Each page's title, description, image and robots (the type's `seo`). */
  async function siteMetadata({ params }: Params) {
    const loaded = await loadPage((await params).path ?? []);
    return loaded ? pageMetadata(views.typeOf(loaded.type), loaded.page as never, { mediaUrl }) : {};
  }

  /** Live menus go through the data cache with the pages, so publishing a menu or a page it links to refreshes them. */
  const liveMenu = cacheLive('menu', (slug: string) => {
    const client = publicClient();
    return getMenu(client, menusType!, slug, { contentTypes, ...(icons && { icons: icons(client, false) }) });
  });

  /**
   * The menu with this ID (the Menu ID in the admin) as links: live, or the
   * working copy in draft-mode preview (or the version History or an
   * approval asked to preview). Empty when there's no such menu.
   */
  const loadMenu = cache(async (slug: string): Promise<MenuLink[]> => {
    if (!menusType) throw new Error('createCera: loadMenu needs the Menu content type (menuType from @lateraltranslucence/cera/menus) in contentTypes.');
    const { isEnabled: draft } = await draftMode();
    if (!draft) return liveMenu(slug);
    const client = serviceClient();
    return getMenu(client, menusType, slug, { contentTypes, draft: true, version: await previewedVersion(), ...(icons && { icons: icons(client, true) }) });
  });

  /** Says so in draft-mode preview, with a link out of it. Nothing otherwise. Styled by `.draft-banner`. */
  async function PreviewBanner() {
    const { isEnabled: draft } = await draftMode();
    if (!draft) return null;
    const version = await previewedVersion();
    return (
      <div className="draft-banner" role="status">
        {version ? `Previewing version ${version.version} of a page, from its history. Other pages show unpublished changes.` : 'Previewing unpublished changes.'}{' '}
        <ExitPreviewLink endpoint={`${apiPath}/exit-preview`} />
      </div>
    );
  }

  return {
    Page,
    generateMetadata,
    routes: { GET: dispatch('GET'), POST: dispatch('POST') },
    runAction,
    actions,
    screens,
    SitePage,
    siteMetadata,
    loadPage,
    loadMenu,
    loadContext,
    PreviewBanner,
    views,
  };
}

export type Cera = ReturnType<typeof createCera>;
