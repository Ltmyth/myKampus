'use client';

import React from 'react';

/**
 * Parses markdown pipe tables like:
 * | Col 1 | Col 2 |
 * | --- | --- |
 * | Val 1 | Val 2 |
 */
export function parseMarkdownPipeTable(text) {
  if (!text || typeof text !== 'string') return null;

  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const tableLines = lines.filter((l) => l.startsWith('|') && l.endsWith('|') && l.length > 2);

  if (tableLines.length < 2) return null;

  const headers = tableLines[0]
    .slice(1, -1)
    .split('|')
    .map((c) => c.trim());

  const rows = [];
  for (let i = 1; i < tableLines.length; i++) {
    const rawRow = tableLines[i].slice(1, -1).split('|').map((c) => c.trim());
    // Skip markdown separator line |---|---|
    const isDivider = rawRow.every((c) => /^[-:\s]+$/.test(c));
    if (!isDivider && rawRow.length > 0) {
      rows.push(rawRow);
    }
  }

  if (headers.length === 0 || rows.length === 0) return null;
  return { title: 'Tabular Schedule', headers, rows };
}

export default function QuestionTableViewer({ tableData, rawText = '', title = null }) {
  let effectiveTable = null;

  if (tableData && Array.isArray(tableData.headers) && tableData.headers.length > 0) {
    effectiveTable = tableData;
  } else if (rawText) {
    effectiveTable = parseMarkdownPipeTable(rawText);
  }

  if (!effectiveTable || !Array.isArray(effectiveTable.headers) || effectiveTable.headers.length === 0) {
    return null;
  }

  const displayTitle = title || effectiveTable.title || 'Data Table / Schedule';
  const headers = effectiveTable.headers;
  const rows = effectiveTable.rows || [];

  return (
    <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-xs my-2">
      {displayTitle && (
        <div className="bg-gradient-to-r from-amber-50 to-orange-50 px-4 py-2 border-b border-amber-200/80 flex items-center justify-between">
          <div className="flex items-center space-x-2">
            <span className="text-amber-600 text-sm">📊</span>
            <span className="font-extrabold text-xs text-amber-950 uppercase tracking-wide">
              {displayTitle}
            </span>
          </div>
          <span className="text-[10px] font-bold text-amber-800 bg-amber-200/60 px-2 py-0.5 rounded-full">
            {rows.length} row{rows.length === 1 ? '' : 's'} × {headers.length} col{headers.length === 1 ? '' : 's'}
          </span>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="bg-slate-100 border-b border-slate-200">
              {headers.map((h, hi) => (
                <th
                  key={hi}
                  className="px-3.5 py-2.5 border-r border-slate-200/80 font-extrabold text-slate-800 last:border-r-0 whitespace-nowrap"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.map((r, ri) => (
              <tr key={ri} className={ri % 2 === 0 ? 'bg-white hover:bg-slate-50/80' : 'bg-slate-50/50 hover:bg-slate-50'}>
                {r.map((c, ci) => (
                  <td
                    key={ci}
                    className="px-3.5 py-2 border-r border-slate-100 text-slate-700 font-medium last:border-r-0 whitespace-pre-wrap"
                  >
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

