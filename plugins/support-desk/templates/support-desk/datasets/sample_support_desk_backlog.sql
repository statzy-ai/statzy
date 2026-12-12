SELECT priority, count(*) AS open
FROM sample_support_desk_tickets
WHERE status <> 'Solved' AND (len({channels:Array(String)}) = 0 OR list_contains({channels:Array(String)}, channel))
GROUP BY priority
ORDER BY CASE priority WHEN 'Urgent' THEN 1 WHEN 'High' THEN 2 WHEN 'Normal' THEN 3 ELSE 4 END
