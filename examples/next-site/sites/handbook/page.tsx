// Every page of the Handbook site, at the addresses its content types' routes
// give them, each by its type's view (site.tsx).
import { cera } from '@/cera/server.tsx';

const handbook = cera.site('handbook');

export default handbook.SitePage;
export const generateMetadata = handbook.siteMetadata;
// None ahead of time: each page is rendered on its first visit, then kept until something is published.
export const generateStaticParams = handbook.staticParams;
