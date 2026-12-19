# Plan: Calendar, a fourth list under Timely

The plan for M12. It is not one of the source-of-truth docs: step 1 of
[§4 Implementation order](#4-implementation-order) moves every decision below into them, and from then on they win.

## 1. The feature

A checklist divided by weekday. Activities have a duration and no start time, and a day is a stack of them. Clicking the
nav entry shows today; one control widens it to seven days, today first and the day six days on last. A ticked activity
fades and stays where it is. An activity either repeats every week on its weekday or happens once.

Today is 2026-12-19, a Saturday, so the week view runs Saturday to Friday — the example in the request.

The name is **Calendar** (the request spells it "calender").

## 2. Documents to update

All in the first commit, before any code — CLAUDE.md: "Document must always precede any permanent development".

| Document | What changes |
| --- | --- |
| `docs/requirements.md` | A new `§4.7 Calendar`, W-1 to W-10 as ✗ **Proposed**, each naming the file that will implement it. [§2.1 The node](../requirements.md#21-the-node) gains `minutes` and `ticked`; the `parent` row gains `calendar`. [§2.2 The op](../requirements.md#22-the-op)'s `set` row gains both fields. [§5 Navigation and routing](../requirements.md#5-navigation-and-routing) gains `#/calendar` and `#/calendar/week`. [§17 Milestones](../requirements.md#17-milestones) gains M12. [§16 Explicitly out of scope](../requirements.md#16-explicitly-out-of-scope) keeps "Google Calendar sync" out of scope and says why this is not it |
| `docs/past_decision.md` | A new `§24 Calendar` holding the decision records of [§3 Decision records](#3-decision-records), with a "What reopens it" section; four rows in [§1 Decision log](../past_decision.md#1-decision-log) |
| `docs/glossary.md` | Root: four roots, not three. New term: Occurrence |
| `docs/test.md` | [§3.5 UI](../test.md#35-ui): the smoke checks W-2, W-3, W-6 and W-8 owe |
| `CLAUDE.md` | Status line names M12; a `### Calendar` section after `### Timely` |
| `docs/sync-flow.md` | Nothing: two last-writer-wins fields change no merge rule |
| `docs/architecture.md` | Nothing: no layer, adapter or shell changes |

Each W row flips to ✅ in the commit that builds it, so `requirements.md` is never ahead of or behind the code.

### 2.1 The requirements

| ID | Requirement |
| --- | --- |
| W-1 | `Calendar` holds activities and nothing else: every row is a task, one level deep, and nothing moves in or out of it |
| W-2 | The nav entry sits under Timely, above the rule. `#/calendar` shows today only; `#/calendar/week` shows seven days |
| W-3 | The week starts at today and runs six days on — today first, as the left column at `lg` and the top row below it |
| W-4 | A day is its activities stacked in sibling order. Nothing carries a start time |
| W-5 | An activity carries a duration in minutes, shown on its row; a day's header shows the total of its unticked ones |
| W-6 | Ticking an activity fades it and leaves it in place. It is never `done` and never in the Done view |
| W-7 | An activity repeats weekly on its weekday or happens once, and the row toggles between the two |
| W-8 | A one-time activity left unticked after its day appears in today; a ticked one in the past leaves the view. Neither writes anything at midnight |
| W-9 | A repeating activity ticked this week is unticked next week, with no write |
| W-10 | The row changes which day of the week an activity is on |

## 3. Decision records

Every point has options; the chosen one is marked. They become past_decision.md's `§24` nearly verbatim.

### 3.1 Where activities live

| # | Option | What it costs |
| --- | --- | --- |
| A | **A fourth root, `calendar`, beside `root`, `agenda` and `timely`** — chosen | One constant, one more case in `isRoot`, `ROOTS`, `rootOf`'s word in `paths.ts`, and R-1's `canMoveTo` rule widened from `TIMELY` to `TIMELY or CALENDAR` |
| B | Agenda items with a weekday | Today and Tomorrow would start showing activities, and a repeating activity has no single `day` for G-3 to compare |
| C | A folder named Calendar in the tree | It is in `All`, can be deleted, and two devices make two of it — [past_decision.md §18.1 What the two lists are](../past_decision.md#181-what-the-two-lists-are) B again |
| D | A file of its own | A second format and a second merge for rows the op log already carries — [past_decision.md §18.1 What the two lists are](../past_decision.md#181-what-the-two-lists-are) D again |

M9 and M10 took A and it cost little both times. Builds predating M12 are out of scope: no compatibility with them is
designed or checked.

### 3.2 Repeating or one-time

| # | Option | What it costs |
| --- | --- | --- |
| A | **`every: '7d'` for repeating, `every: null` for one-time; the weekday is `day`'s** — chosen | No new field: `every` already decodes, merges, compacts and raises conflict rows, and `7d` already passes `isPeriod`. `day` is the date for a one-time activity and the anchor for a repeating one |
| B | A new `repeat` boolean | A third new field for what `every` already says |
| C | A `weekday` field 0–6 | A second field that can disagree with `day`, and a one-time activity still needs `day` |
| D | Two kinds | Kind drives rendering, never behaviour over time — K-1. A kind change would also reset nothing it should |

`src/core/calendar.ts` reads `every !== null` as weekly and ignores the count, so a hand-written `14d` reads as weekly
rather than broken. Fortnightly is the reopen condition, and it is then a one-line change to the occurrence rule.

### 3.3 What a tick writes

| # | Option | What it costs |
| --- | --- | --- |
| A | **A new field `ticked`: the date of the occurrence ticked, `YYYY-MM-DD` or null** — chosen | One field for both types. An activity is ticked on date D when `ticked === D`, so last week's tick of a repeating activity simply stops matching — W-9 with no write. Unticking writes null |
| B | `done` | T-11 drops it from `children` and T-12 archives it. Timely refused this for the same reason — [past_decision.md §19.1 What a tick writes](../past_decision.md#191-what-a-tick-writes) C. It also cannot say *which* week was done |
| C | Reuse `day` for the tick | Then the weekday needs a field of its own — [§3.2 Repeating or one-time](#32-repeating-or-one-time) C |
| D | A list of ticked dates | A growing set merged whole, for a view that only ever asks about one date per activity |

### 3.4 Duration

| # | Option | What it costs |
| --- | --- | --- |
| A | **`minutes`, an integer 1–1440 or null** — chosen | One last-writer-wins field. The row prints `45m` or `1h 30m`; the totals are a sum |
| B | An ISO 8601 duration, `PT1H30M` | A parser, for a number |
| C | A ladder of presets cycled by one chip | Cannot say 40 minutes — [past_decision.md §19.2 Where the period lives](../past_decision.md#192-where-the-period-lives) D's argument |
| D | Parsed from the title, `Run 30m` | A title that changes meaning when edited, and a total that depends on a regex |

The editor is a chip opening a `<input type="number">` in minutes, step 5 — the shape `RepeatChip` and `RepeatEditor`
already have.

### 3.5 A one-time activity left unticked

| # | Option | What it costs |
| --- | --- | --- |
| A | **It moves into today, as a read: its occurrence is `max(day, today)`** — chosen | G-3's cut, asked once more. Nothing is written, so nothing races at midnight. The row says `from Tue` so a carried activity is told apart |
| B | It stays in the past | The view starts at today, so the activity would vanish from every page while still undone |
| C | A per-activity choice | A third field and a setting nobody asked to set, for the case B loses anyway |
| D | A `set day` written at midnight | A write nobody made — [requirements.md §7.3 Fixed constraints](../requirements.md#73-fixed-constraints) refuses it, and [past_decision.md §18.2 What makes the day turn](../past_decision.md#182-what-makes-the-day-turn) B already did |

A ticked one-time activity's occurrence is its `ticked` date, so it fades on the day it was done and leaves the view the
day after. Search still finds it; an archive for them is a reopen condition, not M12.

### 3.6 Which week the view shows

| # | Option | What it costs |
| --- | --- | --- |
| A | **Seven days starting today** — chosen | What the request describes. Every repeating activity occurs exactly once in the window, which is what lets `ticked` be one date |
| B | Monday to Sunday | Half the view is in the past by Thursday |
| C | Saturday to Friday, fixed | Matches the example only on Saturdays |

### 3.7 Today view and week view

| # | Option | What it costs |
| --- | --- | --- |
| A | **Two routes, `#/calendar` and `#/calendar/week`** — chosen | Linkable, survives a reload, Back works, nothing stored — A-5's argument and G-7's two routes |
| B | One route and a `localStorage` toggle | A device-local setting for what is a place |
| C | Always the week | The request makes today the default |

### 3.8 Layout of seven days

| # | Option | What it costs |
| --- | --- | --- |
| A | **Seven columns at `lg`, seven stacked rows below** — chosen | `grid-cols-1 lg:grid-cols-7`, one class string. Today is the left column and the top row, so the request's "row" and "right most" are both true |
| B | Seven columns always, scrolled sideways on a phone | A scroll inside a scroll, and the smoke run's `scrollWidth` check has to learn an exception |
| C | Seven columns always, squeezed | A title gets four characters on a phone |

### 3.9 Drawing a day

| # | Option | What it costs |
| --- | --- | --- |
| A | **One `CalendarDay.svelte` per date: a header, K-8's line filing for that date, and `TreeView` over `CALENDAR` with an `only` set** — chosen | The `only` mechanism is A-4's and G-1's, so the keyboard, the menu, the drag within a day and the caret come free. The today view is one of them, the week view seven |
| B | A list component of its own | A second row renderer, and every keyboard rule re-learned |

`Row.svelte` already asks `rootOf` whether it is in Timely; it asks the same about Calendar to choose `tickCalendar`, to
fade, and to draw the duration and repeat chips. The occurrence date is computed from `now` in `calendar.ts`, so no prop
carries it.

### 3.10 Changing the day

| # | Option | What it costs |
| --- | --- | --- |
| A | **A native `<select>` of the seven days on the row's menu editor, writing `set day`** — chosen | Platform control, reaches a phone and a screen reader, one op |
| B | Drag between columns | T-14 hit-tests one tree; across seven it has to learn that a drop target is a date. Worth it later, not first |
| C | Seven menu items | Seven entries in a menu opened ten times a day — X-33's complaint |

A drag inside one day reorders, because all activities share one parent. B is the reopen condition: the select used more
than the add line.

### 3.11 Linking to a tree task or a Timely item

| # | Option | What it costs |
| --- | --- | --- |
| A | **Not built; the activity is its own row under its own root** — chosen | Nothing now, and the request leaves it open |
| B | A `ref` field naming another row | A link that dangles when the other row is deleted, and a tick that must decide whose box it is |
| C | Moving the row into Calendar | [§3.1 Where activities live](#31-where-activities-live) A forbids crossing roots, for the reason R-1 does |

A is what keeps B open: nothing about `minutes`, `ticked` or the root presumes there is no link. The reopen condition is
the same task typed into two lists more than once a week.

## 4. Implementation order

One commit per feature, each with its tests, `npm run check`, `npm test` and, where a page changed, `make ui-smoke`.
Each commit flips its W rows to ✅ and names them in the subject, as the history does — `… — W-5`.

| # | Commit | Files | W |
| --- | --- | --- | --- |
| 1 | Docs: [§2 Documents to update](#2-documents-to-update), every W row ✗ **Proposed** | `docs/*.md`, `CLAUDE.md` | — |
| 2 | The fourth root and its two fields | `core/types.ts` (`CALENDAR`, `minutes`, `ticked`), `core/op-log.ts`, `core/compact.ts`, `core/conflicts.ts`, `core/edit.ts` (`canMoveTo`, `setMinutes`, `tickCalendar`, the C-1 restore cases), `ui/paths.ts`; tests beside each | W-1 |
| 3 | `core/calendar.ts`: `weekDays(now)`, `occurrenceOf(node, now)`, `calendarIds(tree, date, now)`, `isTickedOn`, `formatMinutes`, `dayTotal` | `core/calendar.ts`, `calendar.test.ts` — the logic of W-3, W-6, W-8, W-9 as pure functions over `now` | W-8, W-9 |
| 4 | Today view and nav entry | `app/router.svelte.ts`, `ui/Shell.svelte`, `ui/App.svelte`, `ui/CalendarPage.svelte`, `ui/CalendarDay.svelte`, `ui/Row.svelte` (tick and fade); smoke | W-2, W-4, W-6 |
| 5 | Week view | `CalendarPage.svelte` (the toggle, the grid); smoke at two widths | W-3 |
| 6 | Duration | `ui/DurationChip.svelte`, `ui/DurationEditor.svelte`, `Row.svelte`, the day total in `CalendarDay.svelte`, an action in `actions.ts` | W-5 |
| 7 | Repeat toggle | a chip on the row writing `every` `7d` or null, an action in `actions.ts` | W-7 |
| 8 | Changing the day | the `<select>` editor, an action in `actions.ts` | W-10 |
| 9 | Close M12 | [§17 Milestones](../requirements.md#17-milestones)' row **Closed**, CLAUDE.md status line | — |

A keyboard binding added on the way goes into `KEY_BOUND_ACTIONS` and `KEY_HELP`, or `keyboard.test.ts` fails.

## 5. To verify while building

- Whether Enter on an agenda row gives the new sibling the row's `day`. A calendar row needs the same, or Enter files an
  activity on no day — which `occurrenceOf` reads as today, forgivingly, but on the wrong column.
- That `TreeView`'s `only` set keeps the keyboard's up and down inside one column rather than walking into the next day.
- That M11 has no row in [requirements.md §17 Milestones](../requirements.md#17-milestones) although A-4 and X-33 cite
  it. This plan takes M12 to avoid the collision; step 1 either adds M11's row or renames.
