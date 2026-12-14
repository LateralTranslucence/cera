'use client';
/**
 * The Handbook site's admin in the browser: the package's AdminClient with
 * this site's content types (they hold functions, so the browser imports
 * them itself). The server action is the install's one.
 */
import { AdminClient, type AdminScreenProps } from '@lateraltranslucence/cera/admin';
import { ceraAction } from '../../actions.ts';
import { backgroundColors } from '../../index.ts';
import { handbookTypes } from './index.ts';

export function HandbookAdminClient(props: AdminScreenProps) {
  return <AdminClient {...props} contentTypes={handbookTypes} colors={backgroundColors} action={ceraAction} />;
}
