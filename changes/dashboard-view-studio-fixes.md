---
section: Fixes
upgrade: false
---
- Live data that fails to read is tried again, waiting twice as long each time (up to five minutes), instead of stopping until the page is reloaded; once it reads, it goes back to its pace.
- A click in the page that changes a filter clears the filters that follow it, as changing it in the bar does (the app's dashboard and shared links).
- A detail list asked for with a value too long to send (over 4,000 characters) says so and reads nothing, instead of reading the rows of a value cut at 500 characters.
- The seconds spent waiting for data show beside the status but are no longer read out every second by screen readers.
- An image of the page asked for while the page is still loading ends within its time too, and one pending when the page is drawn anew ends at once: the download button no longer stays busy.
- A block added from the library: the library says it is loading, or why the team's datasets could not be read, instead of "no datasets"; it stays open with the reason when the block is refused, and closes once it is added; a name with repeated spaces is picked once added; a click that starts in it and ends outside no longer closes it.
- A sankey added from the library takes text columns for its stages, and a heat map a text column for its rows.
- Escape in a field of the side panel no longer closes it and loses the settings typed there.
- The versions list forgets an earlier read that failed once it reads again.
- The look panel shows no accent as chosen until the team's design systems are known; component settings that failed to load are asked for again, without the old failure, when the studio opens again.
- An element of the page without its number is no longer taken for the first one in the block settings and in "How to read it".
