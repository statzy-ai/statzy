SELECT source,
  count(*) FILTER (WHERE created_on BETWEEN {from:Date} AND {to:Date}) AS created,
  coalesce(sum(amount) FILTER (WHERE stage = 'Won' AND closed_on BETWEEN {from:Date} AND {to:Date}), 0) AS won_revenue,
  round(100.0 * count(*) FILTER (WHERE stage = 'Won' AND closed_on BETWEEN {from:Date} AND {to:Date})
    / nullif(count(*) FILTER (WHERE stage IN ('Won', 'Lost') AND closed_on BETWEEN {from:Date} AND {to:Date}), 0), 1) AS win_rate
FROM sample_sales_pipeline_deals
WHERE (len({segments:Array(String)}) = 0 OR list_contains({segments:Array(String)}, segment))
GROUP BY source
ORDER BY won_revenue DESC
