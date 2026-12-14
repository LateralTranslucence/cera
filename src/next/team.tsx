/**
 * The Team screen: admin pages (cera/pages' adminPage), for the team to
 * read, at /admin/team/<slug>, and their sidebar entries under Team.
 * createCera adds both when the site lists adminPage (or a type extended
 * from it). Theme: DO_Admin_Page_Screen and DO_Admin_Pages.
 */
import type { ComponentType } from 'react';
import { notFound } from 'next/navigation';
import { adminPathOf, type AnyContentType, type PageOf } from '../content-type.ts';
import { readPage, type StoredPage } from '../document.ts';
import { canEditContentType, roleAtLeast } from '../roles.ts';
import { Icon, type IconName } from '../admin/icons.tsx';
import type { adminPage } from '../pages/admin-page.ts';
import type { AdminItem, ShellProps } from './admin-screens.tsx';
import type { Staff } from './auth.ts';

type AdminPage = PageOf<typeof adminPage>;

/**
 * The admin pages this person may read (their role meets the page's
 * Permissions), as working copies: admin pages are never published. Sorted
 * by Menu Position, then name.
 */
export async function readableAdminPages(staff: Staff, contentType: AnyContentType): Promise<AdminPage[]> {
  const every = staff.client.from('cera_pages').select('id, slug, title, boxes').eq('content_type', contentType.name);
  const { data, error } = await (staff.site ? every.eq('site_id', staff.site) : every);
  if (error) throw error;
  const pages = ((data ?? []) as Array<Pick<StoredPage, 'id' | 'slug' | 'title' | 'boxes'>>).map(
    (row) => readPage(contentType, { ...row, contentType: contentType.name, panels: [] }, { status: 'draft' }).page as AdminPage,
  );
  return pages
    .filter((page) => roleAtLeast(staff.role, page.boxes.settings.readers))
    .sort((first, second) => (first.boxes.settings.menuPosition ?? 999) - (second.boxes.settings.menuPosition ?? 999) || first.title.localeCompare(second.title));
}

/** Sidebar entries for the admin pages this person may read and that show in the menu. */
export async function teamItems(staff: Staff, contentType: AnyContentType, basePath: string): Promise<AdminItem[]> {
  return (await readableAdminPages(staff, contentType))
    .filter((page) => page.boxes.settings.showInMenu)
    .map((page) => ({ key: `team:${page.slug}`, section: 'Team', label: page.title, href: `${basePath}/team/${page.slug}`, icon: page.boxes.settings.menuIcon as IconName }));
}

/** One admin page, to read. Its content was sanitized on save. */
export async function TeamScreen({ staff, path, Shell, contentType, basePath }: { staff: Staff; path: string[]; Shell: ComponentType<ShellProps>; contentType: AnyContentType; basePath: string }) {
  const [slug, ...rest] = path;
  const page = slug && !rest.length ? (await readableAdminPages(staff, contentType)).find((candidate) => candidate.slug === slug) : undefined;
  if (!page) notFound();

  return (
    <Shell staff={staff} active={`team:${slug}`}>
      <div className="cera-screen">
        <div className="cera-screen__head">
          <div>
            <p className="cera-breadcrumb">Team</p>
            <h1 className="cera-screen__title">{page.title}</h1>
          </div>
          {canEditContentType(staff.role, contentType) && (
            <a className="cera-button cera-button--lg" href={`${basePath}/${adminPathOf(contentType)}/${page.id}`}>
              <Icon name="settings" />
              Edit
            </a>
          )}
        </div>
        <article className="cera-card cera-prose" dangerouslySetInnerHTML={{ __html: page.boxes.content.body ?? '' }} />
      </div>
    </Shell>
  );
}
