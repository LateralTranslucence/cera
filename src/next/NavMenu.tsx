'use client';
import { usePathname } from 'next/navigation';
import { Menu, type MenuProps } from '../menus/Menu.tsx';

/**
 * A menu (cera.loadMenu's links) that marks the page being shown as current:
 * `Menu` with Next's current path.
 *
 *   <NavMenu links={await cera.loadMenu('main')} label="Main" className="site-menu" />
 */
export function NavMenu(props: Omit<MenuProps, 'currentPath'>) {
  return <Menu {...props} currentPath={usePathname()} />;
}
