'use client';
/**
 * The main site's admin in the browser (and the Network screens', where no
 * one site is in view): the package's AdminClient with what only the site
 * can hand it in the browser. Content types hold functions, so they
 * can't be passed from the server; the server action must be the site's own.
 */
import { AdminClient, type AdminScreenProps } from '@lateraltranslucence/cera/admin';
import { ceraAction } from '@/cera/actions.ts';
import { backgroundColors } from '@/cera/colors.ts';
import { contentTypes } from './content-types/index.ts';
import { siteSettings } from './settings.ts';

export function CeraAdminClient(props: AdminScreenProps) {
  return <AdminClient {...props} contentTypes={contentTypes} siteSettings={siteSettings} colors={backgroundColors} action={ceraAction} />;
}
