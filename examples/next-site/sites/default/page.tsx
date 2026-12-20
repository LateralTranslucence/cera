// Every content type's pages, at the addresses their `route` gives them
// (landing and simple pages: /[slug], and / for the page called home), each
// by its type's view (site.tsx). The database reads behind it are cached and
// cleared on publish.
import { cera } from '@/cera/server.tsx';

export default cera.SitePage;
export const generateMetadata = cera.siteMetadata;
