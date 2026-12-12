SELECT channel, count(*) AS tickets FROM sample_support_desk_tickets GROUP BY channel ORDER BY tickets DESC
