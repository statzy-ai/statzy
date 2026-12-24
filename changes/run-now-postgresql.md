---
section: Fixes
upgrade: false
---
On a PostgreSQL server, **Run now** on a scheduled question never ran it and left it stopped, without its later runs either: it runs within a minute, and one left that way runs once after the upgrade. A delivery, extract, investigation or refresh whose process stopped at the very moment it came due is no longer skipped until its next time, and a comment email waiting to be sent again is no longer given up when a server process stops.
