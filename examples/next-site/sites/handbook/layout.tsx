import type { ReactNode } from 'react';
import { NavMenu, type SiteParams } from '@lateraltranslucence/cera/next/site';
import { handbook } from './site.tsx';
// Cera's structural styles, then this site's own look. Import the site's
// stylesheets here and nowhere else: one imported by a component would also
// load in the admin, which imports every site's views (cera/server.tsx).
import '@lateraltranslucence/cera/site.css';
import './styles/site.css';

export const metadata = { title: { default: "Handbook", template: "%s · Handbook" } };

/**
 * The Handbook site's frame: its own header, menu (the menu with the ID
 * `main` in this site's admin) and styles. Requests reach it (by way of
 * app/sites/handbook/[base]/) through the proxy, by the site's domain or path
 * prefix; `params` says which, so `loadMenu` and `href` give links the
 * right start for either.
 */
export default async function HandbookLayout({ children, params }: { children: ReactNode; params: SiteParams }) {
  const [menu, home] = await Promise.all([handbook.loadMenu('main', params), handbook.href('/', params)]);
  return (
    <div className="site-handbook">
      <handbook.PreviewBanner />
      <header className="site-handbook__nav">
        <a href={home} className="site-handbook__brand">
          Handbook
        </a>
        <NavMenu links={menu} label="Main" className="site-handbook__menu" />
      </header>
      {children}
    </div>
  );
}
