---
section: Security
upgrade: false
---
**Allowed networks** for an organization: an organization admin lists the addresses or ranges its people may sign in from (Security on the organization's page), such as an office's or a VPN's. From anywhere else they cannot sign in, sessions they have stop opening the organization's teams, and their personal tokens and connected apps are refused; each refusal is in the activity log. Installation admins are never held back, and a list that would leave out the admin saving it is refused. Behind a reverse proxy, set `TRUST_PROXY` so the address read is the visitor's.
