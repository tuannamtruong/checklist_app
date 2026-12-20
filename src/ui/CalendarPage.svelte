<script lang="ts">
  // W-2 and W-3: Calendar, the fourth list that is not the tree.
  //
  // Today at `#/calendar`, seven days from today at `#/calendar/week`: one page
  // asked about one date or seven, each a `CalendarDay`. Seven are seven columns
  // at `lg` and seven stacked rows below it — today is the left column and the
  // top row, so both readings of "today first" hold. requirements.md §4.7.
  //
  // W-15. The today view at `lg` draws an activity's settings as a column on
  // the right, as `App` draws a note beside its list; the week fills the page,
  // and below `lg` there is no right side, so both keep the dialog.
  import { onDestroy } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { dayKey } from '../core/agenda';
  import { weekDays } from '../core/calendar';
  import { CALENDAR } from '../core/types';
  import { CALENDAR_HREF, CALENDAR_WEEK_HREF } from '../app/router.svelte';
  import type { Session } from '../app/Session.svelte';
  import type { ViewState } from '../app/view-state.svelte';
  import type { RowFocus } from './focus.svelte';
  import CalendarDay from './CalendarDay.svelte';
  import CalendarEditor, { calendarSettings } from './CalendarEditor.svelte';
  import QuickAdd from './QuickAdd.svelte';

  let {
    session,
    view,
    focus,
    now,
    week,
  }: {
    session: Session;
    view: ViewState;
    focus: RowFocus;
    /** W-8. The day is asked of a clock the app owns, never of the logic layer. */
    now: number;
    week: boolean;
  } = $props();

  const days = $derived(weekDays(now));

  /**
   * Tailwind's `lg`. A `<dialog>` and an `<aside>` are two elements rather than
   * two styles of one, so this is the one breakpoint asked in script.
   */
  const wide = new MediaQuery('min-width: 64rem');

  // The open settings are this page's: a column left open on the way out would
  // be waiting the next time the calendar opened.
  onDestroy(() => (calendarSettings.id = null));
</script>

<!-- W-15. The page and, at `lg` in the today view, the settings column beside
     it — `App`'s list-and-pane row, with the calendar on the left. -->
<div class="flex items-start">
  <div class="min-w-0 flex-1">
    <!-- X-26 and X-27, the same header every list page has. It files a weekly
         activity on today's weekday; a column of the week has its own line. -->
    <header
      class="sticky top-0 z-20 hidden border-b border-line bg-surface px-4 py-3 md:block"
      data-testid="page-header"
    >
      <div class="flex max-w-3xl">
        <div class="flex max-w-xl flex-1">
          <QuickAdd {session} {focus} parent={CALENDAR} day={dayKey(now)} every="7d" taskOnly />
        </div>
      </div>
    </header>

    <div
      class="flex flex-col gap-4 px-4 py-6"
      class:max-w-3xl={!week}
      data-testid="calendar-page"
      data-week={week}
    >
      <div class="flex items-center gap-3">
        <h1 class="text-2xl font-semibold" data-testid="page-title">Calendar</h1>
        <!-- W-2. Two links rather than a toggle with state: each is a route. -->
        <nav class="flex rounded-md border border-line text-sm" aria-label="Calendar range">
          {#each [{ href: CALENDAR_HREF, label: 'Today', on: !week }, { href: CALENDAR_WEEK_HREF, label: 'Week', on: week }] as link (link.href)}
            <a
              href={link.href}
              class="rounded-md px-2.5 py-1 hover:text-accent"
              class:bg-accent-soft={link.on}
              class:text-ink-muted={!link.on}
              aria-current={link.on ? 'page' : undefined}
              data-testid="calendar-range"
            >
              {link.label}
            </a>
          {/each}
        </nav>
      </div>

      {#if week}
        <div class="grid grid-cols-1 gap-4 lg:grid-cols-7" data-testid="calendar-week">
          {#each days as date (date)}
            <CalendarDay {session} {view} {focus} {now} {date} addLine />
          {/each}
        </div>
      {:else}
        <CalendarDay {session} {view} {focus} {now} date={days[0]!} />
      {/if}
    </div>
  </div>

  {#if calendarSettings.id !== null}
    {#key calendarSettings.id}
      <CalendarEditor
        {session}
        {view}
        id={calendarSettings.id}
        {now}
        pane={!week && wide.current}
        onclose={() => (calendarSettings.id = null)}
      />
    {/key}
  {/if}
</div>
