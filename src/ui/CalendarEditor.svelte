<script lang="ts">
  // W-5 and W-10: an activity's two fields, edited under its row — how many
  // minutes it takes, and which of the seven days it is on.
  //
  // Opened from the duration chip or from the row menu, exactly as
  // `RepeatEditor` is. Each control is its own op the moment it changes, so
  // there is nothing to commit and nothing to cancel. The day is a native
  // `<select>`: a phone and a screen reader both have one — past_decision.md §25.10.
  import { cleanMinutes, MAX_MINUTES, occurrenceOf, weekDays, weekdayName } from '../core/calendar';
  import { setCalendarDay, setMinutes } from '../core/edit';
  import type { Session } from '../app/Session.svelte';

  let {
    session,
    id,
    now,
    autofocus = false,
    onclose,
  }: {
    session: Session;
    id: string;
    now: number;
    autofocus?: boolean;
    onclose?: () => void;
  } = $props();

  const node = $derived(session.tree.nodes[id]);
  const days = $derived(weekDays(now));

  let input = $state<HTMLInputElement | null>(null);

  $effect(() => {
    if (autofocus) input?.select();
  });

  // An empty field clears the duration; a number is put in range on the way to
  // the op rather than in the input, so a half-typed one is still being typed.
  function onMinutes(event: Event): void {
    const field = event.currentTarget as HTMLInputElement;
    const minutes = field.value.trim() === '' ? null : cleanMinutes(Number(field.value));
    if (field.value.trim() !== '' && minutes === null) return;
    session.run((tree, ctx) => setMinutes(tree, ctx, id, minutes));
  }

  function onDay(event: Event): void {
    const day = (event.currentTarget as HTMLSelectElement).value;
    session.run((tree, ctx) => setCalendarDay(tree, ctx, id, day));
  }
</script>

{#if node}
  <div class="flex flex-wrap items-center gap-2 text-xs text-ink-muted" data-testid="calendar-editor">
    <input
      bind:this={input}
      type="number"
      min="1"
      max={MAX_MINUTES}
      step="5"
      value={node.minutes ?? ''}
      class="w-16 rounded-md border border-line bg-transparent px-1.5 py-0.5 text-xs outline-none focus:border-accent"
      aria-label="How long, in minutes"
      data-testid="duration-minutes"
      oninput={onMinutes}
      onkeydown={(event) => {
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault();
          onclose?.();
        }
      }}
    />
    <span>min, on</span>
    <select
      class="rounded-md border border-line bg-surface px-1.5 py-0.5 text-xs outline-none focus:border-accent"
      aria-label="Day"
      data-testid="calendar-day-select"
      value={occurrenceOf(node, now)}
      onchange={onDay}
    >
      {#each days as day, index (day)}
        <option value={day}>{index === 0 ? `Today (${weekdayName(day)})` : weekdayName(day)}</option>
      {/each}
    </select>
    <button
      type="button"
      class="row-control rounded px-1.5 py-0.5 text-ink-faint hover:text-ink"
      aria-label="Close"
      data-testid="calendar-editor-close"
      onclick={() => onclose?.()}
    >
      ✕
    </button>
  </div>
{/if}
