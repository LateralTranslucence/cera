/**
 * defineSite: one site of several. It's here, not in ./cera.tsx, because a
 * site's site.tsx calls it and the site's pages import that file: they get
 * it from cera/next/site, which brings none of the admin.
 */
import type { AnyContentType } from '../content-type.ts';
import type { CeraSite } from './cera.tsx';
import { NOT_A_SITE, SITE_KEY } from './public-site.tsx';

/** One site of several, for createCera's `sites` (and createSite): its key, content types and views, typed together. */
export function defineSite<const Types extends readonly AnyContentType[]>(site: CeraSite<Types>): CeraSite<Types> {
  if (!SITE_KEY.test(site.key) || NOT_A_SITE.has(site.key)) throw new Error(`defineSite: "${site.key}" can't be a site's key. Use lowercase letters, digits and hyphens (not "login" or "network").`);
  return site;
}
