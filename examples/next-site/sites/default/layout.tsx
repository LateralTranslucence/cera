import type { ReactNode } from 'react';
import { NavMenu } from '@lateraltranslucence/cera/next/site';
import { siteSettings } from './settings.ts';
import { site } from './site.tsx';
// Cera's structural styles (the Developers Only theme's base layer), then this
// site's own look. Import the site's stylesheets here and nowhere else: one
// imported by a component would also load in the admin, which imports every
// site's views (cera/server.tsx).
import '@lateraltranslucence/cera/site.css';
import './styles/site.css';

export const metadata = { title: { default: 'Cera example', template: '%s · Cera example' } };

/**
 * The main site's frame: draft banner, the main menu and the footer menu
 * (Menus in the admin), and the name and footer text from the site's settings
 * (Settings in the admin). Next serves it by way of app/(site)/layout.tsx. The
 * admin has its own layout.
 */
export default async function SiteLayout({ children }: { children: ReactNode }) {
  const [main, footer, settings] = await Promise.all([site.loadMenu('main'), site.loadMenu('footer'), site.loadSettings(siteSettings)]);
  return (
    <>
      <site.PreviewBanner />
      <header className="site-nav">
        <a href="/" className="site-nav__brand">
          {settings.header.name}
        </a>
        <NavMenu links={main} label="Main" className="site-menu" />
      </header>
      {children}
      {(footer.length > 0 || settings.footer.text) && (
        <footer className="site-footer">
          {footer.length > 0 && <NavMenu links={footer} label="Footer" className="site-footer__menu" />}
          {settings.footer.text && <p>{settings.footer.text}</p>}
        </footer>
      )}
    </>
  );
}
