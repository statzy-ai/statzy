---
section: Fixes
upgrade: false
---
- With `LOCALE` unset, the web app speaks each browser's language to people who have not chosen one (it said English); `/api/auth/options` gives `language`, null then. Numbers, dates and emails still default to `en-US`.
- A language that cannot be loaded, or a pick that cannot be kept with the account, says so; the pick stays in that browser and is kept with the account the next time the app opens, instead of going back silently.
- A page embedded in another site keeps the language it was asked for (`?lang=`) for a signed-in viewer too.
- The app shows its mark at once while it starts, and waits at most 5 seconds for the installation's options.
- Signing out forgets the person's tabs and recent dashboards in that browser.
- A window that follows a team change made in another window opens that team's home page instead of keeping the other team's address.
- A dataset's tab is named before its page loads; a tab that cannot be opened or pinned is said in the app's note; a tab keeps its unsaved changes while any form of the page has some.
- Menus and small panels have accessible names, and the theme and language choices in the person menu are named groups.
- A question asked while a dialog is open shows above the dialog; a dashboard on a wall screen hides its status strip.
- French and Portuguese write the count in singular texts, which they also use for 0.
- Selects are measured again only when a change touches one.
