/**
 * The site's settings: what it has one of, edited on the admin's Settings
 * screen. Each group is a section there. site.tsx hands them to Cera and
 * admin-client.tsx to the browser; the layout reads them with
 * `site.loadSettings(siteSettings)`.
 */
import { defineSettings, field } from '@lateraltranslucence/cera';

export const siteSettings = defineSettings({
  groups: {
    header: {
      name: field.text({ label: 'Site name', default: 'Cera', note: 'The link to the home page, at the top of every page.' }),
    },
    footer: {
      text: field.text({ label: 'Footer text', note: 'Under the footer menu, e.g. a copyright line. Empty: none.' }),
    },
  },
});
