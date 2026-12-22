-- More to try. Run bookshop.sql first, so the tables exist.

-- Books that sold above average
WITH totals AS (
  SELECT book_id, sum(copies) AS copies
  FROM sales
  GROUP BY book_id
)
SELECT books.title, totals.copies
FROM totals
JOIN books ON books.id = totals.book_id
WHERE totals.copies > (SELECT avg(copies) FROM totals)
ORDER BY totals.copies DESC;

-- A running total, sale by sale
SELECT
  sold_on,
  copies,
  sum(copies) OVER (ORDER BY sold_on) AS total_so_far
FROM sales
ORDER BY sold_on;
