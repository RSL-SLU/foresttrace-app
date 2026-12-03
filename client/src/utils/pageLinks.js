/**
 * Addresses for the app's pages, so menu items can be linked and shared:
 *
 *   /                   landing page
 *   /?page=map          the map
 *   /?page=<id>         a page from the top menu (PAGE_IDS)
 *   /?story=<slug>      a featured story
 *
 * A query rather than a path: it needs no server rewrite, and /stories/<user>/
 * <slug> already serves the story maps users publish.
 */
export const PAGE_IDS = ['stories', 'about', 'help', 'news', 'publication', 'documentation'];

export const pageLink = (page) => (page ? `/?page=${page}` : '/?page=map');

/** What an address's query asks to show. */
export function viewFromSearch(search) {
  const params = new URLSearchParams(search);
  const story = params.get('story') || null;
  if (story) return { showApp: true, page: 'stories', story };
  const id = params.get('page');
  const page = PAGE_IDS.includes(id) ? id : null;
  return { showApp: Boolean(page) || id === 'map', page, story: null };
}

/** The query for a view, keeping parameters that belong to something else. */
export function searchForView(search, { showApp, page, story }) {
  const params = new URLSearchParams(search);
  params.delete('page');
  params.delete('story');
  if (showApp && page === 'stories' && story) params.set('story', story);
  else if (showApp) params.set('page', page || 'map');
  const query = params.toString();
  return query ? `?${query}` : '';
}

/** Click handler for an in-app link: modified clicks keep the browser's behaviour. */
export const inApp = (fn) => (e) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  fn();
};
