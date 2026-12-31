# Large directories in the Cockpit

This page measures the Workbench in a browser with 2, 25, 100 and 250 banks ([#371](https://github.com/mhnuk2007/finsim/issues/371)). For the server see [payment load](payment-load.md).

## Find a bank

With more than ten banks the Workbench has a search field above the graph. It matches IDs and names and says how many banks match. Enter, or a click on a listed match, moves the graph to the bank and the focus to its box. The next Tab stop is the TIMEOUT button of that bank. All banks stay in the page with their text and tab order, so the browser's own search and screen readers still find them.

## Reproduce

From `web/`, with dependencies and Playwright's Chromium installed:

```bash
npm run build
node scripts/measure-directory.mjs                              # 2, 25, 100 and 250 banks, 5 repetitions
node scripts/measure-directory.mjs --banks 250 --repeat 9       # one size
node scripts/measure-directory.mjs --dist /path/to/other/dist   # another build
```

The script serves the build, answers the Live API itself and prints medians. The window is 1440 × 940 with reduced motion. Each repetition uses a new page.

- `ms` runs from the start of a step to the second frame after it. For a key and a move of a pan it is the mean of a series.
- `longTaskMs` adds up the tasks above 50 ms that the browser reports.
- `commits` are React's commits, and `bankRenders` the bank boxes that React rendered, both read through the hook of the React developer tools.
- `heapMiB` is the used heap after a garbage collection, and `heapAfterMiB` the same after ten more rounds of an edit, a search and a fault change.

## Results

Both builds ran one after the other for each size on a shared Linux x86-64 host (AMD EPYC 9655P, 11 virtual processors, Chromium 156). Other work ran on it, so compare the two builds, not these times with another machine. Each cell is before → after. All steps are in the [CSV](large-directories-baseline.csv).

Milliseconds, median of five:

| Banks | Loading | One key in the form | Choose a bank | Add a fault | One move of a pan |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 2 | 556 → 256 | 17 → 8 | 54 → 35 | 82 → 71 | — |
| 25 | 710 → 429 | 24 → 12 | 50 → 47 | 134 → 118 | 25 → 22 |
| 100 | 784 → 714 | 38 → 17 | 80 → 49 | 168 → 166 | 36 → 35 |
| 250 | 1,027 → 982 | 96 → 16 | 100 → 48 | 334 → 217 | 45 → 45 |

Bank boxes rendered:

| Banks | Loading | One key in the form | Add a fault |
| ---: | ---: | ---: | ---: |
| 2 | 8 → 2 | 2 → 0 | 6 → 1 |
| 25 | 100 → 25 | 25 → 0 | 52 → 1 |
| 100 | 400 → 100 | 100 → 0 | 202 → 1 |
| 250 | 1,000 → 250 | 250 → 0 | 502 → 1 |

With 250 banks the long tasks add up to 771 → 593 ms while loading, 80 → 0 ms for a key and 149 → 0 ms for a fault change. A key in the search takes 22 ms and showing the match 69 ms, without a long task. The heap is 17.5 → 15.9 MiB, and 18.3 → 16.9 MiB after the ten rounds. A pan costs the same as before: the browser moves the same boxes. Loading gains least with many banks, since each box still has to be rendered once and measured.

## Budgets

The counts do not depend on the machine, so `web/src/features/workbench/largeDirectory.test.tsx` holds them in CI:

- An edit of the form, a search, or a directory that is read again without a change renders no bank box.
- A fault change renders the box of its bank only.

Times are for comparison and no gate. With 250 banks on a host like this one, a key in the form or the search should cause no long task. Measure both builds again before a change to the graph or the form is called faster or slower.
