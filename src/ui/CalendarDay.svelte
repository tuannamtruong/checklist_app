<script lang="ts">
  // W-4 and W-5: one date of the Calendar — a header with what is left of the
  // day, and the activities on it, stacked in sibling order.
  //
  // It adds no row rendering of its own: `TreeView` over `CALENDAR` with this
  // date's activities as its `only` set, the mechanism A-4 and G-3 already use.
  // So the keyboard, the menu, the caret and a drag within the day come free,
  // and `↑`/`↓` stay inside this column because the rows are this column's.
  import { dayKey } from '../core/agenda';
  import { calendarIds, dayTotal, formatMinutes, weekdayName } from '../core/calendar';
  import { CALENDAR } from '../core/types';
  import type { Session } from '../app/Session.svelte';
  import type { ViewState } from '../app/view-state.svelte';
  import type { RowFocus } from './focus.svelte';
  import { calendarSettings } from './CalendarEditor.svelte';
  import QuickAdd from './QuickAdd.svelte';
  import TreeView from './TreeView.svelte';

  let {
    session,
    view,
    focus,
    now,
    date,
    addLine = false,
  }: {
    session: Session;
    view: ViewState;
    focus: RowFocus;
    now: number;
    /** `YYYY-MM-DD`, one of `weekDays(now)`. */
    date: string;
    /** K-8's line, filing for this date. The today view has the page's instead. */
    addLine?: boolean;
  } = $props();

  const only = $derived(calendarIds(session.tree, date, now));
  const total = $derived(dayTotal(session.tree, date, now));
  const today = $derived(date === dayKey(now));
  const shortDate = $derived.by(() => {
    const [year, month, day] = date.split('-').map(Number);
    return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
    });
  });
</script>

<section
  class="flex min-w-0 flex-col gap-1"
  data-testid="calendar-day"
  data-date={date}
  data-today={today}
  aria-label={weekdayName(date)}
>
  <header class="flex items-baseline gap-2 border-b border-line pb-1">
    <h2 class="truncate text-sm font-semibold" class:text-accent={today}>
      {today ? 'Today' : weekdayName(date)}
    </h2>
    <span class="shrink-0 text-xs text-ink-faint">{shortDate}</span>
    <!-- W-5. What is left of the day, and nothing when nothing is. -->
    {#if total > 0}
      <span class="ml-auto shrink-0 text-xs text-ink-muted" data-testid="day-total">
        {formatMinutes(total)}
      </span>
    {/if}
  </header>

  {#if addLine}
    <!-- A row of its own: QuickAdd grows with `flex-1`, and in this column that
         would be downwards, to the height of the tallest day in the grid. -->
    <div class="flex">
      <QuickAdd {session} {focus} parent={CALENDAR} day={date} every="7d" taskOnly />
    </div>
  {/if}

  <!-- W-15. The row whose settings are open is marked as X-41 marks an open
       note's. W-14: an empty day is its header and nothing under it. -->
  <TreeView {session} {view} {focus} parent={CALENDAR} {now} {only} {date} open={calendarSettings.id} />
</section>
