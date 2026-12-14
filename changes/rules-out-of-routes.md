---
section: Fixes
upgrade: false
---
The command line's `connection create`, `connection databases` and `connection test` apply the same checks as the administration: the address must be one a database may have before anything is sent to it, and the databases chosen must be reachable before the connection is saved or changed. At the console, a failure still shows the driver's own words. A signed view no longer reads its dashboard twice for each request, and the sources that list the choices of a filter its token fixes are no longer queried at all (they were queried and then emptied). Making two-step sign-in required, and the sessions it ends, now happen in one step, so two admins changing it at once cannot leave it half done.
