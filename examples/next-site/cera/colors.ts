/**
 * The colors editors pick a panel background from, in every site's admin
 * (each site's admin-client.tsx hands them to it). The first five are the
 * Developers Only theme's (api/fields/colors.php), which the import maps its
 * color names to; the last three are the demo pages' own (scripts/seed.ts).
 */
export const backgroundColors = [
  { label: 'Blue', value: '#2C25AB' },
  { label: 'Navy', value: '#0D0B33' },
  { label: 'Teal', value: '#17D6CA' },
  { label: 'White', value: '#FFFFFF' },
  { label: 'Yellow', value: '#FFB400' },
  { label: 'Espresso', value: '#2b2118' },
  { label: 'Slate', value: '#1d2a3a' },
  { label: 'Rust', value: '#5b3412' },
];
