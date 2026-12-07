import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { processBundle } from '../workbook-processor.js';

const TOKEN = 'GHA123456789';
const RRN = '001234567890';

async function workbookBytes(build) {
  const workbook = new ExcelJS.Workbook();
  build(workbook);
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}

async function sampleFiles({ withMapping = true } = {}) {
  const files = [
    {
      name: 'Customer Statement.xlsx',
      data: await workbookBytes(workbook => {
        const sheet = workbook.addWorksheet('Customer Statement');
        sheet.mergeCells('A1:H1');
        sheet.getRow(12).values = ['Transaction Date', 'Description', 'Inst Code', 'Value Date', 'Debit', 'Fees', 'Credit', 'Balance'];
        sheet.getRow(13).values = [new Date('2026-12-01T00:00:00Z'), `REF: H98ABC123456789\nREF: QCG${TOKEN} RRN:${RRN}`, '', '', null, null, 25, 25];
        sheet.getRow(14).values = [new Date('2026-12-01T00:00:00Z'), `REF: QCG${TOKEN} REVERSAL`, '', '', 25, null, null, 0];
        sheet.getRow(15).values = [new Date('2026-12-01T00:00:00Z'), 'REF: QCGGHA987654322 EXPIRED TOKEN', '', '', null, null, 10, 10];
      }),
    },
    {
      name: 'Express Cash Transaction Report.xlsx',
      data: await workbookBytes(workbook => {
        const sheet = workbook.addWorksheet('Report 1');
        sheet.getRow(4).values = ['', 'SN', 'Affiliate Code', 'Request Id', 'Source Account', 'Source Acc Type', 'Source Ccy', 'Amount', 'Sender Mobile', 'Sender Name', 'Tran Date', 'Token', 'Expiry Date', 'Status', 'Terminal Id', 'Rrn', 'Withdrawal Channel', 'Fcc Code'];
        sheet.getRow(5).values = ['', 1, 'AFF', TOKEN, 'masked', 'SAVINGS', 'GHS', 25, '', '', new Date('2026-12-01T00:00:00Z'), '', '', 'PAID', '10000001', Number(RRN), 'ATM', ''];
        sheet.getRow(6).values = ['', 2, 'AFF', 'GHA987654321', 'masked', 'SAVINGS', 'GHS', 10, '', '', new Date('2026-12-01T00:00:00Z'), '', '', 'PENDING', '10000002', '', 'ATM', ''];
        sheet.getRow(7).values = ['', 3, 'AFF', 'GHA987654322', 'masked', 'SAVINGS', 'GHS', 10, '', '', new Date('2026-12-01T00:00:00Z'), '', '', 'EXPIRED', '10000003', '', 'ATM', ''];
      }),
    },
    {
      name: 'OUT_ITEMS_2026DEC031729.xlsx',
      data: await workbookBytes(workbook => {
        const sheet = workbook.addWorksheet('OUT_ITEMS_2026DEC031729');
        sheet.getRow(1).values = ['POST_DATE', 'VALUE_DATE', 'SOURCE', 'UNIQUE_ID', 'NARRATION', 'AMOUNT', 'AGE', 'EXTERNAL_REF'];
        sheet.getRow(2).values = [new Date('2026-12-01T00:00:00Z'), new Date('2026-12-01T00:00:00Z'), 'ATM', 'ROW-1', 'Debit card settlement', 25, 1, `QCG${TOKEN}`];
      }),
    },
  ];
  if (withMapping) {
    files.push({
      name: 'OUTSTANDING ITEMS SUMMARY.xlsx',
      data: await workbookBytes(workbook => {
        const sheet = workbook.addWorksheet('Mapping');
        sheet.getRow(1).values = ['Terminal Id', 'Account Number'];
        sheet.getRow(2).values = ['10000001', '123456789012'];
      }),
    });
  }
  return files;
}

async function loadOutputWorkbook(outputZip, fragment) {
  const zip = await JSZip.loadAsync(outputZip);
  const entry = Object.values(zip.files).find(file => file.name.includes(fragment));
  assert.ok(entry, `expected output file containing ${fragment}`);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await entry.async('uint8array'));
  return workbook;
}

test('annotates each supplied sheet, deduplicates dual-key matches, and fills AE only from mapping', async () => {
  const result = await processBundle({
    files: await sampleFiles(),
    ExcelJS,
    JSZip,
  });
  assert.equal(result.summary.tokenCount, 3);
  assert.equal(result.summary.paidDebitCreditPair, 1);
  assert.equal(result.summary.nonPaidSingleRequestId, 1);
  assert.equal(result.mapping.columnsFound, true);

  const report = await loadOutputWorkbook(result.outputBytes, 'Express Cash Transaction Report');
  const sheet = report.getWorksheet('Report 1');
  assert.equal(sheet.getCell('S4').value, 'Statement Request Id Match Count');
  assert.equal(sheet.getCell('T5').value, 1);
  assert.equal(sheet.getCell('U5').value, 2);
  assert.equal(sheet.getCell('V5').value, 1);
  assert.equal(sheet.getCell('AE5').value, '123456789012');
  assert.equal(sheet.getCell('Y5').value, 'Mapped');
  assert.equal(sheet.getCell('AE6').value, null);
  assert.equal(sheet.getCell('Y6').value, 'Terminal Id not mapped');

  const statement = await loadOutputWorkbook(result.outputBytes, 'Customer Statement');
  const statementSheet = statement.getWorksheet('Customer Statement');
  assert.equal(statementSheet.getCell('I13').value, TOKEN);
  assert.equal(statementSheet.getCell('J13').value, `QCG${TOKEN}`);
  assert.equal(statementSheet.getCell('N13').value, 'Request Id + RRN');

  const outItems = await loadOutputWorkbook(result.outputBytes, 'OUT_ITEMS');
  const outSheet = outItems.getWorksheet('OUT_ITEMS_2026DEC031729');
  assert.equal(outSheet.getCell('Y2').value, TOKEN);
  assert.equal(outSheet.getCell('Z2').value, 2);
});

test('leaves AE blank and explains the missing mapping source', async () => {
  const result = await processBundle({
    files: await sampleFiles({ withMapping: false }),
    ExcelJS,
    JSZip,
  });
  assert.equal(result.mapping.sourceFound, false);
  const report = await loadOutputWorkbook(result.outputBytes, 'Express Cash Transaction Report');
  const sheet = report.getWorksheet('Report 1');
  assert.equal(sheet.getCell('AE5').value, null);
  assert.equal(sheet.getCell('Y5').value, 'Mapping source not supplied');
});

test('rejects an incomplete workbook bundle with a clear error', async () => {
  await assert.rejects(
    processBundle({
      files: [{
        name: 'random.xlsx',
        data: await workbookBytes(workbook => {
          workbook.addWorksheet('Random').getCell('A1').value = 'No reconciliation sheets here';
        }),
      }],
      ExcelJS,
      JSZip,
    }),
    /Customer Statement sheet was not found/,
  );
});
