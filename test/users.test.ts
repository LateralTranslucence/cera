// Managing people: listing, adding with a temporary password, setting roles per site, and the lockout guards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PGlite } from '@electric-sql/pglite';
import { CERA_ROLES, createCeraUser, getOwnRole, listCeraUsers, putCeraMember, setCeraRole, temporaryPassword } from '../src/supabase/index.ts';
import { addNetworkAdmin, addSite, addUser, createTestDb, fakeServer, fakeSupabase } from './support/db.ts';

type Role = 'admin' | 'editor' | 'author' | 'viewer';

/** An account with an email and, with `role`, that role on a site (the default site unless one is named). */
async function person(db: PGlite, email: string, role: Role | null = null, site?: string): Promise<string> {
  const id = await addUser(db, role, site);
  await db.query('update auth.users set email = $2 where id = $1', [id, email]);
  return id;
}

const roleRows = async (db: PGlite, user: string) =>
  (await db.query<{ key: string; role: string }>('select s.key, m.role from public.cera_members m join public.cera_sites s on s.id = m.site_id where m.user_id = $1 order by s.key', [user])).rows;

test('temporary passwords: long, unambiguous characters, different every time', () => {
  const password = temporaryPassword();
  assert.equal(password.length, 20);
  assert.match(password, /^[a-km-zA-HJ-NP-Z2-9]+$/);
  assert.notEqual(password, temporaryPassword());
});

test('the list puts people with access first, by role, then everyone else', async () => {
  const db = await createTestDb();
  await person(db, 'zed@cera.test');
  await person(db, 'eve@cera.test', 'editor');
  await person(db, 'amy@cera.test', 'admin');
  await person(db, 'bob@cera.test', 'viewer');
  const service = fakeServer(db);

  const list = await listCeraUsers(service);
  assert.deepEqual(
    list.map((user) => [user.email, user.role]),
    [
      ['amy@cera.test', 'admin'],
      ['eve@cera.test', 'editor'],
      ['bob@cera.test', 'viewer'],
      ['zed@cera.test', null],
    ],
  );
  assert.deepEqual(
    (await listCeraUsers(service, { members: true })).map((user) => user.email),
    ['amy@cera.test', 'eve@cera.test', 'bob@cera.test'],
  );
  assert.deepEqual([...CERA_ROLES], ['admin', 'editor', 'author', 'viewer']);
});

test('a role claimed in app_metadata counts for nothing', async () => {
  const db = await createTestDb();
  const id = await person(db, 'old@cera.test');
  await db.query(`update auth.users set raw_app_meta_data = '{"cera_role":"admin"}' where id = $1`, [id]);
  assert.equal((await listCeraUsers(fakeServer(db))).find((user) => user.id === id)?.role, null);
  assert.equal(await getOwnRole(fakeSupabase(db, 'authenticated', { sub: id, app_metadata: { cera_role: 'admin' } })), null);
});

test('each site has its own list, and a network admin is an admin on all of them', async () => {
  const db = await createTestDb();
  const shop = await addSite(db, 'shop');
  const amy = await person(db, 'amy@cera.test', 'admin');
  const sam = await person(db, 'sam@cera.test', 'editor', shop);
  const root = await addNetworkAdmin(db);
  await db.query('update auth.users set email = $2 where id = $1', [root, 'root@cera.test']);
  const service = fakeServer(db);

  const onDefault = await listCeraUsers(service, { members: true });
  assert.deepEqual(onDefault.map((user) => [user.email, user.role, user.networkAdmin === true]), [
    ['amy@cera.test', 'admin', false],
    ['root@cera.test', 'admin', true],
  ]);
  const onShop = await listCeraUsers(service, { site: shop, members: true });
  assert.deepEqual(onShop.map((user) => [user.email, user.role]), [
    ['root@cera.test', 'admin'],
    ['sam@cera.test', 'editor'],
  ]);

  // Their own role, as sign-in reads it: per site, the default site when none is named.
  const asSam = fakeSupabase(db, 'authenticated', { sub: sam });
  assert.equal(await getOwnRole(asSam), null);
  assert.equal(await getOwnRole(asSam, shop), 'editor');
  assert.equal(await getOwnRole(fakeSupabase(db, 'authenticated', { sub: amy })), 'admin');
  assert.equal(await getOwnRole(fakeSupabase(db, 'authenticated', { sub: amy }), shop), null);
  assert.equal(await getOwnRole(fakeSupabase(db, 'authenticated', { sub: root }), shop), 'admin');
  // Someone signed out can't ask at all.
  await assert.rejects(getOwnRole(fakeSupabase(db, 'anon')), { code: '42501' });
});

test('adding someone creates a confirmed account with the role and returns the password once', async () => {
  const db = await createTestDb();
  const amy = await person(db, 'amy@cera.test', 'admin');
  const service = fakeServer(db);

  const added = await createCeraUser(service, { email: '  New.Person@Example.COM ', role: 'editor' }, { actingUserId: amy });
  assert.equal(added.ok, true, JSON.stringify(added));
  if (!added.ok) return;
  assert.equal(added.user.email, 'new.person@example.com');
  assert.equal(added.user.role, 'editor');
  assert.equal(added.password?.length, 20);
  assert.equal(service.passwords.get(added.user.id), added.password);
  assert.deepEqual(await roleRows(db, added.user.id), [{ key: 'default', role: 'editor' }]);
  // Nothing about the role is kept on the account itself.
  const { rows } = await db.query<{ raw_app_meta_data: Record<string, unknown> }>('select raw_app_meta_data from auth.users where id = $1', [added.user.id]);
  assert.deepEqual(rows[0]!.raw_app_meta_data, { provider: 'email' });

  const again = await createCeraUser(service, { email: 'new.person@example.com', role: 'viewer' }, { actingUserId: amy });
  assert.deepEqual(again, { ok: false, message: 'That email already has a role here. Change it in the list instead.' });
  assert.equal((await createCeraUser(service, { email: 'not an email', role: 'editor' }, { actingUserId: amy })).ok, false);
  assert.equal((await createCeraUser(service, { email: 'x@y.test', role: 'owner' as 'admin' }, { actingUserId: amy })).ok, false);
});

test('someone with an account on another site is added without a new password', async () => {
  const db = await createTestDb();
  const shop = await addSite(db, 'shop');
  const amy = await person(db, 'amy@cera.test', 'admin');
  const sam = await person(db, 'sam@cera.test', 'admin', shop);
  const service = fakeServer(db);

  const added = await createCeraUser(service, { email: 'sam@cera.test', role: 'author' }, { actingUserId: amy });
  assert.equal(added.ok, true, JSON.stringify(added));
  if (!added.ok) return;
  assert.equal(added.user.id, sam);
  assert.equal(added.password, undefined);
  assert.deepEqual(await roleRows(db, sam), [
    { key: 'default', role: 'author' },
    { key: 'shop', role: 'admin' },
  ]);
});

test('only a site’s admins add people to it, and a refusal creates no account', async () => {
  const db = await createTestDb();
  const shop = await addSite(db, 'shop');
  const amy = await person(db, 'amy@cera.test', 'admin');
  const eve = await person(db, 'eve@cera.test', 'editor');
  const service = fakeServer(db);
  const count = async () => Number((await db.query<{ n: string }>('select count(*) as n from auth.users')).rows[0]!.n);
  const before = await count();

  const refused = { ok: false, message: 'Only this site’s admins can add people and change roles.' };
  assert.deepEqual(await createCeraUser(service, { email: 'new@cera.test', role: 'viewer' }, { actingUserId: eve }), refused);
  // An admin of one site is nobody on another.
  assert.deepEqual(await createCeraUser(service, { email: 'new@cera.test', role: 'viewer' }, { actingUserId: amy, site: shop }), refused);
  assert.deepEqual(await setCeraRole(service, { userId: eve, role: 'admin' }, { actingUserId: amy, site: shop }), refused);
  assert.equal(await count(), before);

  // Asking as a signed-in person can't make a network admin.
  const added = await createCeraUser(service, { email: 'new@cera.test', role: 'admin' }, { actingUserId: amy, networkAdmin: true });
  assert.equal(added.ok && added.user.networkAdmin, undefined);
});

test('roles change and access to a site can be removed; other sites keep theirs', async () => {
  const db = await createTestDb();
  const shop = await addSite(db, 'shop');
  const amy = await person(db, 'amy@cera.test', 'admin');
  const eve = await person(db, 'eve@cera.test', 'editor');
  const service = fakeServer(db);
  await putCeraMember(service, { userId: eve, role: 'viewer', site: shop });

  const promoted = await setCeraRole(service, { userId: eve, role: 'admin' }, { actingUserId: amy });
  assert.equal(promoted.ok && promoted.user.role, 'admin');
  assert.deepEqual(await roleRows(db, eve), [
    { key: 'default', role: 'admin' },
    { key: 'shop', role: 'viewer' },
  ]);
  const removed = await setCeraRole(service, { userId: eve, role: null }, { actingUserId: amy });
  assert.equal(removed.ok && removed.user.role, null);
  assert.deepEqual(await roleRows(db, eve), [{ key: 'shop', role: 'viewer' }]);
});

test('guards: not your own role, not the last admin, not an unknown role or account', async () => {
  const db = await createTestDb();
  const amy = await person(db, 'amy@cera.test', 'admin');
  const eve = await person(db, 'eve@cera.test', 'admin');
  const service = fakeServer(db);

  const own = await setCeraRole(service, { userId: amy, role: 'editor' }, { actingUserId: amy });
  assert.deepEqual(own, { ok: false, message: 'You can’t change your own role. Ask another admin.' });

  // Two admins: one can be demoted. The other is then the last, and can't change their own role.
  assert.equal((await setCeraRole(service, { userId: eve, role: 'editor' }, { actingUserId: amy })).ok, true);
  assert.equal((await setCeraRole(service, { userId: amy, role: null }, { actingUserId: amy })).ok, false);
  // The database's own guard, should two admins act at once.
  await db.query(`update public.cera_members set role = 'admin' where user_id = $1`, [eve]);
  await db.query(`create or replace function public.cera_user_role(p_user uuid, p_site uuid) returns text language sql as $$ select 'admin' $$`);
  await db.query(`update public.cera_members set role = 'editor' where user_id = $1`, [eve]);
  const last = await setCeraRole(service, { userId: amy, role: null }, { actingUserId: eve });
  assert.deepEqual(last, { ok: false, message: 'This is the only admin. Make someone else an admin first.' });

  assert.equal((await setCeraRole(service, { userId: eve, role: 'owner' as 'admin' }, { actingUserId: amy })).ok, false);
  assert.equal((await setCeraRole(service, { userId: crypto.randomUUID(), role: 'editor' }, { actingUserId: amy })).ok, false);
  assert.equal((await setCeraRole(service, { userId: 'nobody', role: 'editor' }, { actingUserId: amy })).ok, false);
});

test('setting a site up: a script adds the first account with no one signed in', async () => {
  const db = await createTestDb();
  const service = fakeServer(db);
  const first = await createCeraUser(service, { email: 'owner@cera.test', role: 'admin' }, { networkAdmin: true });
  assert.equal(first.ok, true, JSON.stringify(first));
  if (!first.ok) return;
  assert.equal(first.user.networkAdmin, true);
  assert.equal(first.password?.length, 20);
  assert.deepEqual(await roleRows(db, first.user.id), [{ key: 'default', role: 'admin' }]);
  // putCeraMember changes a role in place.
  await putCeraMember(service, { userId: first.user.id, role: 'editor' });
  assert.deepEqual(await roleRows(db, first.user.id), [{ key: 'default', role: 'editor' }]);
});
