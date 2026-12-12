SELECT stage, count(*) AS deals, sum(amount) AS amount
FROM sample_sales_pipeline_deals
WHERE stage NOT IN ('Won', 'Lost') AND (len({segments:Array(String)}) = 0 OR list_contains({segments:Array(String)}, segment))
GROUP BY stage
ORDER BY CASE stage WHEN 'Lead' THEN 1 WHEN 'Qualified' THEN 2 WHEN 'Proposal' THEN 3 ELSE 4 END
