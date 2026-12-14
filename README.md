## Qe MultiShip – AI-Assisted Storefront QA Automation

### Overview

This project also includes an AI-assisted QA automation framework for testing the Qe MultiShip Shopify app.

The goal is to verify whether configuration changes made in the Shopify Admin are correctly reflected on the customer-facing storefront.

### Testing Workflow

1. QA manually updates Qe MultiShip settings in Shopify Admin.
2. QA saves the configuration.
3. Test cases and expected results are maintained in Excel and supporting test-data files.
4. Playwright executes automated storefront checks.
5. Test results are evaluated against the expected behavior.
6. Screenshots and reports support defect investigation.

### Technologies

- **OpenCode:** AI coding assistant for generating and maintaining automation scripts.
- **Playwright:** Browser-based UI test automation.
- **JavaScript / Node.js:** Automation framework.
- **Excel:** Test-case management and test data.
- **Git and GitHub:** Version control and repository hosting.

### Qe MultiShip Project Files

```text
playwright/
├── qe-tests/
│   ├── qe-generated-cases.spec.js
│   └── qe-multiship.spec.js
└── utils/
    ├── adminPreview.js
    ├── formVerification.js
    ├── generatedCaseRunner.js
    ├── reportWriter.js
    └── storeAccess.js

test-data/
├── qe-form-config.json
├── qe-multiship-form-test-cases-and-bug-reports.xlsx
└── qe-multiship-generated-test-cases.json

playwright.qe.config.js
```

### Run Qe MultiShip Tests

```bash
npx playwright test --config=playwright.qe.config.js --headed
```

### Testing Scope and Boundaries

- Customer-facing Shopify Storefront (frontend) only.
- Shopify Admin settings are configured and saved manually before test execution.
- Playwright verifies whether the saved Admin configurations are correctly reflected on the storefront.
- Automated testing covers frontend UI elements, behavior, validations, and customer-facing functionality.
- Shopify Admin backend functionality and configuration management are not part of automated testing.
- Real checkout, payment processing, and order placement are excluded.
- Store credentials and passwords are stored locally and excluded from version control.

### Test Execution Status

The framework includes generated test cases and a separate Qe MultiShip test module. Test discovery and successful execution are different: actual pass, fail, skipped, and blocked counts should be taken from completed test runs.

### Project Attribution

This repository was forked from [Dragon-Abyss/shopify-testing](https://github.com/Dragon-Abyss/shopify-testing).

The original CartJS Playwright and Postman testing framework is retained. Qe MultiShip test modules, supporting test data, and AI-assisted QA automation work extend that foundation.
