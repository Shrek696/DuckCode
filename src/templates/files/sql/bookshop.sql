-- A small bookshop. Run this file to create the tables and see the results.

DROP TABLE IF EXISTS sales;
DROP TABLE IF EXISTS books;
DROP TABLE IF EXISTS authors;

CREATE TABLE authors (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  country TEXT NOT NULL
);

CREATE TABLE books (
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  author_id INTEGER NOT NULL REFERENCES authors (id),
  year INTEGER NOT NULL,
  price REAL NOT NULL
);

CREATE TABLE sales (
  id INTEGER PRIMARY KEY,
  book_id INTEGER NOT NULL REFERENCES books (id),
  sold_on DATE NOT NULL,
  copies INTEGER NOT NULL
);

INSERT INTO authors (id, name, country) VALUES
  (1, 'Astrid Lindgren', 'Sweden'),
  (2, 'Ursula K. Le Guin', 'United States'),
  (3, 'Naguib Mahfouz', 'Egypt'),
  (4, 'Haruki Murakami', 'Japan');

INSERT INTO books (id, title, author_id, year, price) VALUES
  (1, 'Pippi Longstocking', 1, 1945, 11.90),
  (2, 'The Brothers Lionheart', 1, 1973, 13.50),
  (3, 'A Wizard of Earthsea', 2, 1968, 12.00),
  (4, 'The Dispossessed', 2, 1974, 14.25),
  (5, 'Palace Walk', 3, 1956, 16.80),
  (6, 'Kafka on the Shore', 4, 2002, 15.40);

INSERT INTO sales (book_id, sold_on, copies) VALUES
  (1, '2026-01-14', 24), (3, '2026-01-20', 9), (6, '2026-02-02', 17),
  (2, '2026-02-11', 6), (1, '2026-03-05', 31), (4, '2026-03-18', 12),
  (5, '2026-04-09', 8), (6, '2026-04-22', 21), (3, '2026-05-13', 15);

-- Which books earn the most?
SELECT
  books.title,
  authors.name AS author,
  sum(sales.copies) AS copies,
  round(sum(sales.copies * books.price), 2) AS revenue
FROM sales
JOIN books ON books.id = sales.book_id
JOIN authors ON authors.id = books.author_id
GROUP BY books.id
ORDER BY revenue DESC;

-- How did each month go?
SELECT
  strftime('%Y-%m', sold_on) AS month,
  sum(copies) AS copies,
  round(sum(copies * price), 2) AS revenue
FROM sales
JOIN books ON books.id = sales.book_id
GROUP BY month
ORDER BY month;
