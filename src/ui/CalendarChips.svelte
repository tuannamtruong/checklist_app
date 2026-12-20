<script lang="ts">
  // W-8 and W-13: what a calendar row says about itself — where it was carried
  // from — and the one button that opens its settings.
  //
  // One button rather than a chip per field: duration, once or weekly, the
  // weekdays and the count are one dialog (`CalendarEditor`), and the button
  // reads as a summary of it — the duration, and `↻` while it repeats.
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
  const summary = $derived(
    [node.minutes === null ? '' : formatMinutes(node.minutes), weekly ? '↻' : ''].filter(Boolean).join(' '),
  );
</script>

<div class="flex shrink-0 items-center gap-1">
  {#if carried !== null}
    <span class="hidden text-xs text-ink-faint sm:inline" data-testid="calendar-carried">
      from {shortWeekdayName(carried)}
    </span>
  {/if}
  <button
    type="button"
    class="row-control rounded border border-line px-1.5 text-xs text-ink-muted hover:border-accent hover:text-accent"
    aria-label={`Settings${node.minutes === null ? '' : `, takes ${formatMinutes(node.minutes)}`}, ${weekly ? 'repeats weekly' : 'once'}`}
    title="Settings"
    data-testid="calendar-settings"
    data-minutes={node.minutes ?? ''}
    data-weekly={weekly}
    onclick={onedit}
  >
    ⚙{summary === '' ? '' : ` ${summary}`}
  </button>
</div>
