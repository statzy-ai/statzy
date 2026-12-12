WITH created AS (
  SELECT created_at::DATE AS day, count(*) AS created
  FROM sample_support_desk_tickets
  WHERE created_at::DATE BETWEEN {from:Date} AND {to:Date} AND (len({channels:Array(String)}) = 0 OR list_contains({channels:Array(String)}, channel))
  GROUP BY 1
), solved AS (
  SELECT solved_at::DATE AS day, count(*) AS solved
  FROM sample_support_desk_tickets
  WHERE solved_at::DATE BETWEEN {from:Date} AND {to:Date} AND (len({channels:Array(String)}) = 0 OR list_contains({channels:Array(String)}, channel))
  GROUP BY 1
)
SELECT coalesce(c.day, s.day) AS day, coalesce(c.created, 0) AS created, coalesce(s.solved, 0) AS solved
FROM created c FULL JOIN solved s ON s.day = c.day
ORDER BY day
