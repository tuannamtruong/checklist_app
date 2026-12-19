<script lang="ts">
  // W-5, W-7 and W-8: what a calendar row says about itself — where it was
  // carried from, how long it takes, and whether it comes back next week.
  //
  // The duration chip opens `CalendarEditor` under the row, the shape
  // `RepeatChip` already has. The repeat chip is a toggle rather than an editor:
  // weekly or once is two states, and the press is the whole edit — one `set
  // every` of `7d` or null.
  import { carriedFrom, formatMinutes, isWeekly, shortWeekdayName } from '../core/calendar';
  import { setEvery } from '../core/edit';
  import type { Node } from '../core/types';
  import type { Session } from '../app/Session.svelte';

  let {
    session,
    node,
    now,
    onedit,
  }: {
    session: Session;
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
    class="row-control rounded border border-line px-1.5 text-xs text-ink-muted hover:border-accent hover:text-accent"
    aria-label={node.minutes === null
      ? 'Set how long it takes, and the day'
      : `Takes ${formatMinutes(node.minutes)} — change it, or the day`}
    title="Duration and day"
    data-testid="duration-chip"
    data-minutes={node.minutes ?? ''}
    onclick={onedit}
  >
    {node.minutes === null ? '⏱' : formatMinutes(node.minutes)}
  </button>
  <button
    type="button"
    class="row-control rounded border border-line px-1.5 text-xs hover:border-accent hover:text-accent"
    class:text-ink-muted={weekly}
    class:text-ink-faint={!weekly}
    aria-pressed={weekly}
    aria-label={weekly ? 'Repeats every week — make it once' : 'Happens once — make it weekly'}
    title={weekly ? 'Every week' : 'Once'}
    data-testid="calendar-repeat"
    onclick={() => session.run((tree, c) => setEvery(tree, c, node.id, weekly ? null : '7d'))}
  >
    {weekly ? '↻' : '1×'}
  </button>
</div>
