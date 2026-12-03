import fs from 'fs';
import path from 'path';
import { FEATURED_STORIES, embedUrl, findStory, storiesForModule } from './featuredStories';

test('slugs are unique, urls are https, and cover images exist', () => {
  expect(new Set(FEATURED_STORIES.map((s) => s.slug)).size).toBe(FEATURED_STORIES.length);
  FEATURED_STORIES.forEach((s) => {
    expect(s.slug).toMatch(/^[a-z0-9-]+$/);
    expect(s.url).toMatch(/^https:\/\//);
    expect(fs.existsSync(path.join(process.cwd(), 'public', s.image))).toBe(true);
  });
});

test('embed=1 goes before the hash', () => {
  expect(embedUrl({ url: 'https://x.org/a/#object=1' })).toBe('https://x.org/a/?embed=1#object=1');
});

test('modules suggest their stories, by FMU where a story is local', () => {
  const slugs = (...args) => storiesForModule(...args).map((s) => s.slug);
  expect(slugs('wildlife', [])).toEqual(['room-for-caribou']);
  expect(slugs('clearcut', ['dryden'])).toEqual([]);
  expect(slugs('clearcut', ['dryden', 'wabigoon'])).toEqual(['wabigoon-nisar']);
});

test('map presets name real FMUs and ordered bounds', () => {
  FEATURED_STORIES.filter((s) => s.map).forEach(({ map }) => {
    map.fmus.forEach((f) => expect(
      fs.existsSync(path.join(process.cwd(), 'public/data/regions', `${f}.json`)),
    ).toBe(true));
    const [[w, s], [e, n]] = map.bounds;
    expect(w < e && s < n).toBe(true);
  });
});

test('unknown slugs find nothing', () => {
  expect(findStory('nope')).toBeNull();
});
