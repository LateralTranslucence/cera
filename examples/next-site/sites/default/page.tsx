// Every content type's pages, at the addresses their `route` gives them
// (landing and simple pages: /[slug], and / for the page called home), each
// by its type's view (site.tsx). A published page is rendered on its first
// visit and kept, until something is published; draft-mode preview renders
// per request. The site comes from its site.tsx, not cera/server.tsx (which
// would send the admin to every visitor).
import { site } from './site.tsx';

export default site.SitePage;
export const generateMetadata = site.siteMetadata;
// None ahead of time: each page is rendered on its first visit, then kept until something is published.
export const generateStaticParams = site.staticParams;
