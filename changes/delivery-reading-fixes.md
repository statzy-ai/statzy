---
section: Fixes
upgrade: false
---
- A delivery whose data format's plugin was removed, or whose channels were turned off, can be saved again: the form says the data goes as CSV and which channels it takes off. A delivery's row lists the channels it is posted to.
- A threshold on a share (a ratio) reads as one, 5%, before its first check, not 0.05.
- The deliveries and access panels are read again when the dashboard is published for other people.
- A delivery a person sent themselves that the platform paused says why, in **Send it to me** and on the security page, and is resumed there.
- An alert's columns can be typed when the check that reads them fails, instead of waiting on "Loading…".
- The buttons of each row (deliveries, links, team shares, invitations, areas, people, admin password links) name the row, for a list read aloud.
- A downloaded image or PDF is named with the dashboard's name with its accents folded and the person's own day.
- Saving who has access from a list that someone else changed meanwhile is refused, and shows what they set, instead of overwriting it.
- An action on a comment thread that failed no longer leaves its reason after it goes through.
- A dashboard another team shared asks for no password when the person's session ends; it says why its data is not read.
- A dashboard opens in the person's default view with its data read once, for drafts too; a view saved on the first tab opens the first tab.
- Saving a view under the name of one of the person's views asks before replacing it; views that could not be read say why instead of "no views"; a favourite the server refused says why.
- A detail list keeps the columns of its first page on every page.
- A page made outside the platform is no longer loaded again, losing what the person chose in it, each time the dashboard is read again.
- A menu stays open while a question it asked (replace this view?) is answered.
