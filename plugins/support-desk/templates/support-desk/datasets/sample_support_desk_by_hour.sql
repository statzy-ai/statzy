SELECT dayname(created_at) AS weekday, hour(created_at) AS hour, count(*) AS tickets
FROM sample_support_desk_tickets
WHERE created_at::DATE BETWEEN {from:Date} AND {to:Date} AND (len({channels:Array(String)}) = 0 OR list_contains({channels:Array(String)}, channel))
GROUP BY isodow(created_at), dayname(created_at), hour(created_at)
ORDER BY isodow(created_at), hour
