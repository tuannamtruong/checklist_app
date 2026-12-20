// What to call the place a row hangs under.
//
// R-1 and W-1 gave the app two more roots, so "the top level" is three answers
// rather than one: a row in the tree comes from `All`, a chore from Timely and
// an activity from Calendar. Three views print a path (breadcrumbs, the Done
// view and search), and this is the one place that knows the answer.

import { rootOf, type ResolvedTree } from '../core/tree';
import { CALENDAR, TIMELY, type NodeId } from '../core/types';
import { CALENDAR_HREF, TIMELY_HREF } from '../app/router.svelte';

export interface RootLabel {
  label: string;
  href: string;
}

export function rootLabelOf(tree: ResolvedTree, id: NodeId): RootLabel {
  const root = rootOf(tree, id);
  // R-1. The third list has one name whichever day the item is next due on: the
  // day is a countdown rather than a place, so it names no second list here.
  if (root === TIMELY) return { label: 'Timely', href: TIMELY_HREF };
  // W-1. One name too: which day an activity is on is a read, not a place.
  if (root === CALENDAR) return { label: 'Calendar', href: CALENDAR_HREF };
  return { label: 'All', href: '#/' };
}

/** The Done view's and search's one-line path, root included when it is not `All`. */
export function pathLabelOf(
  tree: ResolvedTree,
  id: NodeId,
  path: readonly NodeId[],
): string {
  const root = rootLabelOf(tree, id);
  const names = path.map((ancestor) => tree.nodes[ancestor]?.title || 'Untitled');
  if (root.label !== 'All') names.unshift(root.label);
  return names.length === 0 ? root.label : names.join(' / ');
}
