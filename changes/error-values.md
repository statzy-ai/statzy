---
section: Fixes
upgrade: false
---
Two messages showed a bare {p1} in Spanish, Portuguese and French. One was asking for a page that is drawn with blocks. The other was turning on two-factor sign-in for an account deleted meanwhile, which had also been told as "nobody has the email". Every server error now names its values p1, p2…; a test fails when a translation uses a value the server does not send, or translates a code the server no longer throws.
