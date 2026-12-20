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
  import { setCalendarDay, setCalendarRepeat, setMinutes } from '../core/edit';
  import type { Session } from '../app/Session.svelte';

  let {
    session,
    id,
    now,
    onclose,
  }: {
    session: Session;
    id: string;
    now: number;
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

{#if node}
  <dialog
    bind:this={dialog}
    class="m-auto w-[22rem] max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-surface p-4 text-sm text-ink backdrop:bg-black/40"
    aria-label="Activity settings"
    data-testid="calendar-editor"
    onclose={() => onclose?.()}
    onclick={(event) => {
      if (event.target === dialog) dialog?.close();
    }}
  >
    <h2 class="mb-3 truncate font-semibold">{node.title || 'Untitled'}</h2>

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

    <div class="mt-4 flex justify-end">
      <button
        type="button"
        class="rounded-md border border-line px-3 py-1 hover:border-accent hover:text-accent"
        data-testid="calendar-editor-close"
        onclick={() => dialog?.close()}
      >
        Done
      </button>
    </div>
  </dialog>
{/if}
