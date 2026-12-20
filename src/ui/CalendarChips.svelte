<script lang="ts">
  // W-8 and W-13: what a calendar row says about itself — where it was carried
  // from — and the one button that opens its settings.
  //
  // One button rather than a chip per field: duration, once or weekly, the
  // weekdays and the count are one dialog (`CalendarEditor`). The glyph alone —
  // W-14: in a seventh of the page a summary beside it was a second line, so the
  // duration is in the label for a screen reader and in the dialog for everyone.
  //
  // W-16. `h-8` is the row's height inside its border, so the target grows by a
  // third with nothing moving: a wider one would take it from the title, which
  // a week column has 65px of.
  import { carriedFrom, formatMinutes, isWeekly, shortWeekdayName } from '../core/calendar';
  import type { Node } from '../core/types';

  let {
    node,
    now,
    onedit,
  }: {
    node: Node;
    now: number;
    onedit: () => void;
  } = $props();

  const carried = $derived(carriedFrom(node, now));
  const weekly = $derived(isWeekly(node));
</script>

<div class="flex shrink-0 items-center gap-1">
  {#if carried !== null}
    <span class="hidden text-xs text-ink-faint sm:inline" data-testid="calendar-carried">
      from {shortWeekdayName(carried)}
    </span>
  {/if}
  <button
    type="button"
    class="row-control row-icon h-8 shrink-0 px-0.5 text-ink-faint hover:text-accent"
    aria-label={`Settings${node.minutes === null ? '' : `, takes ${formatMinutes(node.minutes)}`}, ${weekly ? 'repeats weekly' : 'once'}`}
    title="Settings"
    data-testid="calendar-settings"
    data-minutes={node.minutes ?? ''}
    data-weekly={weekly}
    onclick={onedit}
  >
    ⚙
  </button>
</div>
