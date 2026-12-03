/**
 * Featured stories: research told through maps, made by the lab and partners as
 * standalone sites and shown inside ForestTrace (pages/StoriesPage.jsx). Not
 * the story maps users generate themselves (components/StoryMapsModal.jsx).
 *
 * Adding a story is adding an entry here, plus a cover image (about 1200x630)
 * in client/public/stories-media/. The site must allow being framed: no
 * X-Frame-Options or CSP frame-ancestors that excludes ForestTrace.
 *
 *   slug     permanent: shared links are /?story=<slug>
 *   status   shown on the card and in the reader; required for work under review
 *   facts    up to three headline figures, copied from the story
 *   asOf     when the figures were copied
 *   frameable: false  opens in a new tab instead of inside ForestTrace
 */
export const FEATURED_STORIES = [
  {
    slug: 'room-for-caribou',
    title: 'Room for Caribou',
    topic: 'Caribou',
    place: 'Seven Ontario ranges · 2015–2025',
    summary: 'How much undisturbed forest is left for woodland caribou in seven Ontario ranges, every year from 2015 to 2025.',
    facts: [
      { value: '7 of 7', label: 'ranges above the 35% disturbance threshold' },
      { value: '−8%', label: 'core habitat since 2015' },
    ],
    asOf: 'December 2026',
    url: 'https://rsl-slu.github.io/caribou/',
    image: '/stories-media/room-for-caribou.jpg',
    credit: 'Caribou photo: Alain Caron, CC BY-SA 4.0 (cropped)',
    note: 'Uses its own definitions and study area, so its figures can differ from the Wildlife & Species module.',
  },
  {
    slug: 'wabigoon-nisar',
    title: 'Wabigoon Forest: Near Real-Time NISAR Monitoring',
    topic: 'Disturbance',
    place: 'Wabigoon Forest, FMU 130 · 2026',
    summary: 'Where the forest changed, and roughly when: NISAR radar signals checked against Sentinel-2 images.',
    facts: [
      { value: '246', label: 'disturbance candidates' },
      { value: '380 ha', label: 'detected footprint' },
    ],
    asOf: 'December 2026',
    status: 'Research pilot',
    url: 'https://wabigoon-fmu130-nisar.netlify.app/',
    image: '/stories-media/wabigoon-nisar.png',
    credit: 'Image: Sentinel-2 / Copernicus',
    note: 'Detections await human review and causes can be unknown. They are separate from ForestTrace’s Disturbance Alerts.',
  },
];

export const findStory = (slug) => FEATURED_STORIES.find((s) => s.slug === slug) || null;

/** The address to frame: ?embed=1 lets a story hide its own header and badges. */
export function embedUrl(story) {
  const url = new URL(story.url);
  url.searchParams.set('embed', '1');
  return url.toString();
}

/** Link to a story inside ForestTrace. */
export const storyLink = (slug) => `/?story=${encodeURIComponent(slug)}`;
