import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defineContentType, definePanel, field, preparePageForSave, readPage, PageShapeError, type StoredPage } from '../src/index.ts';
import { landingPage } from '../examples/next-site/sites/default/content-types/landing-page.ts';
import sample from '../examples/sample-page.json' with { type: 'json' };

const clone = (): StoredPage => structuredClone(sample) as unknown as StoredPage;

/* ---------------------------- save never loses data ---------------------------- */

test('save keeps unknown keys in panel data, repeater items and boxes', async () => {
  const raw = clone();
  raw.panels[0]!.data.legacyLayout = 'masonry';
  (raw.panels[0]!.data.blocks as Array<Record<string, unknown>>)[0]!.legacyBadge = 'new';
  raw.boxes.hero!.legacySubtitle = 'kept';
  raw.boxes.retiredBox = { anything: 1 };

  const result = await preparePageForSave(landingPage, raw, { mode: 'publish' });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  const blocks = result.page!.panels[0]!.data;
  assert.equal(blocks.legacyLayout, 'masonry');
  assert.equal((blocks.blocks as Array<Record<string, unknown>>)[0]!.legacyBadge, 'new');
  assert.equal(result.page!.boxes.hero!.legacySubtitle, 'kept');
  assert.deepEqual(result.page!.boxes.retiredBox, { anything: 1 });
  // …and defaults are still filled in.
  assert.equal(blocks.perRow, 3);
});

test('save keeps panels of unknown types, in place, with a warning', async () => {
  const raw = clone();
  const carousel = { id: 'p_car', type: 'carousel', v: 4, hidden: false, data: { slides: [1, 2] }, extra: true };
  raw.panels.splice(1, 0, carousel);

  const result = await preparePageForSave(landingPage, raw, { mode: 'publish' });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  assert.deepEqual(result.page!.panels[1], carousel);
  assert.deepEqual(result.issues.map((issue) => issue.code), ['unknown-panel']);
});

test('save upgrades old panels to the current version', async () => {
  const result = await preparePageForSave(landingPage, clone(), { mode: 'draft' });
  const textMedia = result.page!.panels[1]!;
  assert.equal(textMedia.v, 2);
  assert.equal(textMedia.data.alignment, 'right');
});

/* ---------------------------- draft vs publish ---------------------------- */

test('drafts save with warnings and keep the raw value; publishing refuses', async () => {
  const raw = clone();
  raw.title = '';
  raw.panels[0]!.data.style = 'grid'; // not an option

  const draft = await preparePageForSave(landingPage, raw, { mode: 'draft' });
  assert.equal(draft.ok, true);
  assert.equal(draft.page!.panels[0]!.data.style, 'grid');
  assert.deepEqual(
    draft.issues.map((issue) => [issue.severity, issue.path.join('.')]),
    [
      ['warning', 'title'],
      ['warning', 'panels.0.data.style'],
    ],
  );

  const publish = await preparePageForSave(landingPage, raw, { mode: 'publish' });
  assert.equal(publish.ok, false);
  assert.deepEqual(publish.issues.map((issue) => issue.severity), ['error', 'error']);
});

test('bad slugs and duplicate panel ids are errors even for drafts', async () => {
  const raw = clone();
  raw.slug = 'About Us';
  raw.panels[1]!.id = raw.panels[0]!.id;
  const result = await preparePageForSave(landingPage, raw, { mode: 'draft' });
  assert.equal(result.ok, false);
  assert.deepEqual(result.issues.filter((issue) => issue.severity === 'error').map((issue) => issue.code).sort(), ['duplicate-panel-id', 'invalid-page']);
});

test('a malformed envelope is rejected without throwing', async () => {
  const result = await preparePageForSave(landingPage, { id: 'x', contentType: 'other', slug: 'a' }, { mode: 'draft' });
  assert.equal(result.ok, false);
  assert.equal(result.page, undefined);
});

test('beforeSave sees known panels only; unknown panels are put back in place', async () => {
  const raw = clone();
  raw.slug = 'home';
  raw.panels.splice(1, 0, { id: 'p_car', type: 'carousel', v: 1, data: {} });

  const result = await preparePageForSave(landingPage, raw, { mode: 'publish' });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  assert.equal(result.page!.title, 'Home');
  assert.deepEqual(result.page!.panels.map((panel) => panel.type), ['cera/blocks', 'carousel', 'cera/text-media']);
});

/* ---------------------------- reads are forgiving ---------------------------- */

test('read: an invalid field falls back to its default and the panel still renders', () => {
  const raw = clone();
  raw.panels[0]!.data.style = 'grid';
  const { page, issues } = readPage(landingPage, raw);
  const blocks = page.panels[0];
  if (blocks?.type !== 'cera/blocks') throw new Error('expected blocks');
  assert.equal(blocks.data.style, 'card');
  assert.deepEqual(issues.map((issue) => [issue.code, issue.path.join('.')]), [['invalid-field', 'panels.0.data.style']]);
});

test('read: unknown, too-new and unrepairable panels are skipped; the rest render', () => {
  const quote = definePanel({
    type: 'quote',
    label: 'Quote',
    fields: { text: field.text({ required: true }) },
    component: async () => ({ default: () => null }),
  });
  const contentType = defineContentType({ name: 'landing_page', label: 'x', route: '/[slug]', boxes: landingPage.boxes, panels: [...landingPage.panels, quote] });

  const raw = clone();
  raw.panels.push(
    { id: 'u', type: 'carousel', v: 1, data: {} },
    { id: 'n', type: 'cera/text-media', v: 3, data: {} }, // newer than the definition (v2)
    { id: 'q', type: 'quote', v: 1, data: { text: 42 } }, // required field, wrong type, no default
  );
  const { page, issues } = readPage(contentType, raw);
  assert.deepEqual(page.panels.map((panel) => panel.id), ['p_8f2a', 'p_19cc']);
  assert.deepEqual(
    issues.map((issue) => [issue.code, issue.panelId]),
    [
      ['unknown-panel', 'u'],
      ['migration-failed', 'n'],
      ['invalid-field', 'q'],
      ['invalid-panel', 'q'],
    ],
  );
});

test('read: a broken box field falls back without losing the rest of the box', () => {
  const raw = clone();
  raw.boxes.admin = { noindex: 'yes', css: 'dark' };
  const { page, issues } = readPage(landingPage, raw, { status: 'published' });
  assert.equal(page.boxes.admin.noindex, false);
  assert.equal(page.boxes.admin.css, 'dark');
  assert.equal(page.status, 'published');
  assert.equal(issues.length, 1);
});

test('read: a row that is not a page of this type throws PageShapeError', () => {
  assert.throws(() => readPage(landingPage, { id: 'x', contentType: 'simple_page', slug: 'a' }), PageShapeError);
});

/* ---------------------------- required means "has a value" ---------------------------- */

const show = definePanel({
  type: 'show',
  label: 'Show',
  fields: {
    season: field.text({ label: 'Season', required: true }),
    blurb: field.textarea({ required: true }),
    copy: field.html({ label: 'Copy', required: true }),
    link: field.url({ label: 'Link', required: true }),
    contact: field.email({ label: 'Contact', required: true }),
    opens: field.dateTime({ label: 'Opens', required: true }),
    size: field.select({ label: 'Size', required: true, options: { small: 'Small', large: 'Large' } }),
    poster: field.media({ label: 'Poster', required: true }),
    button: field.cta({ label: 'Button', required: true }),
    posterLink: field.imageLink({ label: 'Poster link', required: true }),
    tone: field.text({ label: 'Tone', required: true, default: 'Warm' }),
    note: field.text({ label: 'Note' }),
    cast: field.repeater({ fields: { name: field.text({ label: 'Name', required: true }), role: field.text() } }),
  },
  component: async () => ({ default: () => null }),
});
const showType = defineContentType({
  name: 'show_page',
  label: 'Show',
  route: '/shows/[slug]',
  boxes: { details: { venue: field.text({ label: 'Venue', required: true }) } },
  panels: [show],
});

const filled = () => ({
  season: 'Spring',
  blurb: 'A short run.',
  copy: '<p>Three nights only.</p>',
  link: '/tickets',
  contact: 'box@example.com',
  opens: '2026-11-20T15:30:00.000Z',
  size: 'small',
  poster: { id: 'm1', path: 'poster.jpg', kind: 'image' },
  button: { text: 'Book', url: '/tickets' },
  posterLink: { url: '/tickets' },
  cast: [{ _id: 'c1', name: 'Ada' }],
});
const showPage = (data: Record<string, unknown>, venue: unknown = 'Main stage') => ({
  id: 's1',
  contentType: 'show_page',
  slug: 'spring',
  title: 'Spring show',
  boxes: { details: { venue } },
  panels: [{ id: 'p1', type: 'show', v: 1, data }],
});
const required = (issues: Array<{ message: string; path: Array<string | number>; severity: string }>) =>
  issues.map((issue) => [issue.severity, issue.path.join('.'), issue.message]);

test('required: a page with every required field filled in publishes without issues', async () => {
  const result = await preparePageForSave(showType, showPage(filled()), { mode: 'publish' });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
  assert.deepEqual(result.issues, []);
  assert.equal(result.page!.panels[0]!.data.tone, 'Warm'); // left out, so the default counts as its value
});

test('required: an empty or blank text field blocks publishing, at the field, by its label', async () => {
  for (const empty of ['', '   ', '\n\t']) {
    const result = await preparePageForSave(showType, showPage({ ...filled(), season: empty, blurb: empty }, empty), { mode: 'publish' });
    assert.equal(result.ok, false);
    assert.deepEqual(required(result.issues), [
      ['error', 'boxes.details.venue', 'Venue is required.'],
      ['error', 'panels.0.data.season', 'Season is required.'],
      ['error', 'panels.0.data.blurb', 'Blurb is required.'], // no label: made from the key
    ]);
    assert.equal(result.issues[1]!.code, 'invalid-field');
    assert.equal(result.issues[1]!.panelId, 'p1');
  }
});

test('required: the same empty field only warns on a draft save, and its value is kept', async () => {
  const result = await preparePageForSave(showType, showPage({ ...filled(), season: '' }), { mode: 'draft' });
  assert.equal(result.ok, true);
  assert.deepEqual(required(result.issues), [['warning', 'panels.0.data.season', 'Season is required.']]);
  assert.equal(result.page!.panels[0]!.data.season, '');
});

test('required: every kind says "is required" once when it is empty or left out', async () => {
  const expected = [
    ['error', 'panels.0.data.season', 'Season is required.'],
    ['error', 'panels.0.data.blurb', 'Blurb is required.'],
    ['error', 'panels.0.data.copy', 'Copy is required.'],
    ['error', 'panels.0.data.link', 'Link is required.'],
    ['error', 'panels.0.data.contact', 'Contact is required.'],
    ['error', 'panels.0.data.opens', 'Opens is required.'],
    ['error', 'panels.0.data.size', 'Size is required.'],
    ['error', 'panels.0.data.poster', 'Poster is required.'],
    ['error', 'panels.0.data.button', 'Button is required.'],
    ['error', 'panels.0.data.posterLink', 'Poster link is required.'],
  ];
  // Left out (what the editor sends for a cleared input)…
  const missing = await preparePageForSave(showType, showPage({}), { mode: 'publish' });
  assert.deepEqual(required(missing.issues), expected);
  // …and present but empty.
  const empty = await preparePageForSave(
    showType,
    showPage({ season: '', blurb: ' ', copy: '<p>&nbsp;</p><p><br></p>', link: '', contact: '', opens: '', size: '', poster: null, button: { text: '', url: ' ' }, posterLink: { url: '' } }),
    { mode: 'publish' },
  );
  assert.deepEqual(required(empty.issues), expected);
});

test('required: rich text with only an image has a value; a wrong value keeps its own message', async () => {
  const image = await preparePageForSave(showType, showPage({ ...filled(), copy: '<p><img src="/a.jpg" alt="A"></p>' }), { mode: 'publish' });
  assert.equal(image.ok, true, JSON.stringify(image.issues));

  const wrong = await preparePageForSave(showType, showPage({ ...filled(), contact: 'nobody', size: 'huge' }), { mode: 'publish' });
  assert.deepEqual(wrong.issues.map((issue) => issue.path.join('.')), ['panels.0.data.contact', 'panels.0.data.size']);
  assert.ok(wrong.issues.every((issue) => !issue.message.endsWith('is required.')));
});

test('required: a default fills in a field that is left out, but not one that was emptied', async () => {
  const result = await preparePageForSave(showType, showPage({ ...filled(), tone: '' }), { mode: 'publish' });
  assert.deepEqual(required(result.issues), [['error', 'panels.0.data.tone', 'Tone is required.']]);
});

test('required: fields that are not required may be empty', async () => {
  const result = await preparePageForSave(showType, showPage({ ...filled(), note: '', cast: [{ _id: 'c1', name: 'Ada', role: '' }] }), { mode: 'publish' });
  assert.equal(result.ok, true, JSON.stringify(result.issues));
});

test('required: an empty required field in a repeater item is reported at the item', async () => {
  const result = await preparePageForSave(showType, showPage({ ...filled(), cast: [{ _id: 'c1', name: 'Ada' }, { _id: 'c2', name: '' }, { _id: 'c3' }] }), { mode: 'publish' });
  assert.equal(result.ok, false);
  assert.deepEqual(required(result.issues), [
    ['error', 'panels.0.data.cast.1.name', 'Name is required.'],
    ['error', 'panels.0.data.cast.2.name', 'Name is required.'],
  ]);
});

test('required: a stored page whose required fields are empty still reads and renders', () => {
  const { page, issues } = readPage(showType, showPage({ ...filled(), season: '', blurb: '  ', copy: '<p></p>', link: '', cast: [{ _id: 'c1', name: '' }] }, ''));
  assert.deepEqual(issues, []);
  assert.equal(page.panels.length, 1);
  assert.equal(page.panels[0]!.data.season, '');
  assert.equal(page.boxes.details.venue, '');
});
