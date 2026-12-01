import type { ReactNode } from 'react';
import { NavMenu } from '@lateraltranslucence/cera/next';
import { cera } from '@/cera/server.tsx';
// Cera's structural styles (the Developers Only theme's base layer), then this site's own look.
import '@lateraltranslucence/cera/site.css';
import './globals.css';

export const metadata = { title: { default: 'Cera example', template: '%s · Cera example' } };

/** Public site chrome: draft banner, the main menu and the footer menu (Menus in the admin). The admin has its own layout. */
export default async function SiteLayout({ children }: { children: ReactNode }) {
  const [main, footer] = await Promise.all([cera.loadMenu('main'), cera.loadMenu('footer')]);
  return (
    <>
      <cera.PreviewBanner />
      <header className="site-nav">
        <a href="/" className="site-nav__brand">
          Cera
        </a>
        <NavMenu links={main} label="Main" className="site-menu" />
      </header>
      {children}
      {footer.length > 0 && (
        <footer className="site-footer">
          <NavMenu links={footer} label="Footer" className="site-footer__menu" />
        </footer>
      )}
    </>
  );
}
