---
name: support-metrics
description: How a support desk is measured (tickets, first response, resolution, satisfaction, backlog) and the traps in each figure. Read it before building or explaining a dashboard of tickets.
---

# Measuring a support desk

A support desk receives tickets (by email, chat, phone or a web form), answers them, and solves them. Each figure below says what it counts, which date it uses, and what usually goes wrong.

## Volume

- **Tickets created**: tickets whose creation date is in the period. Use the creation date, never the date they were solved.
- **Tickets solved**: tickets whose *solved* date is in the period, whenever they were created. Created and solved in the same period are two different sets of tickets: do not divide one by the other and call it a "solve rate".
- Merged, spam and duplicate tickets: leave them out of both when the data marks them.

## Speed

- **First response time**: from creation to the first answer a person (not an automatic reply) sent. Report the **median**, not the average: a few tickets answered days later make the average useless. Count it over tickets *created* in the period, and leave out tickets still without an answer (say how many there are).
- **Resolution time**: from creation to solved, over tickets *solved* in the period. A ticket solved, reopened and solved again: use the last solve.
- Business hours: when the team works office hours, times measured in calendar hours look worse on Mondays and after holidays. Say which one the data uses.
- Show times as hours and minutes (the hms format, from seconds), not as decimal hours.

## Quality

- **Satisfaction (CSAT)**: the share of ratings that are good (4 or 5 of 5, or "good" of good/bad), over the ratings given to tickets solved in the period. Tickets without a rating are not counted, and the share rated is worth showing beside it: a CSAT on 5 % of tickets says little.
- **Reopened**: tickets solved in the period that were opened again. A high rate means tickets are closed too early.

## Backlog

- **Open tickets**: not solved *now*, whatever the period: it is a snapshot, not a sum over days. Split it by priority, most urgent first, and by age (opened more than 1, 3 or 7 days ago).
- Pending tickets (waiting for the customer) are usually shown apart from open ones (waiting for the team).

## Comparisons and breakdowns

- Compare each figure with the period before of the same length, and colour the change by what is good: more tickets solved is up, a longer first response is down, more tickets created is neither.
- By agent: tickets solved, median first response and resolution, CSAT and reopened. Do not rank agents by tickets solved alone: one who takes the hard tickets solves fewer.
- By channel: chat and phone are answered in minutes, email in hours; a desk-wide median mixes them. Show the first response per channel.
- When tickets arrive (weekday × hour) shows where the team needs people.
