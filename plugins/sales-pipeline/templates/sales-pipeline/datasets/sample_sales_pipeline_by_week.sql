SELECT date_trunc('week', closed_on) AS week,
  coalesce(sum(amount) FILTER (WHERE stage = 'Won'), 0) AS won_revenue,
  count(*) FILTER (WHERE stage = 'Won') AS won_deals,
  count(*) FILTER (WHERE stage = 'Lost') AS lost_deals
FROM sample_sales_pipeline_deals
WHERE closed_on BETWEEN {from:Date} AND {to:Date} AND (len({segments:Array(String)}) = 0 OR list_contains({segments:Array(String)}, segment))
GROUP BY 1
ORDER BY 1
