/**
 * People with access to the admin: listing accounts, adding one, and setting
 * someone's role on a site. All of these need the secret-key client
 * (Supabase's auth admin API), so call them only from the server, with the
 * acting user's id from a verified session.
 *
 * A role is per site: a row in `cera_members` (the cera_sites migration).
 * A network admin (`app_metadata.cera_network_admin`, which users can't set
 * themselves) is an admin on every site. The database reads both fresh on
 * every check, so a change applies at once. Functions here take `site` (a
 * site's id); without it they mean the default site, which is the only one
 * an install with one site has.
 */
import type { SupabaseClient, User } from '@supabase/supabase-js';
import { CERA_ROLES, isCeraRole, type CeraRole, type CeraUser } from '../roles.ts';
import { fail } from './errors.ts';

export { CERA_ROLE_LABELS, CERA_ROLES, isCeraRole, type CeraRole, type CeraUser } from '../roles.ts';

/** Whether an account is an admin on every site. */
export function isNetworkAdmin(user: Pick<User, 'app_metadata'>): boolean {
  return user.app_metadata?.cera_network_admin === true;
}

/** The id of the site that was named, or of the default site. Staff or service-role client. */
export async function siteIdOrDefault(client: SupabaseClient, site?: string): Promise<string> {
  if (site) return site;
  const { data, error } = await client.from('cera_sites').select('id').eq('is_default', true).maybeSingle();
  if (error) fail(error);
  const id = (data as { id?: string } | null)?.id;
  if (!id) throw new Error('Cera: no site was named and there is no default site.');
  return id;
}

/**
 * The signed-in user's own role on a site (the default site when none is
 * named), read fresh from the database; null when they have none. Pass the
 * user's own client.
 */
export async function getOwnRole(client: SupabaseClient, site?: string): Promise<CeraRole | null> {
  const { data, error } = await client.rpc('cera_site_role', { p_site: site ?? null });
  if (error) fail(error);
  return isCeraRole(data) ? data : null;
}

export type UserResult = { ok: true; user: CeraUser } | { ok: false; message: string };
/** `password` is the new account's temporary one; an account that existed already keeps its own, so there is none. */
export type CreateUserResult = { ok: true; user: CeraUser; password?: string } | { ok: false; message: string };

/** An account with its role on one site: a network admin's is admin. */
const toCeraUser = (user: User, role: CeraRole | null): CeraUser => ({
  id: user.id,
  email: user.email ?? '',
  role: isNetworkAdmin(user) ? 'admin' : role,
  ...(isNetworkAdmin(user) && { networkAdmin: true }),
  createdAt: user.created_at,
  lastSignInAt: user.last_sign_in_at ?? undefined,
});

/** Every account in the install (Supabase lists them a page at a time). */
export async function everyAccount(service: SupabaseClient): Promise<User[]> {
  const users: User[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await service.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) fail(error);
    users.push(...data.users);
    if (data.users.length < 1000) break;
  }
  return users;
}

async function rolesOn(service: SupabaseClient, site: string): Promise<Map<string, CeraRole>> {
  const { data, error } = await service.from('cera_members').select('user_id, role').eq('site_id', site);
  if (error) fail(error);
  return new Map(((data ?? []) as Array<{ user_id: string; role: CeraRole }>).filter((row) => isCeraRole(row.role)).map((row) => [row.user_id, row.role]));
}

/**
 * Accounts with their role on a site: people with a role first, by role,
 * then by email. With `members`, only those with a role there (and network
 * admins); otherwise every account in the install.
 */
export async function listCeraUsers(service: SupabaseClient, options: { site?: string; members?: boolean } = {}): Promise<CeraUser[]> {
  const site = await siteIdOrDefault(service, options.site);
  const [accounts, roles] = await Promise.all([everyAccount(service), rolesOn(service, site)]);
  const users = accounts.map((user) => toCeraUser(user, roles.get(user.id) ?? null)).filter((user) => !options.members || user.role);
  const rank = (user: CeraUser) => (user.role ? CERA_ROLES.indexOf(user.role) : CERA_ROLES.length);
  return users.sort((first, second) => rank(first) - rank(second) || first.email.localeCompare(second.email));
}

/**
 * Gives an account a role on a site with no check of who is asking: for
 * scripts that set a site up (the seed, go-live), which have no signed-in
 * user. Everywhere else, use `setCeraRole`.
 */
export async function putCeraMember(service: SupabaseClient, input: { userId: string; role: CeraRole; site?: string }): Promise<void> {
  if (!isCeraRole(input.role)) throw new Error(`Cera: "${String(input.role)}" isn't a role.`);
  const site = await siteIdOrDefault(service, input.site);
  const { error } = await service
    .from('cera_members')
    .upsert({ site_id: site, user_id: input.userId, role: input.role, updated_at: new Date().toISOString() }, { onConflict: 'site_id,user_id' });
  if (error) fail(error);
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// No 0/O, 1/l/I: the password is read off a screen and typed.
const ALPHABET = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** A random temporary password: 20 characters, about 116 bits. */
export function temporaryPassword(length = 20): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
  let out = '';
  // Rejection sampling keeps every character equally likely.
  for (const byte of bytes) {
    if (byte < 256 - (256 % ALPHABET.length)) out += ALPHABET[byte % ALPHABET.length];
    if (out.length === length) return out;
  }
  return out + temporaryPassword(length - out.length);
}

/**
 * Adds a person to a site with a role. A new account is created confirmed,
 * with a temporary password returned once for the admin to pass on (the
 * person changes it after signing in). Someone who already has an account
 * (on another site, say) keeps it and its password, and gets the role here.
 *
 * `actingUserId` must be an admin of the site. Scripts that set a site up
 * leave it out; they may also pass `networkAdmin` to make the account an
 * admin of every site (the install's first account).
 */
export async function createCeraUser(
  service: SupabaseClient,
  input: { email: string; role: CeraRole },
  options: { site?: string; actingUserId?: string; networkAdmin?: boolean } = {},
): Promise<CreateUserResult> {
  const email = String(input?.email ?? '').trim().toLowerCase();
  if (!EMAIL.test(email)) return { ok: false, message: 'Enter an email address, like name@example.com.' };
  if (!isCeraRole(input?.role)) return { ok: false, message: 'Pick a role.' };
  const site = await siteIdOrDefault(service, options.site);
  // Checked before the account is made, so a refusal leaves nothing behind.
  if (options.actingUserId && (await roleOf(service, options.actingUserId, site)) !== 'admin') return { ok: false, message: NOT_AN_ADMIN };

  const join = async (user: User): Promise<string | null> => {
    if (!options.actingUserId) {
      await putCeraMember(service, { userId: user.id, role: input.role, site });
      return null;
    }
    const { error } = await service.rpc('cera_set_member', { p_site: site, p_user: user.id, p_role: input.role, p_acting: options.actingUserId });
    if (error?.code === '42501') return NOT_AN_ADMIN;
    if (error) fail(error);
    return null;
  };

  const password = temporaryPassword();
  const networkAdmin = options.networkAdmin === true && !options.actingUserId;
  const { data, error } = await service.auth.admin.createUser({ email, password, email_confirm: true, app_metadata: networkAdmin ? { cera_network_admin: true } : {} });
  if (error) {
    if (error.code !== 'email_exists' && !/already (been )?registered/i.test(error.message)) fail(error);
    const existing = (await everyAccount(service)).find((user) => (user.email ?? '').toLowerCase() === email);
    if (!existing) fail(error);
    if (isNetworkAdmin(existing!) || (await rolesOn(service, site)).has(existing!.id)) {
      return { ok: false, message: 'That email already has a role here. Change it in the list instead.' };
    }
    const refused = await join(existing!);
    if (refused) return { ok: false, message: refused };
    if (!networkAdmin) return { ok: true, user: toCeraUser(existing!, input.role) };
    const updated = await service.auth.admin.updateUserById(existing!.id, { app_metadata: { cera_network_admin: true } });
    if (updated.error || !updated.data.user) fail(updated.error ?? { message: 'The account wasn’t updated.' });
    return { ok: true, user: toCeraUser(updated.data.user!, input.role) };
  }
  const refused = await join(data.user!);
  return refused ? { ok: false, message: refused } : { ok: true, user: toCeraUser(data.user!, input.role), password };
}

const NOT_AN_ADMIN = 'Only this site’s admins can add people and change roles.';

/** A user's role on a site as the database sees it now. */
async function roleOf(service: SupabaseClient, userId: string, site: string): Promise<CeraRole | null> {
  const { data, error } = await service.rpc('cera_user_role', { p_user: userId, p_site: site });
  if (error) fail(error);
  return isCeraRole(data) ? data : null;
}

/**
 * Sets someone's role on a site, or removes their access to it with `null`
 * (the account stays). The database refuses anyone who isn't an admin of the
 * site, and (network admins aside) changing your own role or leaving the
 * site without an admin, so an admin can't lock a site out.
 */
export async function setCeraRole(
  service: SupabaseClient,
  input: { userId: string; role: CeraRole | null },
  options: { actingUserId: string; site?: string },
): Promise<UserResult> {
  const userId = String(input?.userId ?? '');
  const role = input?.role ?? null;
  if (role !== null && !isCeraRole(role)) return { ok: false, message: 'Pick a role.' };

  const { data: found, error: getError } = await service.auth.admin.getUserById(userId);
  if (getError || !found?.user) return { ok: false, message: 'That account no longer exists.' };
  if (userId === options.actingUserId && !isNetworkAdmin(found.user)) return { ok: false, message: 'You can’t change your own role. Ask another admin.' };

  const site = await siteIdOrDefault(service, options.site);
  const { error } = await service.rpc('cera_set_member', { p_site: site, p_user: userId, p_role: role, p_acting: options.actingUserId });
  if (error) {
    if (error.code === '42501') return { ok: false, message: NOT_AN_ADMIN };
    if (error.code === 'CE409') return { ok: false, message: 'This is the only admin. Make someone else an admin first.' };
    if (error.code === 'CE404') return { ok: false, message: 'That account no longer exists.' };
    if (error.code === 'CE400') return { ok: false, message: 'Pick a role.' };
    fail(error);
  }
  return { ok: true, user: toCeraUser(found.user, role) };
}
