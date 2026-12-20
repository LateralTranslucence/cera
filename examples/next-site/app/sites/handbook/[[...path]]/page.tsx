// Every page of the Handbook site: the code is in sites/handbook/page.tsx.
export { default, generateMetadata } from '@/sites/handbook/page.tsx';
// Next reads a route's settings from the route file itself.
export const dynamic = 'force-dynamic';
