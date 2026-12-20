// Every page of the main site: the code is in sites/default/page.tsx.
export { default, generateMetadata } from '@/sites/default/page.tsx';
// Next reads a route's settings from the route file itself. Rendered per request: draft-mode preview needs the request.
export const dynamic = 'force-dynamic';
