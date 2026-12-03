import { PAGE_IDS, pageLink, searchForView, viewFromSearch } from './pageLinks';

test('every menu page survives a round trip through its address', () => {
  PAGE_IDS.forEach((page) => {
    const view = { showApp: true, page, story: null };
    expect(viewFromSearch(searchForView('', view))).toEqual(view);
    expect(viewFromSearch(pageLink(page).slice(1))).toEqual(view);
  });
});

test('landing, map and stories', () => {
  expect(viewFromSearch('')).toEqual({ showApp: false, page: null, story: null });
  expect(viewFromSearch(pageLink(null).slice(1))).toEqual({ showApp: true, page: null, story: null });
  expect(viewFromSearch('?story=x')).toEqual({ showApp: true, page: 'stories', story: 'x' });
  expect(searchForView('?page=news', { showApp: false, page: null, story: null })).toBe('');
});

test('unknown pages fall back to the landing page; other parameters are kept', () => {
  expect(viewFromSearch('?page=bogus').showApp).toBe(false);
  expect(searchForView('?alert=1', { showApp: true, page: 'news', story: null })).toBe('?alert=1&page=news');
});
