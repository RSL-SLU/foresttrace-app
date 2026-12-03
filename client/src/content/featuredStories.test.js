import fs from 'fs';
import path from 'path';
import { FEATURED_STORIES, embedUrl, findStory } from './featuredStories';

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

test('unknown slugs find nothing', () => {
  expect(findStory('nope')).toBeNull();
});
