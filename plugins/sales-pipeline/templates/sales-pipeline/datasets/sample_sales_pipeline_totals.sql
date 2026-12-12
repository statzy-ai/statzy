SELECT
  coalesce(sum(amount) FILTER (WHERE stage = 'Won' AND closed_on BETWEEN {from:Date} AND {to:Date}), 0) AS won_revenue,
  count(*) FILTER (WHERE stage = 'Won' AND closed_on BETWEEN {from:Date} AND {to:Date}) AS won_deals,
  round(100.0 * count(*) FILTER (WHERE stage = 'Won' AND closed_on BETWEEN {from:Date} AND {to:Date})
    / nullif(count(*) FILTER (WHERE stage IN ('Won', 'Lost') AND closed_on BETWEEN {from:Date} AND {to:Date}), 0), 1) AS win_rate,
  round(avg(amount) FILTER (WHERE stage = 'Won' AND closed_on BETWEEN {from:Date} AND {to:Date})) AS avg_deal,
  round(avg(closed_on - created_on) FILTER (WHERE stage = 'Won' AND closed_on BETWEEN {from:Date} AND {to:Date}), 1) AS cycle_days,
  coalesce(sum(amount) FILTER (WHERE stage = 'Won' AND closed_on BETWEEN {previous_from:Date} AND {previous_to:Date}), 0) AS won_revenue_prev,
  count(*) FILTER (WHERE stage = 'Won' AND closed_on BETWEEN {previous_from:Date} AND {previous_to:Date}) AS won_deals_prev,
  round(100.0 * count(*) FILTER (WHERE stage = 'Won' AND closed_on BETWEEN {previous_from:Date} AND {previous_to:Date})
    / nullif(count(*) FILTER (WHERE stage IN ('Won', 'Lost') AND closed_on BETWEEN {previous_from:Date} AND {previous_to:Date}), 0), 1) AS win_rate_prev,
  round(avg(amount) FILTER (WHERE stage = 'Won' AND closed_on BETWEEN {previous_from:Date} AND {previous_to:Date})) AS avg_deal_prev,
  round(avg(closed_on - created_on) FILTER (WHERE stage = 'Won' AND closed_on BETWEEN {previous_from:Date} AND {previous_to:Date}), 1) AS cycle_days_prev,
  coalesce(sum(amount) FILTER (WHERE stage NOT IN ('Won', 'Lost')), 0) AS open_pipeline,
  count(*) FILTER (WHERE stage NOT IN ('Won', 'Lost')) AS open_deals
FROM sample_sales_pipeline_deals
WHERE (len({segments:Array(String)}) = 0 OR list_contains({segments:Array(String)}, segment))
