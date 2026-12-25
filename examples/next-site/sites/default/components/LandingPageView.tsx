import { breadcrumbsFor } from '@lateraltranslucence/cera';
import { jsonLdString, Panels, type ViewProps } from '@lateraltranslucence/cera/next/site';
import { Breadcrumbs, Hero } from '@lateraltranslucence/cera/pages/views';
import type { landingPage } from '../content-types/index.ts';

/**
 * Cera's landing page view, rebuilt from its parts (Hero and Breadcrumbs
 * from cera/pages/views, Panels from cera/next) to put the page's CSS class
 * (its Admin box) on <main>.
 */
export function LandingPageView({ page, contentType, loadContext }: ViewProps<typeof landingPage>) {
  const jsonLd = jsonLdString(contentType, page);
  return (
    <main className={page.boxes.admin.css || undefined}>
      {jsonLd && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />}
      <Breadcrumbs trail={breadcrumbsFor(contentType, page)} />
      <Hero hero={page.boxes.hero} fallbackTitle={page.title} />
      <Panels contentType={contentType} page={page} loadContext={loadContext} />
    </main>
  );
}
