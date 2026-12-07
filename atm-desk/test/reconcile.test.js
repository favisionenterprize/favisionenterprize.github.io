import test from 'node:test';
import assert from 'node:assert/strict';
import {
  containsExactIdentifier,
  normalizeRrn,
  reconcileTokens,
  stripQcgPrefix,
  summarizeReconciliation,
} from '../reconcile.js';

test('strips only a leading QCG prefix from OUT_ITEMS references', () => {
  assert.equal(stripQcgPrefix(' QCGGHA11911070248 '), 'GHA11911070248');
  assert.equal(stripQcgPrefix('GHA11911070248'), 'GHA11911070248');
  assert.equal(stripQcgPrefix('XQCGGHA11911070248'), 'XQCGGHA11911070248');
});

test('normalizes numeric RRNs back to their twelve-digit form', () => {
  assert.equal(normalizeRrn(1711949376), '001711949376');
  assert.equal(normalizeRrn('001711949376'), '001711949376');
});

test('matches Request Ids prefixed by QCG within statement references', () => {
  assert.equal(containsExactIdentifier('REF: SLQCGGHA123456789 XPRESS CASH', 'GHA123456789'), true);
  assert.equal(containsExactIdentifier('REF: QCGGHA123456789 RRN: 000000000001', 'GHA123456789'), true);
  assert.equal(containsExactIdentifier('REF: GHA1234567890', 'GHA123456789'), false);
});

test('matches PAID tokens by Request Id and RRN without double-counting rows', () => {
  const { analyses } = reconcileTokens([
    { reportRow: 5, requestId: 'GHA123456789', status: 'PAID', rrn: '000123456789', terminalId: '10000001' },
  ], [
    { statementRow: 15, description: 'REF: QCGGHA123456789 RRN: 000123456789', debit: 0, credit: 10 },
    { statementRow: 16, description: 'REVERSAL GHA123456789', debit: 10, credit: 0 },
  ]);
  assert.equal(analyses[0].requestIdMatchCount, 2);
  assert.equal(analyses[0].rrnMatchCount, 1);
  assert.equal(analyses[0].uniqueStatementMatchCount, 2);
  assert.equal(analyses[0].debitRows, 1);
  assert.equal(analyses[0].creditRows, 1);
  assert.match(analyses[0].interpretation, /Likely ATM credit received/);
});

test('flags single matched non-paid requests as possible missing reversals', () => {
  const { analyses } = reconcileTokens([
    { reportRow: 5, requestId: 'GHA123456789', status: 'EXPIRED', rrn: '', terminalId: '10000001' },
  ], [
    { statementRow: 15, description: 'REF: QCGGHA123456789', debit: 0, credit: 5 },
  ]);
  assert.equal(analyses[0].requestIdMatchCount, 1);
  assert.match(analyses[0].interpretation, /Possible reversal missing/);
});

test('summarizes tokens rather than raw duplicate Report 1 rows', () => {
  const { analyses } = reconcileTokens([
    { reportRow: 5, requestId: 'GHA123456789', status: 'PAID', rrn: '000123456789', terminalId: '10000001' },
    { reportRow: 6, requestId: 'GHA123456789', status: 'PAID', rrn: '000123456789', terminalId: '10000001' },
  ], [
    { statementRow: 15, description: 'REF: QCGGHA123456789 RRN: 000123456789', debit: 0, credit: 5 },
  ]);
  const summary = summarizeReconciliation(analyses, 1);
  assert.equal(summary.tokenCount, 1);
  assert.equal(analyses[0].reportRows.length, 2);
  assert.equal(summary.paidSingleMatch, 1);
});
