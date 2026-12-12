SELECT coalesce(lost_reason, 'Not given') AS reason, count(*) AS deals, sum(amount) AS amount
FROM sample_sales_pipeline_deals
WHERE stage = 'Lost' AND closed_on BETWEEN {from:Date} AND {to:Date} AND (len({segments:Array(String)}) = 0 OR list_contains({segments:Array(String)}, segment))
GROUP BY 1
ORDER BY deals DESC
