<script lang="ts">
  // One row of the tree: a checkbox or a kind icon, an editable title, and the
  // menu that carries every action the keyboard has.
  //
  // The title in the input is a draft, not the node's title. An op is emitted
  // when the edit is committed, so a rename costs one write rather than one per
  // keystroke — and Escape can put the row back without ever having written.
  import {
    canDrop,
    dropOnto,
    setTitle,
    tickCalendar,
    tickTimely,
    toggleDone,
    turnInto,
  } from '../core/edit';
  import { isTickedOn } from '../core/calendar';
  import { childrenOf, rootOf } from '../core/tree';
  import { isDue } from '../core/timely';
  import { CALENDAR, TIMELY, type NodeId } from '../core/types';
  import type { RowActionContext } from './actions';
  import { handleRowKey } from './keyboard';
  import { rowAbove, rowBelow } from './rows';
  import BodyChip from './BodyChip.svelte';
  import CalendarChips from './CalendarChips.svelte';
  import CalendarEditor from './CalendarEditor.svelte';
  import KindIcon from './KindIcon.svelte';
  import PriorityFlag from './PriorityFlag.svelte';
  import RepeatChip from './RepeatChip.svelte';
  import RepeatEditor from './RepeatEditor.svelte';
  import RowMenu from './RowMenu.svelte';
  import TagChips from './TagChips.svelte';
  import TagEditor from './TagEditor.svelte';
  import { nodeHref } from '../app/router.svelte';
  import type { RowDrag } from './drag.svelte';

  let {
    ctx,
    depth,
    drag,
    open = false,
  }: {
    ctx: RowActionContext;
    depth: number;
    drag: RowDrag;
    /** X-41. Whether this row's body is the one the pane draws. */
    open?: boolean;
  } = $props();

  const id: NodeId = $derived(ctx.id);
  const session = $derived(ctx.session);
  const view = $derived(ctx.view);
  const focus = $derived(ctx.focus);

  const node = $derived(session.tree.nodes[id]);
  const children = $derived(childrenOf(session.tree, id));
  const collapsed = $derived(view.isCollapsed(id));

  // R-3. A timely row's box says whether the chore is waiting rather than
  // whether it is finished — nothing here is ever `done`, which is what keeps it
  // out of T-11's filter and T-12's archive. `waiting` is the whole difference.
  const inTimely = $derived(rootOf(session.tree, id) === TIMELY);
  const waiting = $derived(inTimely && node !== undefined && !isDue(node, ctx.now));
  // W-6. A calendar row's box says whether this occurrence is ticked, and the
  // row fades and stays — `ticked` is never `done`.
  const inCalendar = $derived(rootOf(session.tree, id) === CALENDAR);
  const ticked = $derived(inCalendar && node !== undefined && isTickedOn(node, ctx.now));

  let input = $state<HTMLInputElement | null>(null);
  let editing = $state(false);
  let draft = $state('');
  /** A-1. The row's tag editor, opened from the menu and closed by Escape. */
  let taggingOpen = $state(false);
  /** R-7. The row's repeat editor, opened from the chip or from the menu. */
  let repeatOpen = $state(false);
  /** W-5 and W-10. The row's duration-and-day editor. */
  let calendarOpen = $state(false);

  // A rename that arrives from outside — a peer's, in M2 — must show without
  // stealing what this device is halfway through typing. X-10 with a caret.
  $effect(() => {
    const title = node?.title ?? '';
    if (!editing) draft = title;
  });

  $effect(() => {
    focus.seq;
    if (focus.id !== id || !input) return;
    input.focus();
    const at = focus.caret === 'start' ? 0 : input.value.length;
    input.setSelectionRange(at, at);
  });

  function commit(): void {
    editing = false;
    session.run((tree, c) => setTitle(tree, c, id, draft));
  }

  // T-11: ticking removes the row from under the cursor, so the caret has to be
  // put somewhere. The row below is the one the user is working towards; the row
  // above is the fallback when this was the last one.
  function tick(): void {
    // R-3. A timely row does not leave, so the caret has nowhere to be put: the
    // row under the pointer is still the row under the pointer afterwards.
    if (inTimely) {
      session.run((tree, c) => tickTimely(tree, c, id));
      return;
    }
    if (inCalendar) {
      session.run((tree, c) => tickCalendar(tree, c, id));
      return;
    }
    const next = rowBelow(ctx.rows, id) ?? rowAbove(ctx.rows, id);
    session.run((tree, c) => toggleDone(tree, c, id));
    if (next) focus.request(next);
  }

  // T-14. The whole gesture lives on the grip: it captures the pointer, so the
  // rows being crossed hear nothing and `RowDrag` hit-tests the document instead.
  const drop = $derived(drag.target?.id === id ? drag.target : null);
  const refused = $derived(drop !== null && drag.refused);

  function onDragStart(event: PointerEvent): void {
    // A pointer that started on the grip is a drag and nothing else: no scroll
    // on a phone, and no focus stolen from the title being typed.
    event.preventDefault();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag.start(id);
  }

  function onDragMove(event: PointerEvent): void {
    if (drag.id !== id) return;
    drag.over(event.clientX, event.clientY, (target) =>
      canDrop(session.tree, id, target.id, target.where),
    );
  }

  // T-16, the touch half of the same drag. A coarse pointer has no grip to press,
  // so the row itself is picked up by a finger held on it — and a mouse never
  // takes this path, because on a desktop the grip is right there under it.
  function onRowPointerDown(event: PointerEvent): void {
    if (event.pointerType === 'mouse') return;
    // A button and a link mean what they say, even under a long press.
    if ((event.target as HTMLElement | null)?.closest('button, a')) return;
    const row = event.currentTarget as HTMLElement;
    drag.arm(id, event.clientX, event.clientY, () => {
      row.setPointerCapture(event.pointerId);
      // A row being dragged under an open keyboard is half a screen of it. The
      // title commits on its way out, which is the ordinary blur — nothing new.
      (document.activeElement as HTMLElement | null)?.blur();
    });
  }

  function onRowPointerMove(event: PointerEvent): void {
    if (event.pointerType === 'mouse') return;
    if (drag.id === id) onDragMove(event);
    else drag.armedMove(event.clientX, event.clientY);
  }

  function onRowPointerUp(event: PointerEvent): void {
    if (event.pointerType === 'mouse') return;
    drag.disarm();
    if (drag.id === id) onDragEnd();
  }

  function onRowPointerCancel(event: PointerEvent): void {
    if (event.pointerType === 'mouse') return;
    drag.disarm();
    if (drag.id === id) drag.cancel();
  }

  function onDragEnd(): void {
    const target = drag.end();
    if (!target) return;
    // A drop into a collapsed row would otherwise put the row somewhere the
    // user cannot see, which reads exactly like losing it.
    if (target.where === 'inside') view.expand(target.id);
    session.run((tree, c) => dropOnto(tree, c, id, target.id, target.where));
  }

  function onKeyDown(event: KeyboardEvent): void {
    const handled = handleRowKey(event, {
      ...ctx,
      draft,
      discardDraft: () => {
        draft = node?.title ?? '';
        editing = false;
      },
    });
    if (handled) event.preventDefault();
  }
</script>

{#if node}
  <div
    class="group flex items-center gap-1 rounded-md border-y-2 border-transparent pr-1 {open
      ? ''
      : 'hover:bg-surface-sunken focus-within:bg-surface-sunken'}"
    class:opacity-50={drag.id === id || waiting || ticked}
    class:flex-wrap={inCalendar}
    class:border-t-accent={drop?.where === 'before' && !refused}
    class:border-b-accent={drop?.where === 'after' && !refused}
    class:bg-accent-soft={(drop?.where === 'inside' && !refused) || open}
    class:outline-2={refused}
    class:outline-danger={refused}
    data-testid="row"
    data-row-id={id}
    data-kind={node.kind}
    data-depth={depth}
    data-drop={drop?.where ?? ''}
    data-drop-refused={refused}
    data-dragging={drag.id === id}
    data-waiting={waiting}
    data-ticked={ticked}
    data-open={open}
    role="group"
    aria-label={node.title || 'Untitled'}
    onpointerdown={onRowPointerDown}
    onpointermove={onRowPointerMove}
    onpointerup={onRowPointerUp}
    onpointercancel={onRowPointerCancel}
  >
    <!-- T-14 on a desktop, on hover or focus: a grip on every row at rest is a
         column of dots down the page. There is none at all on a touch screen —
         T-16 picks the row up by holding a finger on it. -->
    <button
      type="button"
      class="drag-handle row-control row-icon w-4 shrink-0 cursor-grab text-ink-faint opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
      aria-label="Move {node.title || 'untitled'}"
      data-testid="drag-handle"
      onpointerdown={onDragStart}
      onpointermove={onDragMove}
      onpointerup={onDragEnd}
      onpointercancel={() => drag.cancel()}
    >
      <span aria-hidden="true">⠿</span>
    </button>

    <!-- T-15. The indent starts here, after the grip, rather than on the row:
         a grip that moved right with the nesting made a staircase of the one
         control that means the same thing at every depth. -->
    <!-- W-1. A calendar row never holds anything, and its column is a seventh
         of the page: the button is not drawn rather than drawn invisible. -->
    {#if !inCalendar}
    <button
      type="button"
      class="row-control row-icon w-5 shrink-0 text-ink-faint hover:text-ink"
      class:invisible={children.length === 0}
      style="margin-left: {depth * 1.25}rem"
      aria-label={collapsed ? 'Expand' : 'Collapse'}
      aria-expanded={children.length > 0 ? !collapsed : undefined}
      data-testid="disclosure"
      onclick={() => view.toggleCollapsed(id)}
    >
      <span class="inline-block transition-transform" class:-rotate-90={collapsed} aria-hidden="true">▾</span>
    </button>
    {/if}

    <!-- Always unchecked in practice: T-11 takes a ticked row out of the tree,
         so the only place a checked box renders is the Done view. -->
    {#if node.kind === 'task'}
      <!-- The target is the label, never the box: a checkbox is drawn at its own
           width and height, so a thumb-sized minimum on it would draw a
           thumb-sized tick rather than give a small one room to be hit. -->
      <label class="row-control row-icon shrink-0">
        <input
          type="checkbox"
          class="size-[0.8rem] accent-accent"
          checked={inTimely ? waiting : inCalendar ? ticked : node.done}
          aria-label="Done"
          data-testid="done"
          onchange={tick}
        />
      </label>
    {:else}
      <a
        href={nodeHref(id)}
        class="row-control row-icon shrink-0 text-ink-muted hover:text-accent"
        aria-label="Open {node.title || 'untitled'}"
        data-testid="open"
      >
        <KindIcon kind={node.kind} class="size-[1.2rem]" />
      </a>
    {/if}

    <input
      bind:this={input}
      bind:value={draft}
      class="min-w-0 flex-1 bg-transparent px-1 py-1.5 text-sm outline-none placeholder:text-ink-faint {inCalendar
        ? 'basis-18'
        : ''}"
      placeholder="Untitled"
      data-testid="title"
      onfocus={() => {
        editing = true;
        // X-30 reads this: a caret landing in the title of a row that has a
        // body raises the pane — a note, or a task since K-12 — and one landing
        // in a folder's leaves whatever is there alone. Never cleared on blur
        // either, which is what lets the reader click from the title into the
        // body itself — §10.3.
        focus.enter(id, node.kind);
      }}
      oninput={() => (editing = true)}
      onblur={commit}
      onkeydown={onKeyDown}
    />

    <!-- X-39, first in the strip so it is in the same place on every task
         whatever a row's tags do. A task only: the other two kinds are opened by
         the icon at the head of the row, and this is the slot a task spent on
         its checkbox — requirements.md §10.3. -->
    {#if node.kind === 'task'}
      <BodyChip {id} title={node.title} filled={(node.body ?? '') !== ''} />
      <!-- K-13. One way only: a task that turned out to be a note is common, and
           the way back is K-5's menu like every other kind change. Not in
           Timely, which holds tasks and nothing else — R-1. Drawn while the row
           is hovered or holds the caret, which a tap on a phone gives too. -->
      {#if !inTimely && !inCalendar}
        <button
          type="button"
          class="row-control row-icon shrink-0 text-ink-faint opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 hover:text-accent focus-visible:opacity-100"
          aria-label="Turn {node.title || 'untitled'} into a note"
          title="Turn into note"
          data-testid="to-note"
          onclick={() => session.run((tree, c) => turnInto(tree, c, id, 'note'))}
        >
          <KindIcon kind="note" class="size-[1rem]" />
        </button>
      {/if}
    {/if}

    <!-- A-1 and A-2, right of the title: what the row is for, after what it is. -->
    <TagChips tags={node.tags} />
    {#if inTimely}
      <!-- R-7. Only where there is a period to show: every other list's rows do
           not repeat, and a chip saying so on all of them would be noise. -->
      <RepeatChip {node} now={ctx.now} onedit={() => (repeatOpen = true)} />
    {/if}
    {#if inCalendar}
      <!-- W-5, W-7, W-8. Calendar rows only, for the reason the repeat chip is
           Timely's only. -->
      <CalendarChips {session} {node} now={ctx.now} onedit={() => (calendarOpen = true)} />
    {/if}
    <PriorityFlag {session} {id} priority={node.priority} />

    <RowMenu
      ctx={{
        ...ctx,
        editTags: () => (taggingOpen = true),
        editRepeat: () => (repeatOpen = true),
        editCalendar: () => (calendarOpen = true),
      }}
    />
  </div>

  <!-- Under the row rather than inside it: the row is what a drop is measured
       against — T-14 — and a row that grew when its tags opened would move the
       target out from under the pointer. -->
  {#if taggingOpen}
    <div class="pb-1" style="padding-left: {depth * 1.25 + 2.5}rem">
      <TagEditor {session} {id} autofocus onclose={() => (taggingOpen = false)} />
    </div>
  {/if}

  <!-- R-7, under the row for the same reason the tag editor is: a row that grew
       when its period opened would move the drop target out from under T-14's
       pointer. -->
  {#if repeatOpen}
    <div class="pb-1" style="padding-left: {depth * 1.25 + 2.5}rem">
      <RepeatEditor {session} {id} autofocus onclose={() => (repeatOpen = false)} />
    </div>
  {/if}

  {#if calendarOpen}
    <div class="pb-1" style="padding-left: {depth * 1.25 + 2.5}rem">
      <CalendarEditor {session} {id} now={ctx.now} autofocus onclose={() => (calendarOpen = false)} />
    </div>
  {/if}
{/if}
