const MAX_FILE_BYTES = 100 * 1024 * 1024;
const selectedFiles = [];
let currentOutput = null;
let librariesReady = null;

const elements = {
  fileInput: document.querySelector('#workbooks'),
  dropZone: document.querySelector('#drop-zone'),
  fileList: document.querySelector('#file-list'),
  runButton: document.querySelector('#run-button'),
  statusMessage: document.querySelector('#status-message'),
  results: document.querySelector('#results'),
  summaryCards: document.querySelector('#summary-cards'),
  statusTable: document.querySelector('#status-table'),
  matchTable: document.querySelector('#match-table'),
  outItemsTable: document.querySelector('#out-items-table'),
  mappingAlert: document.querySelector('#mapping-alert'),
  downloadButton: document.querySelector('#download-button'),
};

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function setStatus(message, state = '') {
  elements.statusMessage.textContent = message;
  elements.statusMessage.className = `status-message${state ? ` is-${state}` : ''}`;
}

function addSelectedFiles(files) {
  const incoming = [...files];
  if (!incoming.length) return;
  const existing = new Set(selectedFiles.map(file => `${file.name}:${file.size}:${file.lastModified}`));
  const additions = [];
  for (const file of incoming) {
    if (!/\.(zip|xlsx)$/i.test(file.name)) {
      setStatus(`"${file.name}" is not supported. Select an .xlsx workbook or .zip file.`);
      continue;
    }
    const key = `${file.name}:${file.size}:${file.lastModified}`;
    if (!existing.has(key)) {
      additions.push(file);
      existing.add(key);
    }
  }
  const totalSize = [...selectedFiles, ...additions].reduce((sum, file) => sum + file.size, 0);
  if (totalSize > MAX_FILE_BYTES) {
    setStatus('Selected files exceed the 100 MB browser safety limit.');
  } else {
    selectedFiles.push(...additions);
    setStatus('');
  }
  renderFiles();
}

function renderFiles() {
  elements.fileList.replaceChildren();
  for (const file of selectedFiles) {
    const item = document.createElement('li');
    const name = document.createElement('span');
    const size = document.createElement('span');
    name.textContent = file.name;
    size.textContent = formatBytes(file.size);
    item.append(name, size);
    elements.fileList.append(item);
  }
  elements.runButton.disabled = selectedFiles.length === 0;
  elements.results.hidden = true;
  currentOutput = null;
}

function waitForLibraries() {
  if (librariesReady) return librariesReady;
  librariesReady = new Promise((resolve, reject) => {
    const started = Date.now();
    const check = () => {
      if (window.ExcelJS?.Workbook && window.JSZip?.loadAsync) {
        resolve({ ExcelJS: window.ExcelJS, JSZip: window.JSZip });
      } else if (Date.now() - started > 10_000) {
        reject(new Error('The local workbook libraries did not load. Check that the ATM Desk vendor files are present, then reload.'));
      } else {
        window.setTimeout(check, 40);
      }
    };
    check();
  });
  return librariesReady;
}

function addCell(row, value, asHeader = false) {
  const cell = document.createElement(asHeader ? 'th' : 'td');
  cell.textContent = String(value ?? '');
  row.append(cell);
}

function renderTable(target, headers, rows) {
  const wrapper = document.createElement('div');
  wrapper.className = 'table-wrap';
  const table = document.createElement('table');
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  headers.forEach(header => addCell(headRow, header, true));
  head.append(headRow);
  const body = document.createElement('tbody');
  for (const values of rows) {
    const row = document.createElement('tr');
    values.forEach(value => addCell(row, value));
    body.append(row);
  }
  table.append(head, body);
  wrapper.append(table);
  target.replaceChildren(wrapper);
}

function renderResults(result) {
  const summary = result.summary;
  const metrics = [
    ['Report 1 tokens', summary.tokenCount],
    ['Customer Statement rows', summary.statementRows],
    ['Paid · one unique match', summary.paidSingleMatch],
    ['Paid · debit + credit pair', summary.paidDebitCreditPair],
  ];
  elements.summaryCards.replaceChildren();
  for (const [label, value] of metrics) {
    const card = document.createElement('article');
    card.className = 'metric';
    const number = document.createElement('strong');
    number.textContent = Number(value).toLocaleString();
    const caption = document.createElement('span');
    caption.textContent = label;
    card.append(number, caption);
    elements.summaryCards.append(card);
  }

  const statusRows = Object.entries(summary.byStatus)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([status, count]) => [status, Number(count).toLocaleString()]);
  renderTable(elements.statusTable, ['Report 1 status', 'Token count'], statusRows);

  const matchKeys = new Set([
    ...Object.keys(summary.requestIdCounts),
    ...Object.keys(summary.rrnCounts),
    ...Object.keys(summary.uniqueMatchCounts),
  ]);
  const matchRows = [...matchKeys]
    .sort((a, b) => Number(a) - Number(b))
    .map(count => [
      count,
      summary.requestIdCounts[count] ?? 0,
      summary.rrnCounts[count] ?? 0,
      summary.uniqueMatchCounts[count] ?? 0,
    ]);
  renderTable(elements.matchTable, [
    'Statement row count',
    'By Request Id',
    'By RRN',
    'Unique union',
  ], matchRows);

  const outRows = Object.entries(result.outItemsSummary.matchCounts)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([count, rows]) => [count, rows]);
  renderTable(elements.outItemsTable, ['Customer Statement matches', 'OUT_ITEMS row count'], outRows);

  if (!result.mapping.sourceFound) {
    elements.mappingAlert.textContent =
      'OUTSTANDING ITEMS SUMMARY was not included. Report 1 column AE remains blank; no ATM account numbers were inferred.';
    elements.mappingAlert.hidden = false;
  } else if (!result.mapping.columnsFound) {
    elements.mappingAlert.textContent =
      `The "${result.mapping.worksheetName}" mapping sheet was found, but it does not have recognizable Terminal Id and Account Number columns. Column AE remains blank.`;
    elements.mappingAlert.hidden = false;
  } else {
    elements.mappingAlert.hidden = true;
    elements.mappingAlert.textContent = '';
  }
  elements.results.hidden = false;
}

async function readFiles(files) {
  return Promise.all(files.map(async file => ({
    name: file.name,
    data: new Uint8Array(await file.arrayBuffer()),
  })));
}

async function runReconciliation() {
  elements.runButton.disabled = true;
  elements.runButton.classList.add('is-working');
  elements.runButton.querySelector('span:first-child').textContent = 'Working through sheets…';
  elements.results.hidden = true;
  setStatus('Reading files locally. Larger workbook bundles may take a little time.', 'working');
  try {
    const [{ processBundle }, libraries, files] = await Promise.all([
      import('./workbook-processor.js'),
      waitForLibraries(),
      readFiles(selectedFiles),
    ]);
    const result = await processBundle({ files, ...libraries });
    currentOutput = result.outputBytes;
    renderResults(result);
    setStatus(
      `Complete. Annotated copies created: ${result.outputFiles.join(', ')}.`,
      'success',
    );
    elements.results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    setStatus(error instanceof Error ? error.message : 'Reconciliation failed. Check the selected workbooks and try again.');
  } finally {
    elements.runButton.disabled = selectedFiles.length === 0;
    elements.runButton.classList.remove('is-working');
    elements.runButton.querySelector('span:first-child').textContent = 'Run reconciliation';
  }
}

function downloadResult() {
  if (!currentOutput) return;
  const blob = new Blob([currentOutput], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'ATM_TOKEN_RECONCILIATION.zip';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

elements.fileInput.addEventListener('change', event => addSelectedFiles(event.target.files));
elements.runButton.addEventListener('click', runReconciliation);
elements.downloadButton.addEventListener('click', downloadResult);
elements.dropZone.addEventListener('dragover', event => {
  event.preventDefault();
  elements.dropZone.classList.add('is-dragging');
});
elements.dropZone.addEventListener('dragleave', () => elements.dropZone.classList.remove('is-dragging'));
elements.dropZone.addEventListener('drop', event => {
  event.preventDefault();
  elements.dropZone.classList.remove('is-dragging');
  addSelectedFiles(event.dataTransfer.files);
});
