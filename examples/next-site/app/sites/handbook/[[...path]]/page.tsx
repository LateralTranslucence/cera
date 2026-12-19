// Every page of the Handbook site, at the addresses its content types' routes
// give them, each by its type's view.
import { cera } from '@/cera/server.tsx';

const handbook = cera.site('handbook');

export default handbook.SitePage;
export const generateMetadata = handbook.siteMetadata;
export const dynamic = 'force-dynamic';
