import {
  containsExactIdentifier,
  normalizeRequestId,
  normalizeRrn,
  orderMatchKeys,
  reconcileTokens,
  stripQcgPrefix,
  summarizeReconciliation,
} from './reconcile.js';

const REPORT_HEADERS = ['requestid', 'status', 'terminalid', 'rrn', 'amount'];
const STATEMENT_HEADERS = ['description', 'debit', 'credit'];
const OUT_ITEMS_HEADERS = ['externalref', 'narration'];
const ACCOUNT_SHEET = 'outstandingitemssummary';

function cellText(cell) {
  if (!cell) return '';
  if (cell.isMerged && cell.master && cell.master !== cell) {
    return cellText(cell.master);
  }
  const value = cell.value;
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') {
    if ('result' in value) return String(value.result ?? '').trim();
    if (Array.isArray(value.richText)) return value.richText.map(part => part.text ?? '').join('').trim();
    if ('text' in value) return String(value.text ?? '').trim();
  }
  return String(value).trim();
}

function cellValue(cell) {
  if (!cell) return null;
  const value = cell.value;
  if (value && typeof value === 'object' && 'result' in value) return value.result ?? null;
  return value ?? null;
}

function numberValue(cell) {
  const value = cellValue(cell);
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  const text = String(value ?? cellText(cell)).replace(/[,\sGHS₵]/gi, '').replace(/^\((.*)\)$/, '-$1');
  if (!text) return 0;
  const parsed = Number(text);
  return Number.isFinite(parsed) ? parsed : 0;
}

function normalizeHeader(value) {
  return String(value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function getHeaderRow(worksheet, requiredHeaders, maxRows = 40) {
  const required = requiredHeaders.map(normalizeHeader);
  for (let rowNumber = 1; rowNumber <= Math.min(worksheet.rowCount, maxRows); rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    const headers = new Set();
    row.eachCell({ includeEmpty: false }, cell => headers.add(normalizeHeader(cellText(cell))));
    if (required.every(header => headers.has(header))) return rowNumber;
  }
  return 0;
}

function getHeaderColumns(worksheet, headerRow) {
  const columns = new Map();
  worksheet.getRow(headerRow).eachCell({ includeEmpty: false }, (cell, column) => {
    const key = normalizeHeader(cellText(cell));
    if (key) columns.set(key, column);
  });
  return columns;
}

function findSheet(sources, predicate) {
  const matches = [];
  for (const source of sources) {
    for (const worksheet of source.workbook.worksheets) {
      if (predicate(source, worksheet)) matches.push({ source, worksheet });
    }
  }
  if (matches.length > 1) {
    throw new Error(`More than one workbook sheet matches ${matches.map(item => item.worksheet.name).join(', ')}.`);
  }
  return matches[0] ?? null;
}

function findSources(sources) {
  const statement = findSheet(sources, (_source, worksheet) =>
    normalizeHeader(worksheet.name) === 'customerstatement'
    || getHeaderRow(worksheet, STATEMENT_HEADERS) > 0);
  const report = findSheet(sources, (_source, worksheet) =>
    normalizeHeader(worksheet.name) === 'report1'
    || getHeaderRow(worksheet, REPORT_HEADERS) > 0);
  const outItems = findSheet(sources, (_source, worksheet) =>
    normalizeHeader(worksheet.name).includes('outitems')
    || getHeaderRow(worksheet, OUT_ITEMS_HEADERS) > 0);

  if (!statement) throw new Error('Customer Statement sheet was not found in the supplied workbooks.');
  if (!report) throw new Error('Report 1 sheet with Request Id, Status, Terminal Id, Rrn, and Amount was not found.');
  if (!outItems) throw new Error('OUT_ITEMS sheet with EXTERNAL_REF and NARRATION was not found.');
  return { statement, report, outItems };
}

function parseStatement(worksheet) {
  const headerRow = getHeaderRow(worksheet, STATEMENT_HEADERS);
  if (!headerRow) throw new Error(`Could not find Description, Debit, and Credit headers in "${worksheet.name}".`);
  const columns = getHeaderColumns(worksheet, headerRow);
  const result = [];
  for (let rowNumber = headerRow + 1; rowNumber <= worksheet.rowCount; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    const description = cellText(row.getCell(columns.get('description')));
    if (!description) continue;
    result.push({
      statementRow: rowNumber,
      description,
      debit: numberValue(row.getCell(columns.get('debit'))),
      credit: numberValue(row.getCell(columns.get('credit'))),
      rrns: [...description.matchAll(/\bRRN\s*:?\s*([0-9]{6,})/gi)].map(match => match[1]),
    });
  }
  return { headerRow, columns, rows: result };
}

function parseReport(worksheet) {
  const headerRow = getHeaderRow(worksheet, REPORT_HEADERS);
  if (!headerRow) throw new Error(`Could not find required token fields in "${worksheet.name}".`);
  const columns = getHeaderColumns(worksheet, headerRow);
  const rows = [];
  for (let rowNumber = headerRow + 1; rowNumber <= worksheet.rowCount; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    const requestId = cellText(row.getCell(columns.get('requestid')));
    const status = cellText(row.getCell(columns.get('status'))).toUpperCase();
    const rrnCell = row.getCell(columns.get('rrn'));
    const rrnValue = typeof cellValue(rrnCell) === 'number' ? cellValue(rrnCell) : cellText(rrnCell);
    const rrn = normalizeRrn(rrnValue);
    const terminalId = cellText(row.getCell(columns.get('terminalid')));
    const amount = numberValue(row.getCell(columns.get('amount')));
    if (!requestId && !status && !rrn && !terminalId && !amount) continue;
    rows.push({ reportRow: rowNumber, requestId, status, rrn, terminalId, amount });
  }
  return { headerRow, columns, rows };
}

function parseOutItems(worksheet) {
  const headerRow = getHeaderRow(worksheet, OUT_ITEMS_HEADERS);
  if (!headerRow) throw new Error(`Could not find EXTERNAL_REF and NARRATION headers in "${worksheet.name}".`);
  const columns = getHeaderColumns(worksheet, headerRow);
  const rows = [];
  for (let rowNumber = headerRow + 1; rowNumber <= worksheet.rowCount; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    const externalRef = cellText(row.getCell(columns.get('externalref')));
    const narration = cellText(row.getCell(columns.get('narration')));
    if (!externalRef && !narration) continue;
    rows.push({ rowNumber, externalRef, requestId: stripQcgPrefix(externalRef), narration });
  }
  return { headerRow, columns, rows };
}

function extractReferenceFields(description) {
  const references = [...String(description ?? '').matchAll(/\bREF\s*:?\s*([A-Z0-9][A-Z0-9_-]{5,})/gi)]
    .map(match => match[1]);
  const externalRef = references.find(reference => reference.toUpperCase().startsWith('QCG')) ?? '';
  const requestId = externalRef ? stripQcgPrefix(externalRef) : (references[0] ?? '');
  const rrn = String(description ?? '').match(/\bRRN\s*:?\s*([0-9]{6,})/i)?.[1] ?? '';
  return { requestId, externalRef, rrn };
}

function countOutItemMatches(outRows, statementRows) {
  const rows = outRows.map(item => {
    const requestId = item.requestId;
    const matches = requestId
      ? statementRows.filter(statement => containsExactIdentifier(statement.description, requestId))
      : [];
    return { ...item, statementMatchCount: matches.length, statementRows: matches.map(match => match.statementRow) };
  });
  const counts = {};
  for (const row of rows) {
    counts[row.statementMatchCount] = (counts[row.statementMatchCount] ?? 0) + 1;
  }
  return {
    rows,
    summary: {
      rowsWithExternalRef: rows.filter(row => row.externalRef).length,
      qcgPrefixRemoved: rows.filter(row => /^QCG/i.test(row.externalRef)).length,
      matchCounts: counts,
    },
  };
}

function discoverAccountMap(sources) {
  const candidates = [];
  for (const source of sources) {
    for (const worksheet of source.workbook.worksheets) {
      const sheetNamed = normalizeHeader(worksheet.name) === ACCOUNT_SHEET;
      const fileNamed = /outstanding[\s_-]*items[\s_-]*summary/i.test(source.name);
      if (!sheetNamed && !fileNamed) continue;
      candidates.push({ source, worksheet });
    }
  }
  if (!candidates.length) {
    return { sourceFound: false, columnsFound: false, accounts: new Map() };
  }
  if (candidates.length > 1) throw new Error('Multiple OUTSTANDING ITEMS SUMMARY mapping sheets were supplied.');

  const { worksheet } = candidates[0];
  const headerRow = getHeaderRow(worksheet, [], 40);
  let discoveredHeader = 0;
  let terminalColumn = 0;
  let accountColumn = 0;
  for (let rowNumber = 1; rowNumber <= Math.min(worksheet.rowCount, 40); rowNumber++) {
    const headers = getHeaderColumns(worksheet, rowNumber);
    const terminal = headers.get('terminalid') ?? headers.get('termid') ?? headers.get('terminal');
    const account = headers.get('accountnumber') ?? headers.get('accountno') ?? headers.get('atmaccountnumber') ?? headers.get('account');
    if (terminal && account) {
      discoveredHeader = rowNumber;
      terminalColumn = terminal;
      accountColumn = account;
      break;
    }
  }
  if (!discoveredHeader) {
    return { sourceFound: true, columnsFound: false, accounts: new Map(), worksheetName: worksheet.name, headerRow };
  }

  const accounts = new Map();
  for (let rowNumber = discoveredHeader + 1; rowNumber <= worksheet.rowCount; rowNumber++) {
    const row = worksheet.getRow(rowNumber);
    const terminalId = cellText(row.getCell(terminalColumn)).toUpperCase().replace(/\s+/g, '');
    const accountNumber = cellText(row.getCell(accountColumn));
    if (!terminalId || !accountNumber) continue;
    if (!accounts.has(terminalId)) accounts.set(terminalId, new Set());
    accounts.get(terminalId).add(accountNumber);
  }
  return { sourceFound: true, columnsFound: true, accounts, worksheetName: worksheet.name };
}

function ensureColumn(worksheet, headerRow, header, preferredColumn) {
  const expected = normalizeHeader(header);
  const columns = getHeaderColumns(worksheet, headerRow);
  if (columns.has(expected)) return columns.get(expected);
  let column = preferredColumn;
  if (!column) {
    column = Math.max(worksheet.getRow(headerRow).cellCount, 0) + 1;
  }
  const current = cellText(worksheet.getRow(headerRow).getCell(column));
  if (current && normalizeHeader(current) !== expected) {
    throw new Error(`Cannot add "${header}" to column ${column} on "${worksheet.name}"; that column already contains "${current}".`);
  }
  const cell = worksheet.getRow(headerRow).getCell(column);
  cell.value = header;
  styleHeader(cell);
  worksheet.getColumn(column).width = Math.max(18, Math.min(48, header.length + 3));
  return column;
}

function styleHeader(cell) {
  cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF134E4A' } };
  cell.alignment = { vertical: 'middle', wrapText: true };
}

function appendSheetColumns(worksheet, headerRow, definitions) {
  let nextColumn = worksheet.getRow(headerRow).cellCount + 1;
  const result = {};
  for (const definition of definitions) {
    const existing = getHeaderColumns(worksheet, headerRow).get(normalizeHeader(definition.header));
    if (existing) {
      result[definition.key] = existing;
      continue;
    }
    result[definition.key] = ensureColumn(
      worksheet,
      headerRow,
      definition.header,
      definition.preferredColumn ?? nextColumn,
    );
    nextColumn = Math.max(nextColumn, result[definition.key] + 1);
  }
  return result;
}

function applyStatementWork(statementSheet, parsed, analyses, statementLinks) {
  const columns = appendSheetColumns(statementSheet, parsed.headerRow, [
    { key: 'requestId', header: 'Extracted Request Id' },
    { key: 'externalRef', header: 'Extracted External Ref' },
    { key: 'rrn', header: 'Extracted RRN' },
    { key: 'tokenCount', header: 'Matched Report 1 Token Count' },
    { key: 'tokenIds', header: 'Matched Report 1 Request Ids' },
    { key: 'matchKeys', header: 'Matched By' },
    { key: 'statuses', header: 'Report 1 Status(es)' },
  ]);
  const statementByRow = new Map(parsed.rows.map(row => [row.statementRow, row]));
  for (const statement of parsed.rows) {
    const row = statementSheet.getRow(statement.statementRow);
    const refs = extractReferenceFields(statement.description);
    const links = statementLinks.get(statement.statementRow);
    row.getCell(columns.requestId).value = refs.requestId;
    row.getCell(columns.externalRef).value = refs.externalRef;
    row.getCell(columns.rrn).value = refs.rrn;
    row.getCell(columns.tokenCount).value = links?.requestIds.size ?? 0;
    row.getCell(columns.tokenIds).value = links ? [...links.requestIds].sort().join(', ') : '';
    row.getCell(columns.matchKeys).value = links ? orderMatchKeys(links.matchKeys).join(' + ') : '';
    row.getCell(columns.statuses).value = links ? [...links.statuses].sort().join(', ') : '';
  }
  return statementByRow;
}

function applyReportWork(worksheet, parsed, analyses, accountMap) {
  const columns = {};
  const metricHeaders = [
    ['requestIdMatchCount', 'Statement Request Id Match Count'],
    ['rrnMatchCount', 'Statement RRN Match Count'],
    ['uniqueMatchCount', 'Unique Statement Rows (Request Id/RRN)'],
    ['debitRows', 'Matched Statement Debit Rows'],
    ['creditRows', 'Matched Statement Credit Rows'],
    ['interpretation', 'Reconciliation Interpretation'],
  ];
  const headerColumns = getHeaderColumns(worksheet, parsed.headerRow);
  let nextColumn = Math.max(0, ...headerColumns.values()) + 1;
  for (const [key, header] of metricHeaders) {
    if (nextColumn === 31) nextColumn++;
    columns[key] = ensureColumn(worksheet, parsed.headerRow, header, nextColumn);
    if (!headerColumns.has(normalizeHeader(header))) nextColumn = columns[key] + 1;
  }
  columns.accountNumber = ensureColumn(worksheet, parsed.headerRow, 'ATM Account Number', 31);
  if (nextColumn === 31) nextColumn++;
  columns.accountMapStatus = ensureColumn(worksheet, parsed.headerRow, 'Account Mapping Status', nextColumn);
  worksheet.getRow(parsed.headerRow).getCell(columns.accountNumber).note =
    'Source required: the supplied ZIP does not contain an OUTSTANDING ITEMS SUMMARY terminal-to-account mapping.';

  const bySourceRow = new Map();
  for (const analysis of analyses) {
    for (const rowNumber of analysis.reportRows) bySourceRow.set(rowNumber, analysis);
  }
  for (const row of parsed.rows) {
    const worksheetRow = worksheet.getRow(row.reportRow);
    const analysis = bySourceRow.get(row.reportRow);
    if (analysis) {
      worksheetRow.getCell(columns.requestIdMatchCount).value = analysis.requestIdMatchCount;
      worksheetRow.getCell(columns.rrnMatchCount).value = analysis.rrnMatchCount;
      worksheetRow.getCell(columns.uniqueMatchCount).value = analysis.uniqueStatementMatchCount;
      worksheetRow.getCell(columns.debitRows).value = analysis.debitRows;
      worksheetRow.getCell(columns.creditRows).value = analysis.creditRows;
      worksheetRow.getCell(columns.interpretation).value = analysis.interpretation;
    }
    const terminalKey = String(row.terminalId ?? '').trim().toUpperCase().replace(/\s+/g, '');
    const mapped = accountMap.accounts.get(terminalKey);
    if (!accountMap.sourceFound) {
      worksheetRow.getCell(columns.accountNumber).value = null;
      worksheetRow.getCell(columns.accountMapStatus).value = 'Mapping source not supplied';
    } else if (!accountMap.columnsFound) {
      worksheetRow.getCell(columns.accountNumber).value = null;
      worksheetRow.getCell(columns.accountMapStatus).value = 'Mapping sheet lacks Terminal Id / Account Number columns';
    } else if (!terminalKey || !mapped?.size) {
      worksheetRow.getCell(columns.accountNumber).value = null;
      worksheetRow.getCell(columns.accountMapStatus).value = 'Terminal Id not mapped';
    } else if (mapped.size > 1) {
      worksheetRow.getCell(columns.accountNumber).value = null;
      worksheetRow.getCell(columns.accountMapStatus).value = 'Ambiguous terminal mapping';
    } else {
      worksheetRow.getCell(columns.accountNumber).value = [...mapped][0];
      worksheetRow.getCell(columns.accountMapStatus).value = 'Mapped';
    }
  }
}

function applyOutItemsWork(worksheet, parsed, matches) {
  const columns = appendSheetColumns(worksheet, parsed.headerRow, [
    { key: 'requestId', header: 'Request Id (External Ref without QCG)', preferredColumn: 25 },
    { key: 'matchCount', header: 'Customer Statement Match Count', preferredColumn: 26 },
    { key: 'statementRows', header: 'Customer Statement Row Numbers', preferredColumn: 27 },
  ]);
  const outputByRow = new Map(matches.rows.map(row => [row.rowNumber, row]));
  for (const item of parsed.rows) {
    const row = worksheet.getRow(item.rowNumber);
    const match = outputByRow.get(item.rowNumber);
    row.getCell(columns.requestId).value = item.requestId;
    row.getCell(columns.matchCount).value = match?.statementMatchCount ?? 0;
    row.getCell(columns.statementRows).value = match?.statementRows.join(', ') ?? '';
  }
}

function addSummarySheet(workbook, summary, outSummary, mappingInfo, sourceNames) {
  const existing = workbook.getWorksheet('Token Reconciliation');
  if (existing) workbook.removeWorksheet(existing.id);
  const worksheet = workbook.addWorksheet('Token Reconciliation');
  worksheet.columns = [
    { width: 42 }, { width: 18 }, { width: 4 }, { width: 42 }, { width: 18 },
    { width: 4 }, { width: 42 }, { width: 18 }, { width: 4 }, { width: 70 },
  ];
  worksheet.addRow(['ATM Token Reconciliation']);
  worksheet.addRow(['Generated (UTC)', new Date().toISOString()]);
  worksheet.addRow(['Customer Statement rows analyzed', summary.statementRows]);
  worksheet.addRow(['Unique Report 1 tokens analyzed', summary.tokenCount]);
  worksheet.addRow(['Report 1 status', 'Token count', '', 'Request Id statement-row count', 'Token count', '', 'RRN statement-row count', 'Token count']);
  styleHeader(worksheet.getRow(5).getCell(1));
  styleHeader(worksheet.getRow(5).getCell(2));
  styleHeader(worksheet.getRow(5).getCell(4));
  styleHeader(worksheet.getRow(5).getCell(5));
  styleHeader(worksheet.getRow(5).getCell(7));
  styleHeader(worksheet.getRow(5).getCell(8));

  const statuses = Object.entries(summary.byStatus).sort(([a], [b]) => a.localeCompare(b));
  const requestCounts = Object.entries(summary.requestIdCounts).sort(([a], [b]) => Number(a) - Number(b));
  const rrnCounts = Object.entries(summary.rrnCounts).sort(([a], [b]) => Number(a) - Number(b));
  const maxRows = Math.max(statuses.length, requestCounts.length, rrnCounts.length);
  for (let i = 0; i < maxRows; i++) {
    const rowNumber = 6 + i;
    const row = worksheet.getRow(rowNumber);
    if (statuses[i]) {
      row.getCell(1).value = statuses[i][0];
      row.getCell(2).value = statuses[i][1];
    }
    if (requestCounts[i]) {
      row.getCell(4).value = Number(requestCounts[i][0]);
      row.getCell(5).value = requestCounts[i][1];
    }
    if (rrnCounts[i]) {
      row.getCell(7).value = Number(rrnCounts[i][0]);
      row.getCell(8).value = rrnCounts[i][1];
    }
  }

  const resultRow = 6 + maxRows + 1;
  worksheet.getCell(`A${resultRow}`).value = 'Key review counts';
  styleHeader(worksheet.getCell(`A${resultRow}`));
  worksheet.getCell(`A${resultRow + 1}`).value = 'PAID tokens with one unique Request Id/RRN statement row';
  worksheet.getCell(`B${resultRow + 1}`).value = summary.paidSingleMatch;
  worksheet.getCell(`A${resultRow + 2}`).value = 'PAID tokens with a matched debit/credit pair';
  worksheet.getCell(`B${resultRow + 2}`).value = summary.paidDebitCreditPair;
  worksheet.getCell(`A${resultRow + 3}`).value = 'Non-paid tokens with exactly one Request Id statement row';
  worksheet.getCell(`B${resultRow + 3}`).value = summary.nonPaidSingleRequestId;
  worksheet.getCell(`A${resultRow + 4}`).value = 'OUT_ITEMS rows with External_Ref';
  worksheet.getCell(`B${resultRow + 4}`).value = outSummary.rowsWithExternalRef;
  worksheet.getCell(`A${resultRow + 5}`).value = 'OUT_ITEMS refs with QCG removed';
  worksheet.getCell(`B${resultRow + 5}`).value = outSummary.qcgPrefixRemoved;

  let outRow = resultRow + 6;
  worksheet.getCell(`A${outRow}`).value = 'OUT_ITEMS derived-ref statement-row count';
  worksheet.getCell(`B${outRow}`).value = 'OUT_ITEMS row count';
  styleHeader(worksheet.getCell(`A${outRow}`));
  styleHeader(worksheet.getCell(`B${outRow}`));
  for (const [matchCount, count] of Object.entries(outSummary.matchCounts).sort(([a], [b]) => Number(a) - Number(b))) {
    outRow++;
    worksheet.getCell(`A${outRow}`).value = Number(matchCount);
    worksheet.getCell(`B${outRow}`).value = count;
  }

  outRow += 2;
  worksheet.getCell(`A${outRow}`).value = 'Account mapping';
  styleHeader(worksheet.getCell(`A${outRow}`));
  worksheet.getCell(`A${outRow + 1}`).value = mappingInfo.sourceFound
    ? mappingInfo.columnsFound
      ? `Mapping sheet found: ${mappingInfo.worksheetName}. Account values are filled only when a terminal has one unambiguous mapping.`
      : `Mapping sheet found (${mappingInfo.worksheetName}) but Terminal Id and Account Number columns could not be identified.`
    : 'OUTSTANDING ITEMS SUMMARY was not included in the supplied ZIP. Column AE is left blank; no account numbers were guessed.';

  outRow += 3;
  worksheet.getCell(`A${outRow}`).value = 'Interpretation caveat';
  styleHeader(worksheet.getCell(`A${outRow}`));
  worksheet.getCell(`A${outRow + 1}`).value =
    'These are general matching indications only. The ATM account statement/ledger is not included, so this workbook cannot prove whether the ATM account received a credit or a customer received a reversal.';
  worksheet.getCell(`A${outRow + 2}`).value =
    'PAID matching uses the union of Request Id and RRN statement rows; a row matching both keys counts once. PENDING / EXPIRED / FAILED reversal flags use Request Id occurrences.';

  outRow += 4;
  worksheet.getCell(`A${outRow}`).value = 'Input workbooks';
  styleHeader(worksheet.getCell(`A${outRow}`));
  sourceNames.forEach((name, index) => {
    worksheet.getCell(`A${outRow + index + 1}`).value = name;
  });
  return worksheet;
}

function makeUniqueOutputName(name, usedNames) {
  const basename = String(name).split(/[\\/]/).pop() || 'workbook.xlsx';
  const withoutExtension = basename.replace(/\.xlsx$/i, '');
  let candidate = `${withoutExtension}_reconciled.xlsx`;
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${withoutExtension}_reconciled_${suffix}.xlsx`;
    suffix++;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

async function loadWorkbooks(files, ExcelJS, JSZip) {
  const sources = [];
  const addWorkbook = async (name, data) => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(data);
    sources.push({ name, workbook });
  };

  for (const file of files) {
    const data = file.data instanceof Uint8Array ? file.data : new Uint8Array(file.data);
    if (/\.zip$/i.test(file.name)) {
      const archive = await JSZip.loadAsync(data);
      const entries = Object.values(archive.files)
        .filter(entry => !entry.dir && /\.xlsx$/i.test(entry.name) && !entry.name.startsWith('__MACOSX/'));
      for (const entry of entries) {
        await addWorkbook(entry.name, await entry.async('uint8array'));
      }
    } else if (/\.xlsx$/i.test(file.name)) {
      await addWorkbook(file.name, data);
    } else {
      throw new Error(`Unsupported input "${file.name}". Select an .xlsx workbook or a .zip containing workbooks.`);
    }
  }
  if (!sources.length) throw new Error('No .xlsx workbooks were found in the selected files.');
  return sources;
}

export async function processBundle({ files, ExcelJS, JSZip }) {
  if (!Array.isArray(files) || files.length === 0) throw new Error('Select the supplied ZIP or its Excel workbooks first.');
  if (!ExcelJS?.Workbook || !JSZip?.loadAsync) throw new Error('Workbook libraries failed to initialize. Reload the ATM Desk page.');

  const sources = await loadWorkbooks(files, ExcelJS, JSZip);
  const { statement, report, outItems } = findSources(sources);
  const parsedStatement = parseStatement(statement.worksheet);
  const parsedReport = parseReport(report.worksheet);
  const parsedOutItems = parseOutItems(outItems.worksheet);
  const { analyses, statementLinks } = reconcileTokens(parsedReport.rows, parsedStatement.rows);
  const summary = summarizeReconciliation(analyses, parsedStatement.rows.length);
  const outMatches = countOutItemMatches(parsedOutItems.rows, parsedStatement.rows);
  const accountMap = discoverAccountMap(sources);

  applyStatementWork(statement.worksheet, parsedStatement, analyses, statementLinks);
  applyReportWork(report.worksheet, parsedReport, analyses, accountMap);
  applyOutItemsWork(outItems.worksheet, parsedOutItems, outMatches);
  addSummarySheet(report.source.workbook, summary, outMatches.summary, accountMap, sources.map(source => source.name));

  const outputZip = new JSZip();
  const usedNames = new Set();
  const outputFiles = [];
  for (const source of sources) {
    const name = makeUniqueOutputName(source.name, usedNames);
    const data = await source.workbook.xlsx.writeBuffer();
    outputZip.file(name, data);
    outputFiles.push(name);
  }
  outputZip.file('README.txt', [
    'ATM Token Reconciliation output',
    '',
    'This output contains annotated copies of the input workbooks. Originals were not modified.',
    'PAID token matching uses Request Id and RRN, with matching statement rows deduplicated per token.',
    'PENDING, EXPIRED, FAILED, and CANCELLED reversal indications use Request Id occurrences.',
    'All account-credit/reversal labels are general indicators only; the ATM account statement/ledger was not supplied.',
    accountMap.sourceFound
      ? accountMap.columnsFound
        ? `Account mapping source: ${accountMap.worksheetName}.`
        : 'An OUTSTANDING ITEMS SUMMARY sheet was found but did not have recognizable Terminal Id / Account Number columns.'
      : 'No OUTSTANDING ITEMS SUMMARY sheet was supplied. Report 1 column AE remains blank; account numbers were not guessed.',
  ].join('\r\n'));

  return {
    summary,
    outItemsSummary: outMatches.summary,
    mapping: {
      sourceFound: accountMap.sourceFound,
      columnsFound: accountMap.columnsFound,
      worksheetName: accountMap.worksheetName ?? '',
    },
    tokenAnalyses: analyses,
    outputFiles,
    outputBytes: await outputZip.generateAsync({
      type: 'uint8array',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    }),
  };
}
