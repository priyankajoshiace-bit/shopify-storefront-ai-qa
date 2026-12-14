const fs = require('fs');
const path = require('path');
const { test, expect, chromium } = require('@playwright/test');

const config = JSON.parse(
  fs.readFileSync(
    path.resolve(__dirname, '../../test-data/qe-form-config.json'),
    'utf8',
  ),
);
const generated = JSON.parse(
  fs.readFileSync(
    path.resolve(
      __dirname,
      '../../test-data/qe-multiship-generated-test-cases.json',
    ),
    'utf8',
  ),
);

const {
  openToRecipientPage,
  openAddressForm,
} = require('../utils/formVerification');
const { captureStep } = require('../utils/adminPreview');
const {
  executeGeneratedCase,
  executeValidationCase,
  discoverBlankSubmit,
} = require('../utils/generatedCaseRunner');
const { writeResults } = require('../utils/reportWriter');

const SETUP_DIR = path.resolve(
  __dirname,
  '../../test-results/qe-generated-setup',
);
const RESULTS_DIR = path.resolve(
  __dirname,
  '../../test-results/qe-generated-results',
);

// Precompute the occurrence index for duplicate-named validation cases
// (e.g. the two TDate custom fields) among validation cases per field.
const validationOccurrenceByCase = new Map();
{
  const counts = new Map();
  for (const testCase of generated.testCases) {
    if (testCase.automationStatus !== 'Deferred - Validation Phase') continue;
    const key = `${testCase.module}|${testCase.field}`;
    const occurrence = counts.get(key) || 0;
    validationOccurrenceByCase.set(testCase.testCaseId, occurrence);
    counts.set(key, occurrence + 1);
  }
}

// NOTE: intentionally not describe.serial() — a failing case must not
// abort the remaining independent cases. Tests in this file still run
// sequentially on one worker (config workers=1), preserving shared-page order.
test.describe('Qe generated cases (per-case Playwright tests)', () => {
  let browser;
  let context;
  let page;
  let setupError = null;
  let validationEnabled = false;
  const results = [];

  const fakeTestInfo = {
    outputPath: (fileName) => path.join(SETUP_DIR, fileName),
    attach: async () => {},
  };

  test.beforeAll(
    async () => {
      browser = await chromium.launch({
        headless: !process.argv.includes('--headed'),
      });
      context = await browser.newContext({
        baseURL: config.storefront.baseURL,
      });
      page = await context.newPage();

      try {
        fs.mkdirSync(SETUP_DIR, { recursive: true });
        await openToRecipientPage(page, fakeTestInfo, config);
        await openAddressForm(page, fakeTestInfo, config);

        if (process.env.QE_ENABLE_VALIDATION === '1') {
          const discovery = await discoverBlankSubmit(
            page,
            fakeTestInfo,
            config,
          );
          validationEnabled = discovery.ok;
          results.push({
            caseId: 'QE-GEN-VAL-DISCOVERY',
            field: 'Shipping Form',
            property: 'Blank submit discovery',
            expected:
              'Blank submit blocked; stays on recipient form; no checkout URL',
            actual: discovery.actual,
            status: discovery.ok ? 'Pass' : 'Fail',
            screenshot: '07-validation-discovery.png',
            bug: discovery.ok
              ? ''
              : 'Blank submit was not blocked as expected; validation cases remain skipped',
          });
        }
      } catch (error) {
        setupError = error;
      }
    },
    { timeout: 300000 },
  );

  test.afterAll(async () => {
    try {
      const { jsonPath, csvPath } = writeResults(results, RESULTS_DIR);
      console.log(`QE_GENERATED_RESULTS_JSON=${jsonPath}`);
      console.log(`QE_GENERATED_RESULTS_CSV=${csvPath}`);
    } finally {
      if (context) await context.close().catch(() => {});
      if (browser) await browser.close().catch(() => {});
    }
  });

  for (const testCase of generated.testCases) {
    test(`${testCase.testCaseId} [${testCase.category}] ${testCase.scenario}`, async (
      {},
      testInfo,
    ) => {
      const isValidation =
        testCase.automationStatus === 'Deferred - Validation Phase';
      const isPlanned = testCase.automationStatus.startsWith('Planned');

      if (setupError && (isPlanned || (isValidation && validationEnabled))) {
        results.push({
          caseId: testCase.testCaseId,
          field: testCase.field || testCase.module,
          property: testCase.property || testCase.category,
          expected: testCase.expectedResult,
          actual: `Setup failed: ${String(setupError?.message || setupError).replace(/\s+/g, ' ').slice(0, 300)}`,
          status: 'Fail',
          screenshot: '',
          bug: 'Shared beforeAll setup failed; see setup screenshots in test-results/qe-generated-setup',
        });
        throw setupError;
      }

      if (!isPlanned && !(isValidation && validationEnabled)) {
        const reason = isValidation
          ? `${testCase.automationStatus} (set QE_ENABLE_VALIDATION=1 after discovery passes to execute)`
          : testCase.automationStatus;
        results.push({
          caseId: testCase.testCaseId,
          field: testCase.field || testCase.module,
          property: testCase.property || testCase.category,
          expected: testCase.expectedResult,
          actual: reason,
          status: 'Skipped',
          screenshot: '',
          bug: '',
        });
        test.skip(true, reason);
        return;
      }

      try {
        const outcome = isValidation
          ? await executeValidationCase(
              page,
              testCase,
              config,
              testInfo,
              validationOccurrenceByCase.get(testCase.testCaseId) || 0,
            )
          : await executeGeneratedCase(page, testCase, config);

        if (outcome?.skipped) {
          results.push({
            caseId: testCase.testCaseId,
            field: testCase.field || testCase.module,
            property: testCase.property || testCase.category,
            expected: testCase.expectedResult,
            actual: outcome.actual,
            status: 'Skipped',
            screenshot: '',
            bug: '',
          });
          test.skip(true, outcome.actual);
          return;
        }

        results.push({
          caseId: testCase.testCaseId,
          field: testCase.field || testCase.module,
          property: testCase.property || testCase.category,
          expected: testCase.expectedResult,
          actual: typeof outcome === 'string' ? outcome : testCase.expectedResult,
          status: 'Pass',
          screenshot: '',
          bug: '',
        });
      } catch (error) {
        const screenshot = `${testCase.testCaseId}-failure.png`;
        let captured = '';
        try {
          await captureStep(page, testInfo, screenshot);
          captured = screenshot;
        } catch {
          captured = '';
        }
        results.push({
          caseId: testCase.testCaseId,
          field: testCase.field || testCase.module,
          property: testCase.property || testCase.category,
          expected: testCase.expectedResult,
          actual: String(error?.message || error).replace(/\s+/g, ' ').slice(0, 400),
          status: 'Fail',
          screenshot: captured,
          bug: '',
        });
        throw error;
      }
    });
  }
});
