SELECT segment, count(*) AS deals FROM sample_sales_pipeline_deals GROUP BY segment ORDER BY deals DESC
