// Every page of the Handbook site, at the addresses its content types' routes
// give them, each by its type's view (site.tsx).
import { handbook } from './site.tsx';

export default handbook.SitePage;
export const generateMetadata = handbook.siteMetadata;
// None ahead of time: each page is rendered on its first visit, then kept until something is published.
export const generateStaticParams = handbook.staticParams;
