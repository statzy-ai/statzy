---
section: Fixes
upgrade: false
---
`/metrics` answers 401 to any wrong token; one with characters outside ASCII could get a 500.
