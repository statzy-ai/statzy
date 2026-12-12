SELECT agent,
  count(*) FILTER (WHERE solved_at::DATE BETWEEN {from:Date} AND {to:Date}) AS solved,
  count(*) FILTER (WHERE solved_at::DATE BETWEEN {previous_from:Date} AND {previous_to:Date}) AS solved_prev,
  round(60 * median(first_response_minutes) FILTER (WHERE created_at::DATE BETWEEN {from:Date} AND {to:Date})) AS first_response,
  round(3600 * median(resolution_hours) FILTER (WHERE solved_at::DATE BETWEEN {from:Date} AND {to:Date})) AS resolution,
  round(100.0 * count(*) FILTER (WHERE solved_at::DATE BETWEEN {from:Date} AND {to:Date} AND satisfaction >= 4)
    / nullif(count(satisfaction) FILTER (WHERE solved_at::DATE BETWEEN {from:Date} AND {to:Date}), 0), 1) AS satisfaction,
  count(*) FILTER (WHERE solved_at::DATE BETWEEN {from:Date} AND {to:Date} AND reopened) AS reopened
FROM sample_support_desk_tickets
WHERE (len({channels:Array(String)}) = 0 OR list_contains({channels:Array(String)}, channel))
GROUP BY agent
ORDER BY solved DESC
