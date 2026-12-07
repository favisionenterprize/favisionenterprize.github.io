# ATM Desk

ATM Desk reconciles Excel workbooks entirely in the browser. Workbook contents are read on the user's device; this page does not send files or reconciliation rows to a backend.

## Run locally

Serve this directory over HTTP (ES modules and local workbook libraries are used by the page), then open `index.html`. The input ZIP should include the Customer Statement, Report 1, and OUT_ITEMS workbooks. Individual `.xlsx` files can also be selected together.

## Matching rules

- `OUT_ITEMS` gets a Request Id derived by removing only a leading `QCG` from `EXTERNAL_REF`.
- Report 1 rows with the same Request Id are grouped as one token.
- For `PAID`, Request Id and RRN are both match keys. A statement row matching both is counted once for that token.
- For `PENDING`, `EXPIRED`, `FAILED`, and `CANCELLED`, reversal indications are based on Request Id matches.
- Each source sheet receives row-level matching columns, and `Token Reconciliation` contains totals and a clear interpretation caveat.
- Report 1 column AE is filled only from a supplied `OUTSTANDING ITEMS SUMMARY` sheet/workbook with unambiguous Terminal Id and Account Number values. Missing or ambiguous mappings remain blank and are labelled.

These are reconciliation indicators, not proof of settlement. The ATM account statement/ledger must also be checked before concluding that the ATM account received a credit or a customer received a reversal.

## Tests

```powershell
npm test
npm audit --omit=dev
```

The browser bundles in `vendor/` are local copies of the pinned ExcelJS and JSZip packages in `package.json`; no CDN is required.
