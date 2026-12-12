---
name: pipeline-metrics
description: How a B2B sales pipeline is measured (revenue won, win rate, deal size, sales cycle, open pipeline, coverage) and the traps in each figure. Read it before building or explaining a dashboard of deals.
---

# Measuring a sales pipeline

Deals (opportunities) move through stages, from a first contact to won or lost. Each has an owner, a source, an amount and the dates it was created and closed.

## What closed

- **Revenue won**: the amount of deals won whose *close date* is in the period. Not the creation date: a deal created in March and won in June is June's revenue.
- **Deals won** and **deals lost**: counted the same way, by close date.
- **Win rate**: deals won divided by deals *closed* (won plus lost) in the period. Never divide by all deals created, nor include open deals: they have not been decided. Say whether it is counted in deals or in amount; the two differ when large deals are won less often.
- **Average deal**: revenue won divided by deals won. A few large deals move it a lot: show the median too when sizes vary widely.
- **Sales cycle (days to win)**: days from created to closed, over deals won in the period.

## What is still open

- **Open pipeline**: the amount of every deal not won or lost *now*. It is a snapshot: the period filter does not apply to it.
- **By stage**, in the order of the stages, never sorted by amount: a pipeline reads from the first stage to the last.
- **Weighted pipeline**: each open deal's amount times the probability of its stage. Only use it when the data has those probabilities; do not invent them.
- **Coverage**: open pipeline divided by what is left of the target for the period. Around 3× is a common rule; say it is a rule of thumb.
- **Stale deals**: open deals with no change, or past their expected close date, for a long time. They inflate the pipeline.

## Comparisons and breakdowns

- Compare revenue won, deals won, win rate, average deal and cycle with the period before of the same length. A shorter cycle is good (down); a larger average deal is good (up).
- Change in a rate (win rate) is in percentage points, not percent.
- By owner: revenue won with the period before, deals won, win rate, open pipeline and cycle. Owners with few closed deals have win rates that move a lot: show the counts beside the rate.
- By source: deals created, revenue won and win rate. Sources differ in both volume and quality; one with many deals and a low win rate costs the team time.
- Lost reasons: count of deals lost by reason. "No decision" is often the largest, and is a pipeline problem rather than a competitor.
