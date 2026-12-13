---
section: Security
upgrade: false
---
When an organization makes single sign-on required for a domain it did not require before, the members of that domain who signed in with a password are signed out at once (the admin who saved it stays signed in), instead of keeping their session until it ends. The PostgreSQL and MySQL clients check what a database's name resolves to each time they connect, so a name pointed at the machine's metadata service after the connection was saved leads nowhere (SECURITY.md says which connections still check only when saved and tested). The frame's allowed files are one list, shared by the server's browser and the page, so the two cannot drift apart.
