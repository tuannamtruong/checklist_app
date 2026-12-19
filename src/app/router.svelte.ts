// Hash routing — X-7. The fragment never reaches the server, so the app deploys
// to any static host with no rewrite rules, and a deep link survives a cold
// launch from a home-screen icon because the document request is always
// index.html — X-8.

import { cleanTag } from '../core/tags';
import type { NodeId } from '../core/types';

export type Route =
  | { name: 'root' }
  | { name: 'node'; id: NodeId }
  | { name: 'today' }
  | { name: 'tomorrow' }
  | { name: 'timely' }
  | { name: 'calendar'; week: boolean }
  | { name: 'done' }
  | { name: 'conflicts' }
  | { name: 'search'; query: string }
  | { name: 'tags'; tags: readonly string[] }
  | { name: 'settings' }
  | { name: 'devices' }
  | { name: 'logs' }
  | { name: 'unknown'; hash: string };

export function routeOf(hash: string): Route {
  const path = hash.replace(/^#/, '');
  if (path === '' || path === '/') return { name: 'root' };
  // G-7. Two routes rather than one carrying which list: they are two pages a
  // person links to and returns to, and a day is not a parameter of anything.
  if (path === '/today') return { name: 'today' };
  if (path === '/tomorrow') return { name: 'tomorrow' };
  // R-8. A third list that is not the tree, and a third route beside the two.
  if (path === '/timely') return { name: 'timely' };
  // W-2. Today and the week are two routes, so either is linkable and Back
  // works — G-7's argument again — and nothing about the choice is stored.
  if (path === '/calendar') return { name: 'calendar', week: false };
  if (path === '/calendar/week') return { name: 'calendar', week: true };
  // A-7. The tags of the tree gathered away from any one list, and a route
  // rather than a panel for the reason every other nav entry is one: it is a
  // place, and a place is linkable. Which tags are chosen rides in it for F-5's
  // reason too — the fragment reaches no server, so a list of rows carrying two
  // tags survives a reload and pastes into another device.
  if (path === '/tags') return { name: 'tags', tags: [] };
  const tagged = /^\/tags\/(.*)$/.exec(path);
  if (tagged) return { name: 'tags', tags: decodeTags(tagged[1]!) };
  if (path === '/done') return { name: 'done' };
  if (path === '/conflicts') return { name: 'conflicts' };
  if (path === '/settings') return { name: 'settings' };
  if (path === '/devices') return { name: 'devices' };
  if (path === '/logs') return { name: 'logs' };
  // F-5. The query is a path segment rather than a query string, for the reason
  // X-7 already gives: it stays in the fragment, so a result list is linkable
  // and survives a cold launch without any of it reaching a server.
  if (path === '/search') return { name: 'search', query: '' };
  const search = /^\/search\/(.*)$/.exec(path);
  if (search) return { name: 'search', query: decodeURIComponent(search[1]!) };
  const node = /^\/n\/([^/]+)$/.exec(path);
  if (node) return { name: 'node', id: decodeURIComponent(node[1]!) };
  return { name: 'unknown', hash: path };
}

export function hrefOf(route: Route): string {
  switch (route.name) {
    case 'root':
      return '#/';
    case 'node':
      return `#/n/${encodeURIComponent(route.id)}`;
    case 'today':
      return '#/today';
    case 'tomorrow':
      return '#/tomorrow';
    case 'timely':
      return '#/timely';
    case 'calendar':
      return route.week ? '#/calendar/week' : '#/calendar';
    case 'tags':
      return route.tags.length === 0 ? '#/tags' : `#/tags/${encodeTags(route.tags)}`;
    case 'done':
      return '#/done';
    case 'conflicts':
      return '#/conflicts';
    case 'search':
      return route.query === '' ? '#/search' : `#/search/${encodeURIComponent(route.query)}`;
    case 'settings':
      return '#/settings';
    case 'devices':
      return '#/devices';
    case 'logs':
      return '#/logs';
    case 'unknown':
      return `#${route.hash}`;
  }
}

/** G-7's two, in the nav under `All` — requirements.md §4.4. */
export const TODAY_HREF = hrefOf({ name: 'today' });
export const TOMORROW_HREF = hrefOf({ name: 'tomorrow' });

/** R-8's third, beside them and for the same reason — requirements.md §4.5. */
export const TIMELY_HREF = hrefOf({ name: 'timely' });

/** W-2's two, the fourth list's today and its week — requirements.md §4.7. */
export const CALENDAR_HREF = hrefOf({ name: 'calendar', week: false });
export const CALENDAR_WEEK_HREF = hrefOf({ name: 'calendar', week: true });

/**
 * A-7. Several tags in one path segment, comma-separated and each encoded on
 * its own — a tag may hold a space (`src/core/tags.ts` collapses runs of them
 * but keeps one), and a comma is not a character `cleanTag` ever leaves in.
 */
function encodeTags(tags: readonly string[]): string {
  return tags.map((tag) => encodeURIComponent(tag)).join(',');
}

function decodeTags(segment: string): string[] {
  return segment
    .split(',')
    .map((part) => cleanTag(decodeURIComponent(part)))
    .filter((tag) => tag !== '');
}

/** A-7's view, in the nav between Search and Done — requirements.md §4.2. */
export const TAGS_HREF = hrefOf({ name: 'tags', tags: [] });

export function tagsHref(tags: readonly string[]): string {
  return hrefOf({ name: 'tags', tags });
}

/** T-12's view, always in the nav — see requirements.md §5 Navigation and routing. */
export const DONE_HREF = hrefOf({ name: 'done' });

/**
 * §9's view, in the nav only when it has rows. It is still routable when it does
 * not, so a link to it answers "nothing to report" rather than the recovery page.
 */
export const CONFLICTS_HREF = hrefOf({ name: 'conflicts' });

/** §6's view and X-12's, both permanent in the nav — see requirements.md §5. */
export const SEARCH_HREF = hrefOf({ name: 'search', query: '' });
export const SETTINGS_HREF = hrefOf({ name: 'settings' });

/**
 * §8's view and D-4's. Neither is in the nav: both say something about *this*
 * device rather than about the tree, and `#/settings` is where this device is
 * already the subject — requirements.md §5.
 */
export const DEVICES_HREF = hrefOf({ name: 'devices' });
export const LOGS_HREF = hrefOf({ name: 'logs' });

export function nodeHref(id: NodeId): string {
  return hrefOf({ name: 'node', id });
}

export function searchHref(query: string): string {
  return hrefOf({ name: 'search', query });
}

export class Router {
  route = $state<Route>({ name: 'root' });

  constructor() {
    this.route = routeOf(window.location.hash);
    window.addEventListener('hashchange', () => {
      this.route = routeOf(window.location.hash);
    });
  }

  go(route: Route): void {
    window.location.hash = hrefOf(route);
  }
}
