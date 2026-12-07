const ALPHA_NUMERIC = /[A-Z0-9]/;
const MATCH_KEY_ORDER = ['Request Id', 'RRN'];

export function orderMatchKeys(keys) {
  const present = keys instanceof Set ? keys : new Set(keys);
  return MATCH_KEY_ORDER.filter(key => present.has(key));
}

export function normalizeRequestId(value) {
  return String(value ?? '').trim().replace(/\s+/g, '').toUpperCase();
}

export function normalizeRrn(value) {
  const raw = String(value ?? '').trim();
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (typeof value === 'number' && digits.length < 12) {
    digits = digits.padStart(12, '0');
  }
  return digits;
}

export function stripQcgPrefix(externalRef) {
  return String(externalRef ?? '').trim().replace(/^QCG/i, '');
}

export function containsExactIdentifier(text, identifier) {
  const source = String(text ?? '').toUpperCase();
  const key = normalizeRequestId(identifier);
  if (!source || !key) return false;

  let index = source.indexOf(key);
  while (index !== -1) {
    const before = index > 0 ? source[index - 1] : '';
    const hasQcgPrefix = source.slice(0, index).endsWith('QCG');
    const afterIndex = index + key.length;
    const after = afterIndex < source.length ? source[afterIndex] : '';
    if ((!before || !ALPHA_NUMERIC.test(before) || hasQcgPrefix) && (!after || !ALPHA_NUMERIC.test(after))) {
      return true;
    }
    index = source.indexOf(key, index + 1);
  }
  return false;
}

function rowHasRrn(statementRow, rrn) {
  const expected = normalizeRrn(rrn);
  if (!expected) return false;
  const candidates = [
    ...(statementRow.rrns ?? []),
    ...[...String(statementRow.description ?? '').matchAll(/\bRRN\s*:?\s*([0-9]{6,})/gi)].map(match => match[1]),
  ];
  return candidates.some(candidate => normalizeRrn(candidate) === expected);
}

export function groupTokens(reportRows) {
  const groups = new Map();
  for (const row of reportRows) {
    const requestId = normalizeRequestId(row.requestId);
    const key = requestId || `ROW:${row.reportRow}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        requestId,
        reportRows: [],
        statuses: new Set(),
        rrns: new Set(),
        terminalIds: new Set(),
        amounts: new Set(),
      };
      groups.set(key, group);
    }
    group.reportRows.push(row.reportRow);
    if (row.status) group.statuses.add(String(row.status).trim().toUpperCase());
    const rrn = normalizeRrn(row.rrn);
    if (rrn) group.rrns.add(rrn);
    const terminalId = String(row.terminalId ?? '').trim();
    if (terminalId) group.terminalIds.add(terminalId);
    if (row.amount !== null && row.amount !== undefined && row.amount !== '') {
      group.amounts.add(row.amount);
    }
  }

  return [...groups.values()].map(group => ({
    ...group,
    statuses: [...group.statuses],
    rrns: [...group.rrns],
    terminalIds: [...group.terminalIds],
    amounts: [...group.amounts],
    status: group.statuses.size === 1 ? [...group.statuses][0] : group.statuses.size ? 'STATUS CONFLICT' : 'UNKNOWN',
    terminalId: group.terminalIds.size === 1 ? [...group.terminalIds][0] : '',
    amount: group.amounts.size === 1 ? [...group.amounts][0] : null,
  }));
}

function classifyToken(token, requestIdRows, rrnRows, matchedRows) {
  const debitRows = matchedRows.filter(row => Number(row.debit) > 0).length;
  const creditRows = matchedRows.filter(row => Number(row.credit) > 0).length;
  const status = token.status;

  if (status === 'STATUS CONFLICT') {
    return 'Manual review: duplicate Report 1 rows have conflicting statuses.';
  }
  if (status === 'PAID') {
    if (matchedRows.length === 1) {
      return 'Possible ATM credit missing: one unique statement row matched. Verify against the ATM account statement.';
    }
    if (matchedRows.length === 2 && debitRows > 0 && creditRows > 0) {
      return 'Likely ATM credit received: a debit/credit pair matched. Verify against the ATM account statement.';
    }
    if (!matchedRows.length) {
      return 'No Customer Statement match by Request ID or RRN; manual review.';
    }
    return 'Manual review: multiple or non-paired statement rows matched.';
  }
  if (['PENDING', 'EXPIRED', 'FAILED', 'CANCELLED'].includes(status)) {
    if (requestIdRows.length === 1) {
      return 'Possible reversal missing: one Request ID occurrence found. Verify whether the customer received the reversal.';
    }
    if (requestIdRows.length === 2 && debitRows > 0 && creditRows > 0) {
      return 'Likely reversal posted: a debit/credit pair matched. Verify against the ATM account statement.';
    }
    if (!requestIdRows.length) {
      return 'No Request ID occurrence in Customer Statement; reversal status cannot be inferred.';
    }
    return 'Manual review: Request ID has multiple or non-paired statement rows.';
  }
  return 'Manual review: status is not covered by the reconciliation rules.';
}

export function reconcileTokens(reportRows, statementRows) {
  const tokens = groupTokens(reportRows);
  const analyses = tokens.map(token => {
    const requestIdRows = token.requestId
      ? statementRows.filter(row => containsExactIdentifier(row.description, token.requestId))
      : [];
    const rrnRows = token.rrns.length
      ? statementRows.filter(row => token.rrns.some(rrn => rowHasRrn(row, rrn)))
      : [];
    const matchedByRow = new Map();
    for (const row of requestIdRows) {
      matchedByRow.set(row.statementRow, { ...row, matchKeys: ['Request Id'] });
    }
    for (const row of rrnRows) {
      const previous = matchedByRow.get(row.statementRow);
      if (previous) {
        if (!previous.matchKeys.includes('RRN')) previous.matchKeys.push('RRN');
      } else {
        matchedByRow.set(row.statementRow, { ...row, matchKeys: ['RRN'] });
      }
    }
    const matchedRows = [...matchedByRow.values()].sort((a, b) => a.statementRow - b.statementRow);
    const debitRows = matchedRows.filter(row => Number(row.debit) > 0).length;
    const creditRows = matchedRows.filter(row => Number(row.credit) > 0).length;
    return {
      ...token,
      requestIdMatchCount: requestIdRows.length,
      rrnMatchCount: rrnRows.length,
      uniqueStatementMatchCount: matchedRows.length,
      debitRows,
      creditRows,
      matchedRows,
      interpretation: classifyToken(token, requestIdRows, rrnRows, matchedRows),
    };
  });

  const statementLinks = new Map();
  for (const analysis of analyses) {
    for (const row of analysis.matchedRows) {
      let link = statementLinks.get(row.statementRow);
      if (!link) {
        link = { requestIds: new Set(), statuses: new Set(), matchKeys: new Set() };
        statementLinks.set(row.statementRow, link);
      }
      if (analysis.requestId) link.requestIds.add(analysis.requestId);
      if (analysis.status) link.statuses.add(analysis.status);
      row.matchKeys.forEach(key => link.matchKeys.add(key));
    }
  }

  return { analyses, statementLinks };
}

export function summarizeReconciliation(analyses, statementRowCount) {
  const byStatus = {};
  const byInterpretation = {};
  const requestIdCounts = {};
  const rrnCounts = {};
  const uniqueMatchCounts = {};
  let paidSingleMatch = 0;
  let paidDebitCreditPair = 0;
  let nonPaidSingleRequestId = 0;

  for (const item of analyses) {
    byStatus[item.status] = (byStatus[item.status] ?? 0) + 1;
    byInterpretation[item.interpretation] = (byInterpretation[item.interpretation] ?? 0) + 1;
    requestIdCounts[item.requestIdMatchCount] = (requestIdCounts[item.requestIdMatchCount] ?? 0) + 1;
    rrnCounts[item.rrnMatchCount] = (rrnCounts[item.rrnMatchCount] ?? 0) + 1;
    uniqueMatchCounts[item.uniqueStatementMatchCount] = (uniqueMatchCounts[item.uniqueStatementMatchCount] ?? 0) + 1;
    if (item.status === 'PAID' && item.uniqueStatementMatchCount === 1) paidSingleMatch++;
    if (item.status === 'PAID' && item.uniqueStatementMatchCount === 2 && item.debitRows && item.creditRows) {
      paidDebitCreditPair++;
    }
    if (['PENDING', 'EXPIRED', 'FAILED', 'CANCELLED'].includes(item.status) && item.requestIdMatchCount === 1) {
      nonPaidSingleRequestId++;
    }
  }

  return {
    statementRows: statementRowCount,
    tokenCount: analyses.length,
    byStatus,
    byInterpretation,
    requestIdCounts,
    rrnCounts,
    uniqueMatchCounts,
    paidSingleMatch,
    paidDebitCreditPair,
    nonPaidSingleRequestId,
  };
}
