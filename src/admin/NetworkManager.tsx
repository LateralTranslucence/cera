'use client';
/**
 * The Network screen, for network admins: each site's name and addresses
 * (its path prefix and domains), and who the network admins are.
 *
 * Sites are defined in code (defineSite), so there is no "new site" here: a
 * site that is in code but has no row in the database yet gets an "Add"
 * button, and one whose key no code defines is pointed out. Any site but
 * the default can be deleted, with everything in it, by typing its key.
 */
import { useState, useTransition, type FormEvent } from 'react';

type Result<Extra = object> = ({ ok: true } & Extra) | { ok: false; message: string };

/** A site as the Network screen shows it: the database's row, and whether code defines it. */
export interface NetworkSite {
  /** Missing while the site is only in code. */
  id?: string;
  key: string;
  name: string;
  pathPrefix: string | null;
  isDefault: boolean;
  /** The primary one first. */
  domains: string[];
  /** Defined in code (defineSite). */
  inCode: boolean;
  /** Its admin, when it can be opened. */
  adminHref?: string;
}

export interface NetworkManagerProps {
  sites: NetworkSite[];
  admins: Array<{ id: string; email: string }>;
  /** The signed-in network admin, who can't remove themself. */
  currentUserId: string;
  onAddSite: (input: { key: string }) => Promise<Result>;
  /** Saves a site's name, prefix and domains; the first domain is the primary one. */
  onSaveSite: (input: { siteId: string; name: string; pathPrefix: string; domains: string[] }) => Promise<Result>;
  /** Deletes a site with everything in it. `confirmKey` is its key as the person typed it; `filesLeft` counts files Storage wouldn't remove. */
  onDeleteSite: (input: { siteId: string; confirmKey: string }) => Promise<Result<{ files: number; filesLeft: number }>>;
  onSetAdmin: (input: { email?: string; userId?: string; admin: boolean }) => Promise<Result>;
  /** Called after a change, to refresh the server-rendered screen. */
  onChanged?: () => void;
}

type Status = { kind: 'success' | 'error'; text: string } | null;

export function NetworkManager({ sites, admins, currentUserId, onAddSite, onSaveSite, onDeleteSite, onSetAdmin, onChanged }: NetworkManagerProps) {
  const [status, setStatus] = useState<Status>(null);
  const [pending, startTransition] = useTransition();
  const [email, setEmail] = useState('');

  /** Runs a change, then says how it went. */
  const run = <Extra extends object = object>(work: () => Promise<Result<Extra>>, done: string | ((result: { ok: true } & Extra) => string), after?: () => void) => {
    setStatus(null);
    startTransition(async () => {
      const result = await work();
      if (result.ok) {
        setStatus({ kind: 'success', text: typeof done === 'string' ? done : done(result) });
        after?.();
        onChanged?.();
      } else {
        setStatus({ kind: 'error', text: result.message });
      }
    });
  };

  function removeSite(site: NetworkSite) {
    const typed = window.prompt(
      `Delete ${site.name || site.key} and everything in it: its pages and their history, media, form submissions, settings, domains and people’s roles on it. Accounts stay. This can’t be undone.\n\nType the site’s key (${site.key}) to confirm.`,
    );
    if (typed === null) return;
    if (typed.trim() !== site.key) {
      setStatus({ kind: 'error', text: `Nothing was deleted: “${typed.trim()}” isn’t the site’s key (${site.key}).` });
      return;
    }
    run(
      () => onDeleteSite({ siteId: site.id!, confirmKey: typed.trim() }),
      (result) =>
        `Deleted ${site.name || site.key}.` +
        (result.filesLeft ? ` ${result.filesLeft} of its ${result.files} files couldn’t be removed from storage; nothing uses them, and they can be deleted in the bucket.` : '') +
        (site.inCode ? ' It’s still defined in code: take it out and deploy, or add it again below.' : ''),
    );
  }

  function addAdmin(event: FormEvent) {
    event.preventDefault();
    run(() => onSetAdmin({ email, admin: true }), `${email} is now a network admin.`, () => setEmail(''));
  }

  function removeAdmin(admin: { id: string; email: string }) {
    if (!window.confirm(`Stop ${admin.email} being a network admin? They keep the roles they have on each site.`)) return;
    run(() => onSetAdmin({ userId: admin.id, admin: false }), `${admin.email} is no longer a network admin.`);
  }

  return (
    <div className="cera-network">
      {status && (
        <p className={`cera-status cera-status--${status.kind}`} role={status.kind === 'error' ? 'alert' : 'status'}>
          {status.text}
        </p>
      )}

      <section className="cera-section">
        <h2>Sites</h2>
        <p className="cera-note">
          A site is added in code (defineSite) and deployed; its name and addresses are set here. A change to an address can take up to a minute to apply.
        </p>
        {sites.map((site) =>
          site.id ? (
            <SiteForm key={site.key} site={site} pending={pending} onDelete={() => removeSite(site)} onSave={(input) => run(() => onSaveSite({ siteId: site.id!, ...input }), `Saved ${input.name}.`)} />
          ) : (
            <div key={site.key} className="cera-network__site">
              <h3>
                {site.key} <span className="cera-badge">Not in the database yet</span>
              </h3>
              <p className="cera-note">This site is defined in code but has no row in the database, so it can’t be opened yet.</p>
              <button type="button" className="cera-button cera-button--primary" disabled={pending} onClick={() => run(() => onAddSite({ key: site.key }), `Added ${site.key}. Give it a name and an address below.`)}>
                Add {site.key}
              </button>
            </div>
          ),
        )}
      </section>

      <section className="cera-section">
        <h2>Network admins</h2>
        <p className="cera-note">A network admin is an admin of every site, and can change what’s on this screen.</p>
        <table className="cera-table">
          <thead>
            <tr>
              <th>Email</th>
              <th>
                <span className="cera-visually-hidden">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {admins.map((admin) => (
              <tr key={admin.id}>
                <td>
                  {admin.email || <span className="cera-note">(no email)</span>}
                  {admin.id === currentUserId && <span className="cera-badge">You</span>}
                </td>
                <td>
                  {admin.id !== currentUserId && (
                    <button type="button" className="cera-button cera-button--small" disabled={pending} onClick={() => removeAdmin(admin)}>
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <form className="cera-users__add" onSubmit={addAdmin}>
          <label className="cera-inline">
            Email of an existing account
            <input type="email" required value={email} autoComplete="off" onChange={(event) => setEmail(event.target.value)} placeholder="name@example.com" />
          </label>
          <button type="submit" className="cera-button" disabled={pending}>
            Make network admin
          </button>
        </form>
      </section>
    </div>
  );
}

function SiteForm({ site, pending, onSave, onDelete }: { site: NetworkSite; pending: boolean; onDelete: () => void; onSave: (input: { name: string; pathPrefix: string; domains: string[] }) => void }) {
  const [name, setName] = useState(site.name);
  const [pathPrefix, setPathPrefix] = useState(site.pathPrefix ?? '');
  const [domains, setDomains] = useState(site.domains.join('\n'));

  function save(event: FormEvent) {
    event.preventDefault();
    onSave({ name, pathPrefix, domains: domains.split(/[\s,]+/).filter(Boolean) });
  }

  return (
    <form className="cera-network__site" onSubmit={save}>
      <h3>
        {site.name || site.key} {site.isDefault && <span className="cera-badge">Default</span>}
        {!site.inCode && <span className="cera-badge">Not in code</span>}
      </h3>
      <p className="cera-note">
        Key: <code>{site.key}</code>.{' '}
        {site.inCode ? site.adminHref && <a href={site.adminHref}>Open its admin</a> : 'No site in code has this key, so it can’t be opened. Define it (defineSite) and deploy.'}
      </p>
      <label className="cera-inline">
        Name
        <input type="text" required value={name} onChange={(event) => setName(event.target.value)} />
      </label>
      {!site.isDefault && (
        <label className="cera-inline">
          Path prefix
          <input type="text" value={pathPrefix} onChange={(event) => setPathPrefix(event.target.value)} placeholder="shop" pattern="/?[A-Za-z0-9]+(-[A-Za-z0-9]+)*/?" aria-describedby={`${site.key}-prefix-note`} />
          <span className="cera-note" id={`${site.key}-prefix-note`}>
            Serves the site at /{pathPrefix.replace(/^\/+|\/+$/g, '') || 'prefix'}/… on the default site’s address. Leave empty for a site reached only by its domains.
          </span>
        </label>
      )}
      <label className="cera-inline">
        Domains
        <textarea rows={Math.max(2, site.domains.length + 1)} value={domains} onChange={(event) => setDomains(event.target.value)} placeholder="shop.example.com" aria-describedby={`${site.key}-domains-note`} />
        <span className="cera-note" id={`${site.key}-domains-note`}>
          One per line, without https://. The first is the one the site’s links use. Each also has to be added to the hosting project, with its DNS pointed there.
        </span>
      </label>
      <div className="cera-network__actions">
        <button type="submit" className="cera-button cera-button--primary" disabled={pending}>
          {pending ? 'Saving…' : 'Save'}
        </button>
        {!site.isDefault && (
          <button type="button" className="cera-button cera-button--danger" disabled={pending} onClick={onDelete}>
            Delete site…
          </button>
        )}
      </div>
    </form>
  );
}
