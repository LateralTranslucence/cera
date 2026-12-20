import type { ReactNode } from 'react';
import { NavMenu } from '@lateraltranslucence/cera/next';
import { cera } from '@/cera/server.tsx';
// Cera's structural styles, then this site's own look. Import the site's
// stylesheets here and nowhere else: one imported by a component would load
// on every site.
import '@lateraltranslucence/cera/site.css';
import './styles/site.css';

const handbook = cera.site('handbook');

export const metadata = { title: { default: "Handbook", template: "%s · Handbook" } };

/**
 * The Handbook site's frame: its own header, menu (the menu with the ID
 * `main` in this site's admin) and styles. Requests reach it (by way of
 * app/sites/handbook/) through the proxy, by the site's domain or path prefix;
 * `href` gives links the right start for either.
 */
export default async function HandbookLayout({ children }: { children: ReactNode }) {
  const [menu, home] = await Promise.all([handbook.loadMenu('main'), handbook.href('/')]);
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
