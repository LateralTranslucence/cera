import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createCera, type CeraOptions } from '../src/next/index.ts';
import { contentTypes } from '../examples/next-site/sites/default/content-types/index.ts';
import { defineContentType } from '../src/content-type.ts';
import { LandingPageView, SimplePageView } from '../src/pages/views.tsx';

const NOT_SIGNED_IN = new Error('not signed in');

function cera(overrides: Partial<CeraOptions> = {}) {
  const signedOut: string[] = [];
  const unused = () => {
    throw new Error('no client in this test');
  };
  const options: CeraOptions = {
    contentTypes,
    auth: {
      requireStaff: async () => {
        throw NOT_SIGNED_IN;
      },
      userClient: async () => ({ auth: { signOut: async () => void signedOut.push('signed out') } }) as unknown as SupabaseClient,
    },
    publicClient: unused,
    serviceClient: unused,
    Client: () => null,
    secrets: { preview: () => undefined, cron: () => 'cron secret', forms: () => 'forms secret' },
    ...overrides,
  };
  return { cera: createCera(options), signedOut };
}

const at = (path: string[]) => ({ params: Promise.resolve({ path }) });

/** Runs a screen's server components down to the first element that isn't one (what React would do). */
async function draw(node: unknown): Promise<unknown> {
  let current = await node;
  while (current && typeof current === 'object' && 'type' in current && typeof current.type === 'function' && 'props' in current) {
    current = await (current.type as (props: unknown) => unknown)(current.props);
  }
  return current;
}

test('createCera: the server action runs only the admin actions Cera defines', async () => {
  const { cera: admin } = cera();
  // A real action, which checks who is signed in first.
  await assert.rejects(admin.runAction('findPages', [{ contentType: 'landing_page' }]), NOT_SIGNED_IN);
  for (const name of ['nope', 'constructor', 'toString', '__proto__', 'hasOwnProperty', '']) {
    await assert.rejects(admin.runAction(name, []), /has no admin action/, name);
  }
});

test('createCera: routes go to the handler at their address, by method', async () => {
  const { cera: admin, signedOut } = cera();
  const request = (path: string, method = 'GET') => new Request(`http://localhost/api/cera/${path}`, { method });

  assert.equal((await admin.routes.GET(request('nope'), at(['nope']))).status, 404);
  assert.equal((await admin.routes.GET(request('search/more'), at(['search', 'more']))).status, 404);
  assert.equal((await admin.routes.GET(request(''), at([]))).status, 404);
  // Inherited names aren't routes either.
  assert.equal((await admin.routes.GET(request('constructor'), at(['constructor']))).status, 404);

  const wrongMethod = await admin.routes.POST(request('search', 'POST'), at(['search']));
  assert.equal(wrongMethod.status, 405);
  assert.equal(wrongMethod.headers.get('Allow'), 'GET');
  assert.equal((await admin.routes.GET(request('sign-out'), at(['sign-out']))).status, 405);

  // Outside tools' preview needs the secret; none is set, so nothing gets in.
  assert.equal((await admin.routes.GET(request('draft?slug=about'), at(['draft']))).status, 401);
  // Cleanup needs the cron secret.
  assert.equal((await admin.routes.GET(request('cleanup'), at(['cleanup']))).status, 401);
  // The CSV and the admin's preview need someone signed in.
  await assert.rejects(admin.routes.GET(request('submissions.csv'), at(['submissions.csv'])), NOT_SIGNED_IN);
  await assert.rejects(admin.routes.GET(request('preview?slug=about'), at(['preview'])), NOT_SIGNED_IN);

  const out = await admin.routes.POST(request('sign-out', 'POST'), at(['sign-out']));
  assert.equal(out.status, 303);
  assert.equal(out.headers.get('Location'), '/admin/login');
  assert.deepEqual(signedOut, ['signed out']);
});

test('createCera: a site screen may not take one of Cera’s addresses', () => {
  const screen = { title: 'Mine', render: () => null };
  for (const key of ['login', 'settings', 'media', 'pages', 'forms']) {
    assert.throws(() => cera({ screens: { [key]: screen } }), /same address/, key);
  }
  assert.doesNotThrow(() => cera({ screens: { team: screen } }));
});

test('createCera: screens need someone signed in, and each has a title', async () => {
  const { cera: admin } = cera({ screens: { team: { title: (path) => `Team: ${path.join('/')}`, render: () => null } } });
  for (const path of [['account'], ['settings'], ['media'], ['submissions'], ['pages'], ['pages', 'new'], ['team', 'about']]) {
    await assert.rejects(draw(admin.Page({ ...at(path), searchParams: Promise.resolve({}) })), NOT_SIGNED_IN, path.join('/'));
  }
  // Signing in is the one screen without a session.
  assert.ok(await admin.Page({ ...at(['login']), searchParams: Promise.resolve({ error: 'no-role' }) }));

  assert.deepEqual(await admin.generateMetadata(at(['login'])), { title: 'Sign in' });
  assert.deepEqual(await admin.generateMetadata(at(['team', 'about'])), { title: 'Team: about' });
  assert.deepEqual(await admin.generateMetadata(at(['settings'])), { title: 'Settings' });
});

test('createCera: without its own clients or sign-in, it reads the environment, when first needed', async () => {
  const saved = { url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY };
  delete process.env.NEXT_PUBLIC_SUPABASE_URL;
  delete process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  try {
    // Making it needs nothing (a build has no secrets).
    const site = createCera({ contentTypes, Client: () => null });
    // Signing out needs who is signed in: the missing setting is named.
    await assert.rejects(site.routes.POST(new Request('http://localhost/api/cera/sign-out', { method: 'POST' }), at(['sign-out'])), /Missing environment variable NEXT_PUBLIC_SUPABASE_URL/);
  } finally {
    if (saved.url !== undefined) process.env.NEXT_PUBLIC_SUPABASE_URL = saved.url;
    if (saved.key !== undefined) process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = saved.key;
  }
});

test('createCera: each routed type is shown by its view; Cera\'s page types have theirs; one without names what to add', () => {
  const View = () => null;
  const caseStudy = defineContentType({ name: 'case_study', label: 'Case Study', route: '/case-studies/[slug]', boxes: {} });
  const { cera: site } = cera({ contentTypes: [...contentTypes, caseStudy], views: { landing_page: View } } as Partial<CeraOptions>);
  // The site's own replaces Cera's.
  assert.equal(site.views.viewFor('landing_page'), View);
  // Cera's page types (simplePage is the package's here) get Cera's view.
  assert.equal(site.views.viewFor('simple_page'), SimplePageView);
  assert.throws(() => site.views.viewFor('case_study'), /"case_study" has a route but no view.*case_study: CaseStudyView/);

  // A type extended from Cera's landing page gets its view too, when the site names none.
  const { cera: plain } = cera();
  assert.equal(plain.views.viewFor('landing_page'), LandingPageView);
});

test('createCera: admin pages bring the Team screen; without them there is none', async () => {
  const { cera: withTeam } = cera();
  await assert.rejects(draw(withTeam.Page({ ...at(['team', 'style-guide']), searchParams: Promise.resolve({}) })), NOT_SIGNED_IN);
  assert.deepEqual(await withTeam.generateMetadata(at(['team', 'style-guide'])), { title: 'Team' });

  const { cera: noTeam } = cera({ contentTypes: contentTypes.filter((type) => type.name !== 'admin_page') });
  // With no admin pages, team is just an address that isn't a content type: not found.
  await assert.rejects(draw(noTeam.Page({ ...at(['team', 'style-guide']), searchParams: Promise.resolve({}) })), /NEXT_HTTP_ERROR_FALLBACK;404|NEXT_NOT_FOUND|not found/i);
});

test('createCera: loadMenu needs the Menu type', async () => {
  const { cera: withoutMenus } = cera({ contentTypes: contentTypes.filter((type) => type.name !== 'cera_menu') });
  await assert.rejects(withoutMenus.loadMenu('main'), /loadMenu needs the Menu content type/);
});
