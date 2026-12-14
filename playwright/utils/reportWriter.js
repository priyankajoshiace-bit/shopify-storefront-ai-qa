const fs = require('fs');
const path = require('path');

const COLUMNS = [
  'caseId',
  'field',
  'property',
  'expected',
  'actual',
  'status',
  'screenshot',
  'bug',
];

function csvEscape(value) {
  const text = value == null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Write machine-readable PASS/FAIL results next to the Playwright test
 * artifacts. The HTML reporter remains the human-facing report; these
 * files are the stable data interface for Excel/bug reporting.
 */
function writeResults(results, outputDir) {
  fs.mkdirSync(outputDir, { recursive: true });

  const jsonPath = path.join(outputDir, 'qe-form-results.json');
  const csvPath = path.join(outputDir, 'qe-form-results.csv');

  fs.writeFileSync(jsonPath, JSON.stringify(results, null, 2), 'utf8');

  const csvLines = [
    COLUMNS.join(','),
    ...results.map((row) =>
      COLUMNS.map((column) => csvEscape(row[column])).join(','),
    ),
  ];
  fs.writeFileSync(csvPath, csvLines.join('\n'), 'utf8');

  return { jsonPath, csvPath };
}

module.exports = { writeResults };
