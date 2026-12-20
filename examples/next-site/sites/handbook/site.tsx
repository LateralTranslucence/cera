import 'server-only';
/**
 * The Handbook site. This is what Cera is told about it (cera/server.tsx
 * lists the sites): its content types, the view each routed type is drawn
 * with (`views`; Cera's own page types have theirs), and its admin's
 * browser side. Everything the site is made of is in this folder.
 */
import { defineSite } from '@lateraltranslucence/cera/next';
import { HandbookAdminClient } from './admin-client.tsx';
import { handbookTypes } from './content-types.ts';

export const handbookSite = defineSite({ key: 'handbook', contentTypes: handbookTypes, Client: HandbookAdminClient });
