/**
 * cera/pages/views — how Cera's page types look on the site. createCera uses
 * them for landingPage and simplePage (and types extended from them) unless
 * the site's `views` names its own. A view of the site's own can reuse the
 * parts: Hero, Breadcrumbs, and Panels from cera/next.
 *
 * The class names (.hero, .simple-page, .breadcrumbs…) are styled by
 * @lateraltranslucence/cera/site.css.
 */
import { breadcrumbsFor, type AnyContentType, type Breadcrumb, type PageOf } from '../content-type.ts';
import { isLightColor } from '../color.ts';
import { mediaUrl } from '../media-url.ts';
import { CtaLinks } from '../panels/CtaLinks.tsx';
import { Html } from '../panels/Html.tsx';
import { jsonLdString } from '../next/metadata.ts';
import { Panels } from '../next/render.tsx';
import type { ViewProps } from '../next/views.ts';
import type { landingPage } from './landing-page.ts';
import type { simplePage } from './simple-page.ts';

type LandingPage = PageOf<typeof landingPage>;
type SimplePage = PageOf<typeof simplePage>;

/**
 * A page's breadcrumb trail (breadcrumbsFor): the content type's crumbs, the
 * page's own, then the page itself, which isn't a link. Nothing when the
 * page is the whole trail.
 */
export function Breadcrumbs({ trail }: { trail: Breadcrumb[] }) {
  if (trail.length < 2) return null;
  return (
    <nav className="breadcrumbs" aria-label="Breadcrumb">
      <ol>
        {trail.map((crumb, i) => (
          <li key={`${i}-${crumb.url}`}>
            {i === trail.length - 1 ? <span aria-current="page">{crumb.text}</span> : !crumb.url ? <span>{crumb.text}</span> : <a href={crumb.url}>{crumb.text}</a>}
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** A landing page's hero: its background (color, image or video, with an overlay), title, copy and CTAs. */
export function Hero({ hero, fallbackTitle }: { hero: LandingPage['boxes']['hero']; fallbackTitle: string }) {
  const background = hero.background;
  const style = {
    ...(background.color && { backgroundColor: background.color }),
    ...(background.media && background.media.kind === 'image' && { backgroundImage: `url(${mediaUrl(background.media)})` }),
  };
  const classes = [
    'hero',
    background.overlay && 'hero--overlay',
    (background.color || background.media) && 'hero--has-bg',
    !background.media && !background.overlay && isLightColor(background.color) && 'hero--light',
  ].filter(Boolean);
  return (
    <header className={classes.join(' ')} style={style}>
      {background.media?.kind === 'video' && <video className="hero__video" src={mediaUrl(background.media)} autoPlay muted loop playsInline />}
      <div className="hero__inner">
        <h1>{hero.title || fallbackTitle}</h1>
        {hero.copy && <Html html={hero.copy} />}
        <CtaLinks ctas={hero.ctas} />
      </div>
    </header>
  );
}

/** Structured data for search engines, from the type's `jsonLd`. */
function JsonLd({ contentType, page }: { contentType: AnyContentType; page: PageOf<AnyContentType> }) {
  const jsonLd = jsonLdString(contentType, page);
  return jsonLd ? <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} /> : null;
}

/** A landing page: breadcrumbs, the hero, then its panels. */
export async function LandingPageView({ page, contentType, loadContext }: ViewProps<typeof landingPage>) {
  return (
    <main>
      <JsonLd contentType={contentType} page={page} />
      <Breadcrumbs trail={breadcrumbsFor(contentType, page)} />
      <Hero hero={page.boxes.hero} fallbackTitle={page.title} />
      <Panels contentType={contentType} page={page} loadContext={loadContext} />
    </main>
  );
}

/** A simple page: title, description, image with its credit, then the content. */
export function SimplePageView({ page, contentType }: ViewProps<typeof simplePage>) {
  const { image, imageCredit, description, content } = (page as SimplePage).boxes.content;
  return (
    <main className="simple-page">
      <JsonLd contentType={contentType} page={page} />
      <article className="simple-page__inner">
        <Breadcrumbs trail={breadcrumbsFor(contentType, page)} />
        <header className="simple-page__head">
          <h1>{page.title}</h1>
          {description && <Html html={description} className="rich-text simple-page__description" />}
        </header>
        {image && (
          <figure className="simple-page__image">
            <img src={mediaUrl(image)} alt={image.alt ?? ''} width={image.width} height={image.height} />
            {imageCredit && <figcaption>{imageCredit}</figcaption>}
          </figure>
        )}
        {content && <Html html={content} className="rich-text simple-page__content" />}
      </article>
    </main>
  );
}
