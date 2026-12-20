<script lang="ts" module>
  import type { NodeId } from '../core/types';

  /**
   * W-13. Which activity's settings are open, or null. The page draws the
   * dialog rather than the row: moving an activity to another day moves its
   * row to another column, and a dialog the row owned would close under the
   * select that moved it.
   */
  export const calendarSettings = $state<{ id: NodeId | null }>({ id: null });
</script>

<script lang="ts">
  // W-5, W-7, W-10 to W-13: an activity's settings, in a dialog of their own —
  // how long it takes, and once on a day or weekly on some weekdays, so many
  // times or forever.
  //
  // A native `<dialog>` opened modal: the top layer, Escape and the focus trap
  // are the browser's. Each control is its own op the moment it changes, as
  // every editor here is, so there is nothing to commit and nothing to cancel.
  //
  // W-14 put the rest of the activity here too — the title and A-2's flag
  // (`PageTitle`), the note and A-1's tags (`NoteBody` with `TagEditor` beside
  // its controls, X-40's pair) and Delete — because the row is a seventh of the
  // page and keeps only its tick, its title and the button that opens this.
  //
  // W-15. `pane` draws the same form as a column beside the day rather than a
  // dialog over it: the today view at `lg` has the room, and a reader writing a
  // note wants the list beside it rather than under a backdrop.
  import {
    cleanMinutes,
    formatRepeat,
    lastOccurrence,
    MAX_MINUTES,
    MAX_TIMES,
    occurrenceOf,
    repeatOf,
    weekDays,
    weekdayName,
    weekdayOf,
    type Repeat,
  } from '../core/calendar';
  import { remove, setCalendarDay, setCalendarRepeat, setMinutes } from '../core/edit';
  import type { Node } from '../core/types';
  import type { Session } from '../app/Session.svelte';
  import type { ViewState } from '../app/view-state.svelte';
  import NoteBody from './NoteBody.svelte';
  import PageTitle from './PageTitle.svelte';
  import TagEditor from './TagEditor.svelte';

  let {
    session,
    view,
    id,
    now,
    pane = false,
    onclose,
  }: {
    session: Session;
    view: ViewState;
    id: string;
    now: number;
    /** W-15. A column beside the day rather than a modal dialog. */
    pane?: boolean;
    onclose?: () => void;
  } = $props();

  const node = $derived(session.tree.nodes[id]);
  const days = $derived(weekDays(now));
  const repeat = $derived(node ? repeatOf(node, now) : null);
  const last = $derived(
    node && repeat && node.day !== null && formatRepeat(repeat) === node.every
      ? lastOccurrence(node.day, repeat)
      : null,
  );
  /** Monday first, the way a week is read; the stored number is still 0 for Sunday. */
  const WEEK = [1, 2, 3, 4, 5, 6, 0];
  const SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  let dialog = $state<HTMLDialogElement | null>(null);

  $effect(() => {
    if (dialog && !dialog.open) dialog.showModal();
  });

  /** The dialog closes itself, and its `close` event is what tells the page. */
  function close(): void {
    if (dialog) dialog.close();
    else onclose?.();
  }

  // W-14. The row's `⋮` used to be the one place a phone could delete an
  // activity; it is here now, and the same T-7 op the menu wrote.
  function deleteActivity(): void {
    session.run((tree, ctx) => remove(tree, ctx, id));
    close();
  }

  // An empty field clears the duration; a number is put in range on the way to
  // the op rather than in the input, so a half-typed one is still being typed.
  function onMinutes(event: Event): void {
    const field = event.currentTarget as HTMLInputElement;
    const minutes = field.value.trim() === '' ? null : cleanMinutes(Number(field.value));
    if (field.value.trim() !== '' && minutes === null) return;
    session.run((tree, ctx) => setMinutes(tree, ctx, id, minutes));
  }

  function writeRepeat(next: Repeat | null): void {
    session.run((tree, ctx) => setCalendarRepeat(tree, ctx, id, next));
  }

  function toggleDay(day: number): void {
    if (!repeat) return;
    const has = repeat.days.includes(day);
    if (has && repeat.days.length === 1) return;
    writeRepeat({ ...repeat, days: has ? repeat.days.filter((d) => d !== day) : [...repeat.days, day] });
  }

  function onTimes(event: Event): void {
    if (!repeat) return;
    const value = (event.currentTarget as HTMLInputElement).value.trim();
    const times = value === '' ? null : Number(value);
    if (times !== null && !(times >= 1)) return;
    writeRepeat({ ...repeat, times });
  }

  function shortDate(day: string): string {
    const [year, month, date] = day.split('-').map(Number);
    return new Date(year ?? 1970, (month ?? 1) - 1, date ?? 1).toLocaleDateString(undefined, {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
    });
  }
</script>

<!-- One form, two containers — W-15. `node` is handed in rather than read, so
     the snippet sees it already checked. -->
{#snippet form(node: Node)}
  <PageTitle {session} {id} />

  <div class="flex flex-col gap-3">
    <label class="flex items-center gap-2">
      <span class="w-20 text-ink-muted">Duration</span>
      <input
        type="number"
        min="1"
        max={MAX_MINUTES}
        step="5"
        value={node.minutes ?? ''}
        class="w-20 rounded-md border border-line bg-transparent px-1.5 py-0.5 outline-none focus:border-accent"
        aria-label="How long, in minutes"
        data-testid="duration-minutes"
        oninput={onMinutes}
      />
      <span class="text-ink-muted">min</span>
    </label>

    <fieldset class="flex items-center gap-3">
      <legend class="sr-only">Repeat</legend>
      <span class="w-20 text-ink-muted" aria-hidden="true">Repeat</span>
      <label class="flex items-center gap-1">
        <input
          type="radio"
          name="repeat-{id}"
          checked={repeat === null}
          data-testid="calendar-once"
          onchange={() => writeRepeat(null)}
        />
        Once
      </label>
      <label class="flex items-center gap-1">
        <input
          type="radio"
          name="repeat-{id}"
          checked={repeat !== null}
          data-testid="calendar-weekly"
          onchange={() => writeRepeat({ days: [weekdayOf(occurrenceOf(node, now))], times: null })}
        />
        Weekly
      </label>
    </fieldset>

    {#if repeat === null}
      <label class="flex items-center gap-2">
        <span class="w-20 text-ink-muted">Day</span>
        <select
          class="rounded-md border border-line bg-surface px-1.5 py-0.5 outline-none focus:border-accent"
          aria-label="Day"
          data-testid="calendar-day-select"
          value={occurrenceOf(node, now)}
          onchange={(event) => {
            const day = (event.currentTarget as HTMLSelectElement).value;
            session.run((tree, ctx) => setCalendarDay(tree, ctx, id, day));
          }}
        >
          {#each days as day, index (day)}
            <option value={day}>{index === 0 ? `Today (${weekdayName(day)})` : weekdayName(day)}</option>
          {/each}
        </select>
      </label>
    {:else}
      <fieldset class="flex flex-wrap gap-1" data-testid="calendar-weekdays">
        <legend class="sr-only">On these weekdays</legend>
        {#each WEEK as day (day)}
          {@const on = repeat.days.includes(day)}
          <button
            type="button"
            class="w-10 rounded-md border py-0.5 text-xs {on
              ? 'border-accent bg-accent-soft text-accent'
              : 'border-line text-ink-muted hover:border-accent'}"
            aria-pressed={on}
            data-weekday={day}
            onclick={() => toggleDay(day)}
          >
            {SHORT[day]}
          </button>
        {/each}
      </fieldset>
      <label class="flex flex-wrap items-center gap-2">
        <span class="w-20 text-ink-muted">Stop after</span>
        <input
          type="number"
          min="1"
          max={MAX_TIMES}
          value={repeat.times ?? ''}
          placeholder="never"
          class="w-20 rounded-md border border-line bg-transparent px-1.5 py-0.5 outline-none focus:border-accent"
          aria-label="Stop after this many times, empty for never"
          data-testid="calendar-times"
          onchange={onTimes}
        />
        <span class="text-ink-muted">times</span>
        {#if last !== null}
          <span class="w-full text-xs text-ink-faint" data-testid="calendar-last">Last on {shortDate(last)}</span>
        {/if}
      </label>
    {/if}
  </div>

  <!-- X-40's pair, as the note pane draws it: the tags beside the format
       controls rather than on a line of their own. `fill` in the column alone,
       which has a height to fill; the dialog grows with what is written. -->
  <NoteBody {session} {id} compact fill={pane}>
    {#snippet trailing()}
      <TagEditor {session} {id} />
    {/snippet}
  </NoteBody>

  <div class="flex shrink-0 items-center justify-between">
    <button
      type="button"
      class="rounded-md border border-line px-3 py-1 text-danger hover:border-danger"
      data-testid="calendar-delete"
      onclick={deleteActivity}
    >
      Delete
    </button>
    {#if !pane}
      <button
        type="button"
        class="rounded-md border border-line px-3 py-1 hover:border-accent hover:text-accent"
        data-testid="calendar-editor-close"
        onclick={close}
      >
        Done
      </button>
    {/if}
  </div>
{/snippet}

{#if node}
  {#if pane}
    <!-- The note pane's column without its sheet, its grip or its add line: an
         activity holds no rows (W-1), and this is drawn at `lg` alone. -->
    <aside
      class="sticky top-0 flex h-dvh w-[var(--note-width)] shrink-0 flex-col border-l border-line bg-surface-raised text-sm"
      style="--note-width: {view.notePaneWidth}px"
      aria-label="Activity settings"
      data-testid="calendar-editor"
      data-pane="true"
    >
      <div class="flex shrink-0 justify-end px-4 py-2">
        <button
          type="button"
          class="row-control shrink-0 rounded px-2 py-1 text-ink-faint hover:text-ink"
          aria-label="Close the settings"
          data-testid="calendar-editor-close"
          onclick={close}
        >
          <span aria-hidden="true">✕</span>
        </button>
      </div>
      <div class="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-6">
        {@render form(node)}
      </div>
    </aside>
  {:else}
    <dialog
      bind:this={dialog}
      class="m-auto max-h-[calc(100dvh-2rem)] w-[28rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-line bg-surface p-4 text-sm text-ink backdrop:bg-black/40"
      aria-label="Activity settings"
      data-testid="calendar-editor"
      data-pane="false"
      onclose={() => onclose?.()}
      onclick={(event) => {
        if (event.target === dialog) dialog?.close();
      }}
    >
      <div class="flex flex-col gap-3">
        {@render form(node)}
      </div>
    </dialog>
  {/if}
{/if}
