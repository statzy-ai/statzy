SELECT channel, count(*) AS tickets,
  round(60 * median(first_response_minutes)) AS first_response,
  round(100.0 * count(*) FILTER (WHERE satisfaction >= 4) / nullif(count(satisfaction), 0), 1) AS satisfaction
FROM sample_support_desk_tickets
WHERE created_at::DATE BETWEEN {from:Date} AND {to:Date} AND (len({channels:Array(String)}) = 0 OR list_contains({channels:Array(String)}, channel))
GROUP BY channel
ORDER BY tickets DESC
