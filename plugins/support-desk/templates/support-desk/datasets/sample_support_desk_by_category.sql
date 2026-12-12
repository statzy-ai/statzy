SELECT category, count(*) AS tickets, round(3600 * median(resolution_hours)) AS resolution
FROM sample_support_desk_tickets
WHERE created_at::DATE BETWEEN {from:Date} AND {to:Date} AND (len({channels:Array(String)}) = 0 OR list_contains({channels:Array(String)}, channel))
GROUP BY category
ORDER BY tickets DESC
