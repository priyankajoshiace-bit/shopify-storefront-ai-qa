const { expect } = require('@playwright/test');
const { unlockStoreIfNeeded } = require('./storeAccess');
const { clearCart } = require('./cartApi');
const {
  captureStep,
  firstVisibleInstance,
} = require('./adminPreview');

function rgbFromHex(hex) {
  const value = hex.replace('#', '');
  return `rgb(${parseInt(value.slice(0, 2), 16)}, ${parseInt(
    value.slice(2, 4),
    16,
  )}, ${parseInt(value.slice(4, 6), 16)})`;
}

function sanitize(value) {
  return String(value).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function cleanMessage(error) {
  return String(error?.message || error)
    .replace(/\s+/g, ' ')
    .slice(0, 400);
}

async function firstVisibleLocator(locators, timeout = 3000) {
  const results = await Promise.allSettled(
    locators.map((locator) =>
      locator.first().waitFor({ state: 'visible', timeout }),
    ),
  );
  const index = results.findIndex((result) => result.status === 'fulfilled');
  return index === -1 ? null : locators[index].first();
}

/**
 * Run one check, record PASS/FAIL with expected vs actual, and capture a
 * named failure screenshot. Never throws: the caller decides the final
 * test outcome from the collected rows.
 */
async function runCheck(page, testInfo, results, meta, fn) {
  let status = 'Pass';
  let actual = '';
  let screenshot = '';

  try {
    actual = (await fn()) || meta.expected;
  } catch (error) {
    status = 'Fail';
    actual = cleanMessage(error);
    screenshot = `${sanitize(meta.caseId)}-failure.png`;
    try {
      await captureStep(page, testInfo, screenshot);
    } catch {
      screenshot = '';
    }
  }

  results.push({
    caseId: meta.caseId,
    field: meta.field,
    property: meta.property,
    expected: meta.expected,
    actual,
    status,
    screenshot,
    bug: status === 'Fail' ? meta.bug || '' : '',
  });

  return status;
}

async function findFieldInput(page, field, root = page) {
  const labelElement = await findLabelElement(page, field.label, root);
  const candidates = [
    root.getByLabel(field.label, { exact: false }),
    root.getByRole(field.controlType === 'dropdown' ? 'combobox' : 'textbox', {
      name: field.label,
    }),
  ];
  if (labelElement) {
    // Real storefront labels are not always <label for> associated; the
    // control is the first input/select/textarea after the label text.
    candidates.push(
      labelElement.locator(
        'xpath=(following::input|following::select|following::textarea)[1]',
      ),
    );
  }
  if (field.placeholder) {
    candidates.push(root.getByPlaceholder(field.placeholder, { exact: true }));
  }
  if (field.previewPlaceholder && field.previewPlaceholder !== field.placeholder) {
    candidates.push(
      root.getByPlaceholder(field.previewPlaceholder, { exact: true }),
    );
  }
  return firstVisibleLocator(candidates);
}

async function findLabelElement(page, label, root = page) {
  return firstVisibleInstance(root.getByText(label, { exact: false }));
}

async function validateField(page, field, testInfo, results) {
  const input = await findFieldInput(page, field);
  const labelElement = await findLabelElement(page, field.label);

  await runCheck(
    page,
    testInfo,
    results,
    {
      caseId: `QE-FORM-${field.id}-display`,
      field: field.label,
      property: 'Display Field',
      expected: field.display ? 'Visible' : 'Hidden',
      bug: field.display ? '' : '',
    },
    async () => {
      if (field.display) {
        expect(input, `Input for ${field.label} not found`).not.toBeNull();
        await expect(input).toBeVisible({ timeout: 5000 });
        return 'Visible';
      }
      const found =
        input && (await input.isVisible().catch(() => false));
      expect(found).toBe(false);
      return 'Hidden';
    },
  );

  await runCheck(
    page,
    testInfo,
    results,
    {
      caseId: `QE-FORM-${field.id}-label`,
      field: field.label,
      property: 'Field Label',
      expected: field.label,
    },
    async () => {
      expect(labelElement, `Label text for ${field.label} not found`).not.toBeNull();
      const text = (await labelElement.innerText()).replace(/\s+/g, ' ').trim();
      // Storefront CSS uppercases labels (e.g. "FIRST NAME1 *").
      expect(text.toLowerCase()).toContain(field.label.toLowerCase());
      return text;
    },
  );

  await runCheck(
    page,
    testInfo,
    results,
    {
      caseId: `QE-FORM-${field.id}-required`,
      field: field.label,
      property: 'Required Field',
      expected: field.required ? 'Required (*)' : 'Optional (no *)',
    },
    async () => {
      expect(labelElement, `Label element for ${field.label} not found`).not.toBeNull();
      const text = (await labelElement.innerText()).replace(/\s+/g, ' ').trim();
      if (field.required) {
        expect(text).toContain('*');
      } else {
        expect(text).not.toContain('*');
      }
      return text;
    },
    );
  if (field.controlType === 'dropdown') {
    await runCheck(
      page,
      testInfo,
      results,
      {
        caseId: `QE-FORM-${field.id}-placeholder`,
        field: field.label,
        property: 'Placeholder / Dropdown',
        expected: 'Select Country',
      },
      async () => {
        expect(input, `Dropdown for ${field.label} not found`).not.toBeNull();
        const options = await input.evaluate((element) =>
          Array.from(element.options || []).map((option) => option.text.trim()),
        );
        expect(options.length).toBeGreaterThan(1);
        expect(options[0]).toBe('Select Country');
        return `first option: ${options[0]}; total options: ${options.length}`;
      },
    );
  } else {
    await runCheck(
      page,
      testInfo,
      results,
      {
        caseId: `QE-FORM-${field.id}-placeholder`,
        field: field.label,
        property: 'Placeholder Text',
        expected: field.placeholder,
      },
      async () => {
        expect(input, `Input for ${field.label} not found`).not.toBeNull();
        const actual = await input.getAttribute('placeholder');
        expect(actual).toBe(field.placeholder);
        return actual;
      },
    );
  }

  await runCheck(
    page,
    testInfo,
    results,
    {
      caseId: `QE-FORM-${field.id}-color`,
      field: field.label,
      property: 'Label Text Color',
      expected: rgbFromHex(field.colorHex),
    },
    async () => {
      expect(labelElement, `Label element for ${field.label} not found`).not.toBeNull();
      const color = await labelElement.evaluate(
        (element) => getComputedStyle(element).color,
      );
      expect(color).toBe(rgbFromHex(field.colorHex));
      return color;
    },
  );

  await runCheck(
    page,
    testInfo,
    results,
    {
      caseId: `QE-FORM-${field.id}-font`,
      field: field.label,
      property: 'Font Size',
      expected: `${field.fontSizePx}px`,
    },
    async () => {
      expect(labelElement, `Label element for ${field.label} not found`).not.toBeNull();
      const fontSize = await labelElement.evaluate(
        (element) => getComputedStyle(element).fontSize,
      );
      expect(fontSize).toBe(`${field.fontSizePx}px`);
      return fontSize;
    },
  );
}

async function validateButton(page, button, buttonKey, testInfo, results) {
  const locator = page
    .getByRole('button', { name: button.label, exact: true })
    .first();

  await runCheck(
    page,
    testInfo,
    results,
    {
      caseId: `QE-FORM-button-${buttonKey}-label`,
      field: button.label,
      property: 'Button Label Text',
      expected: button.label,
    },
    async () => {
      await expect(locator).toBeVisible({ timeout: 5000 });
      await expect(locator).toHaveText(button.label);
      return button.label;
    },
  );

  const styleChecks = [
    ['text', 'color', rgbFromHex(button.textColorHex)],
    ['background', 'backgroundColor', rgbFromHex(button.backgroundColorHex)],
  ];
  for (const [suffix, cssProperty, expected] of styleChecks) {
    await runCheck(
      page,
      testInfo,
      results,
      {
        caseId: `QE-FORM-button-${buttonKey}-${suffix}-color`,
        field: button.label,
        property: suffix === 'text' ? 'Button Text Color' : 'Button Background Color',
        expected,
      },
      async () => {
        const actual = await locator.evaluate(
          (element, property) => getComputedStyle(element)[property],
          cssProperty,
        );
        expect(actual).toBe(expected);
        return actual;
      },
    );
  }

  if (button.fontSizePx != null) {
    await runCheck(
      page,
      testInfo,
      results,
      {
        caseId: `QE-FORM-button-${buttonKey}-font`,
        field: button.label,
        property: 'Font Size',
        expected: `${button.fontSizePx}px`,
      },
      async () => {
        const actual = await locator.evaluate(
          (element) => getComputedStyle(element).fontSize,
        );
        expect(actual).toBe(`${button.fontSizePx}px`);
        return actual;
      },
    );
  }
}

async function validateCustomField(page, customField, index, testInfo, results) {
  const typeChecks = {
    Text: (info) => info.tag === 'INPUT' && ['text', '', 'search'].includes(info.type || ''),
    Number: (info) =>
      (info.tag === 'INPUT' && info.type === 'number') || info.inputMode === 'numeric',
    Email: (info) => info.tag === 'INPUT' && info.type === 'email',
    'Textarea (Multi-line)': (info) => info.tag === 'TEXTAREA',
    Checkbox: (info) => info.type === 'checkbox' || info.role === 'checkbox',
    Date: (info) => info.tag === 'INPUT' && info.type === 'date',
  };

  const customLabel = await firstVisibleInstance(
    page.getByText(customField.name, { exact: false }),
  );
  const input = await firstVisibleLocator([
    page.getByLabel(customField.name, { exact: false }),
    page.getByPlaceholder(customField.name, { exact: true }),
    ...(customLabel
      ? [
          customLabel.locator(
            'xpath=(following::input|following::select|following::textarea)[1]',
          ),
        ]
      : []),
  ]);

  await runCheck(
    page,
    testInfo,
    results,
    {
      caseId: `QE-FORM-custom-${index + 1}-${sanitize(customField.name)}`,
      field: customField.name,
      property: `Visibility + Type (${customField.type})`,
      expected: `${customField.type} field visible`,
    },
    async () => {
      expect(input, `Custom field ${customField.name} not found`).not.toBeNull();
      await expect(input).toBeVisible({ timeout: 5000 });
      const info = await input.evaluate((element) => ({
        tag: element.tagName,
        type: element.getAttribute('type'),
        inputMode: element.getAttribute('inputmode'),
        role: element.getAttribute('role'),
      }));
      const matches = typeChecks[customField.type] || (() => false);
      expect(matches(info), `Expected ${customField.type}, got ${JSON.stringify(info)}`).toBe(true);
      return `${info.tag} type=${info.type || '(none)'} role=${info.role || '(none)'}`;
    },
  );
}

async function validateSavedAddress(page, savedAddress, testInfo, results) {
  await runCheck(
    page,
    testInfo,
    results,
    {
      caseId: 'QE-FORM-saved-address',
      field: savedAddress.label,
      property: 'Visibility + Default Text',
      expected: savedAddress.defaultText,
    },
    async () => {
      const label = await firstVisibleInstance(page.getByText(savedAddress.label, { exact: false }));
      expect(label, 'Saved Address label not found').not.toBeNull();
      const select = await firstVisibleLocator([
        page.getByLabel(savedAddress.label, { exact: false }),
        page.locator('select').filter({ hasText: savedAddress.defaultText }),
      ]);
      expect(select, 'Saved Address dropdown not found').not.toBeNull();
      const selectedText = await select.evaluate((element) => {
        const option = element.options?.[element.selectedIndex];
        return option ? option.text.trim() : '';
      });
      expect(selectedText).toBe(savedAddress.defaultText);
      return selectedText;
    },
  );
}

async function validateFieldOrder(page, expectedOrder, testInfo, results) {
  await runCheck(
    page,
    testInfo,
    results,
    {
      caseId: 'QE-FORM-field-order',
      field: 'Shipping Form',
      property: 'Field Order',
      expected: expectedOrder.join(' > '),
    },
    async () => {
      const visibleTexts = await page.evaluate(() => {
        const clean = (value) => (value || '').trim().replace(/\s+/g, ' ');
        return Array.from(document.querySelectorAll('label, strong, h1, h2, h3'))
          .filter((element) => {
            const rect = element.getBoundingClientRect();
            const style = getComputedStyle(element);
            return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
          })
          .map((element) => clean(element.innerText || element.textContent));
      });

      const normalize = (value) =>
        value.replace(/\*.*$/, '').trim().toUpperCase();
      const positions = expectedOrder.map((label) =>
        visibleTexts.findIndex(
          (text) =>
            normalize(text) === normalize(label) ||
            normalize(text).startsWith(normalize(label)),
        ),
      );
      const actualOrder = expectedOrder.filter((_, i) => positions[i] !== -1);
      for (let i = 1; i < positions.length; i += 1) {
        if (positions[i] !== -1 && positions[i - 1] !== -1) {
          expect(positions[i]).toBeGreaterThan(positions[i - 1]);
        }
      }
      return `found in order: ${actualOrder.join(' > ')}; missing: ${expectedOrder.filter((_, i) => positions[i] === -1).join(', ') || 'none'}`;
    },
  );
}

async function validateCountryOptions(page, config, testInfo, results) {
  const countryField = config.fields.find((field) => field.id === 'country');
  const input = countryField ? await findFieldInput(page, countryField) : null;

  const options = input
    ? await input.evaluate((element) =>
        Array.from(element.options || []).map((option) => option.text.trim()),
      )
    : [];

  await runCheck(
    page,
    testInfo,
    results,
    {
      caseId: 'QE-FORM-country-options',
      field: 'Country',
      property: 'Allowed Shipping Countries',
      expected: config.allowedCountries.expectedOptions
        ? config.allowedCountries.expectedOptions.join(', ')
        : 'Capture allowed set in Admin, then compare exactly',
    },
    async () => {
      expect(input, 'Country dropdown not found').not.toBeNull();
      expect(options[0]).toBe(config.allowedCountries.placeholderOption);
      expect(options.length).toBeGreaterThan(1);
      if (config.allowedCountries.expectedOptions) {
        expect(options).toEqual(config.allowedCountries.expectedOptions);
        return `${options.length} options match allowed set`;
      }
      return `${options.length} options found; allowed-set comparison skipped until expectedOptions is captured`;
    },
  );

  if (!config.allowedCountries.expectedOptions) {
    results.push({
      caseId: 'QE-FORM-country-allowed-set',
      field: 'Country',
      property: 'Allowed Shipping Countries (exact set)',
      expected: 'expectedOptions captured from Admin',
      actual: 'Not captured yet - update test-data/qe-form-config.json allowedCountries.expectedOptions',
      status: 'Skipped',
      screenshot: '',
      bug: '',
    });
  }
}

async function logAddressFormInventory(page) {
  const inventory = await page.evaluate(() => {
    const clean = (value) =>
      value == null ? null : String(value).trim().replace(/\s+/g, ' ').slice(0, 160);
    return Array.from(document.querySelectorAll('input, select, textarea, button'))
      .filter((element) => {
        const rect = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
      })
      .map((element) => ({
        tag: element.tagName,
        type: element.getAttribute('type'),
        name: element.getAttribute('name'),
        id: element.id || null,
        ariaLabel: clean(element.getAttribute('aria-label')),
        placeholder: clean(element.getAttribute('placeholder')),
        text: clean(element.innerText || element.textContent),
        label: clean(
          element.closest('label')?.innerText ||
            (element.id
              ? document.querySelector(`label[for="${CSS.escape(element.id)}"]`)?.innerText
              : null),
        ),
      }))
      .slice(0, 120);
  });
  console.log(`QE_ADDRESS_FORM_INVENTORY=${JSON.stringify(inventory)}`);
  return inventory;
}

/**
 * Proven Qe storefront setup, extracted from qe-multiship.spec.js:
 * unlock -> clear cart -> pinned product -> add -> cart -> toggle -> recipient page.
 */
async function openToRecipientPage(page, testInfo, config) {
  const { baseURL, productPath, productName } = config.storefront;

  await page.goto('/');
  await unlockStoreIfNeeded(page);
  await clearCart(page.request, baseURL);
  await page.goto('/');
  await captureStep(page, testInfo, '01-storefront-unlocked.png');

  await page.goto(productPath);
  await expect(page.getByRole('heading', { name: productName }).first()).toBeVisible();
  await captureStep(page, testInfo, '02-product-page.png');

  const addToCartButton = await firstVisibleLocator([
    page.getByRole('button', { name: /add to cart/i }),
    page.locator('button[name="add"]'),
    page.locator('form[action*="/cart/add"] button[type="submit"]'),
  ]);
  expect(addToCartButton, 'Add to Cart button not found').not.toBeNull();
  await addToCartButton.click();
  await page.waitForTimeout(2000);
  await captureStep(page, testInfo, '03-after-add-to-cart.png');

  await page.goto('/cart');
  await expect(page.getByRole('heading', { name: 'Your cart' })).toBeVisible();

  // The MultiShip app banner renders asynchronously after the cart table.
  // Poll for the visible copy (the hidden cart drawer has the same text)
  // instead of checking visibility only once.
  const toggleTextLocator = page.getByText(/Shipping to multiple addresses\./i);
  let toggleLabelText = null;
  await expect
    .poll(
      async () => {
        toggleLabelText = await firstVisibleInstance(toggleTextLocator);
        return toggleLabelText !== null;
      },
      { timeout: 30000, message: 'Visible MultiShip toggle label did not appear on the cart page' },
    )
    .toBe(true);
  await captureStep(page, testInfo, '04-cart-page.png');

  const toggleCheckbox = page.locator('main input[type="checkbox"][id^="qe-ms-cf-chk-"]');
  const checkedBefore = await toggleCheckbox.first().isChecked().catch(() => false);
  if (!checkedBefore) {
    await toggleLabelText.click();
  }

  await expect(page).toHaveURL(/\/pages\/multi-address-shipping$/);
  await expect(
    page.getByRole('heading', { name: 'Add Recipient Details' }),
  ).toBeVisible();
  await captureStep(page, testInfo, '05-multiship-recipient-page.png');
}

async function openAddressForm(page, testInfo, config) {
  const fullAddress = page
    .getByPlaceholder(config.storefront.fullAddressPlaceholder)
    .first();
  await expect(fullAddress).toBeVisible({ timeout: 10000 });
  await fullAddress.click();

  // Actual storefront modal has no "Saved Address" section (that is only
  // in the Admin Preview); detect the dialog heading instead, waiting for
  // it to appear rather than checking visibility instantly.
  const dialog = page.getByRole('dialog', { name: 'Shipping Form' }).first();
  await expect(dialog).toBeVisible({ timeout: 10000 });
  await captureStep(page, testInfo, '06-address-form.png');
}

module.exports = {
  rgbFromHex,
  sanitize,
  firstVisibleLocator,
  findFieldInput,
  findLabelElement,
  runCheck,
  validateField,
  validateButton,
  validateCustomField,
  validateSavedAddress,
  validateFieldOrder,
  validateCountryOptions,
  logAddressFormInventory,
  openToRecipientPage,
  openAddressForm,
};
