---
description: How to read expenses.csv carefully before totalling or converting anything.
---
When you work with expenses.csv:

1. Read the whole file with read_file before you calculate. Never total from a partial view.
2. The first row is the header (date, item, amount, currency). Do not count it as an expense.
3. Amounts are in the row's own currency. Never add amounts in different currencies without converting each one.
4. Dates are ISO (YYYY-MM-DD). Use the row's date for any rate or weather lookup.
5. Skip blank lines, and tell the user about any row you could not read instead of silently dropping it.
