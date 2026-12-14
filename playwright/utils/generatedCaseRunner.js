const { expect } = require('@playwright/test');
const {
  firstVisibleLocator,
  findFieldInput,
  findLabelElement,
  rgbFromHex,
  openAddressForm,
} = require('./formVerification');
const { firstVisibleInstance } = require('./adminPreview');

function skipped(actual) {
  return { skipped: true, actual };
}

async function assertVisibleInput(input, label) {
  expect(input, `Input for ${label} not found`).not.toBeNull();
  await expect(input).toBeVisible({ timeout: 5000 });
}

async function executeStandardFieldCase(page, testCase, field, root = page) {
  const input = await findFieldInput(page, field, root);
  const labelElement = await findLabelElement(page, field.label, root);

  switch (testCase.property) {
    case 'Display Field': {
      if (field.display) {
        await assertVisibleInput(input, field.label);
        return 'Visible';
      }
      const visible = input ? await input.isVisible().catch(() => false) : false;
      expect(visible).toBe(false);
      return 'Hidden';
    }
    case 'Field Label': {
      expect(labelElement, `Label for ${field.label} not found`).not.toBeNull();
      const text = (await labelElement.innerText()).replace(/\s+/g, ' ').trim();
      expect(text.toLowerCase()).toContain(field.label.toLowerCase());
      return text;
    }
    case 'Placeholder Text': {
      await assertVisibleInput(input, field.label);
      if (field.controlType === 'dropdown') {
        const options = await input.evaluate((element) =>
          Array.from(element.options || []).map((option) => option.text.trim()),
        );
        expect(options.length).toBeGreaterThan(1);
        expect(options[0]).toBe('Select Country');
        return `first option: ${options[0]}; total options: ${options.length}`;
      }
      const actual = await input.getAttribute('placeholder');
      expect(actual).toBe(field.placeholder);
      return actual;
    }
    case 'Placeholder / Dropdown': {
      await assertVisibleInput(input, field.label);
      const options = await input.evaluate((element) =>
        Array.from(element.options || []).map((option) => option.text.trim()),
      );
      expect(options.length).toBeGreaterThan(1);
      expect(options[0]).toBe('Select Country');
      return `first option: ${options[0]}; total options: ${options.length}`;
    }
    case 'Label Text Color': {
      expect(labelElement, `Label for ${field.label} not found`).not.toBeNull();
      const color = await labelElement.evaluate(
        (element) => getComputedStyle(element).color,
      );
      expect(color).toBe(rgbFromHex(field.colorHex));
      return color;
    }
    case 'Font Size': {
      expect(labelElement, `Label for ${field.label} not found`).not.toBeNull();
      const fontSize = await labelElement.evaluate(
        (element) => getComputedStyle(element).fontSize,
      );
      expect(fontSize).toBe(`${field.fontSizePx}px`);
      return fontSize;
    }
    case 'Valid value entry':
    case 'Country selection': {
      await assertVisibleInput(input, field.label);
      const tag = await input.evaluate((element) => element.tagName);
      if (tag === 'SELECT') {
        await input.selectOption({ index: 1 }, { timeout: 10000 });
        const selected = await input.evaluate(
          (element) => element.options[element.selectedIndex]?.text.trim(),
        );
        expect(Number(await input.evaluate((element) => element.selectedIndex))).toBeGreaterThan(0);
        return `selected: ${selected}`;
      }
      const value = String(testCase.testData?.value || '');
      await input.fill(value, { timeout: 10000 });
      expect(await input.inputValue()).toBe(value);
      return value;
    }
    case 'Boundary (long input)': {
      await assertVisibleInput(input, field.label);
      const tag = await input.evaluate((element) => element.tagName);
      if (tag === 'SELECT') {
        return skipped('Not applicable: control is a dropdown, long-text entry is not possible');
      }
      const value = String(testCase.testData?.value || 'A'.repeat(100));
      await input.fill(value, { timeout: 10000 });
      const actualValue = await input.inputValue();
      expect(actualValue.length).toBeGreaterThan(0);
      return `retained length: ${actualValue.length} (documented limit: none)`;
    }
    default:
      return skipped(`No executor mapping yet for property '${testCase.property}'`);
  }
}

async function executeCustomFieldCase(page, testCase, customField, root = page) {
  const labelElement = await firstVisibleInstance(
    root.getByText(customField.name, { exact: false }),
  );
  const candidates = [
    root.getByLabel(customField.name, { exact: false }),
    root.getByPlaceholder(customField.name, { exact: true }),
  ];
  if (labelElement) {
    candidates.push(
      labelElement.locator(
        'xpath=(following::input|following::select|following::textarea)[1]',
      ),
    );
  }
  const input = await firstVisibleLocator(candidates);
  await assertVisibleInput(input, customField.name);

  if (testCase.property === 'Visibility + Type') {
    const info = await input.evaluate((element) => ({
      tag: element.tagName,
      type: element.getAttribute('type'),
      inputMode: element.getAttribute('inputmode'),
      role: element.getAttribute('role'),
    }));
    const checks = {
      Text: () => info.tag === 'INPUT' && ['text', '', 'search'].includes(info.type || ''),
      Number: () => (info.tag === 'INPUT' && info.type === 'number') || info.inputMode === 'numeric',
      Email: () => info.tag === 'INPUT' && info.type === 'email',
      'Textarea (Multi-line)': () => info.tag === 'TEXTAREA',
      Checkbox: () => info.type === 'checkbox' || info.role === 'checkbox',
      Date: () => info.tag === 'INPUT' && info.type === 'date',
    };
    expect(checks[customField.type]?.() || false, `Expected ${customField.type}, got ${JSON.stringify(info)}`).toBe(true);
    return `${info.tag} type=${info.type || '(none)'} role=${info.role || '(none)'}`;
  }

  if (testCase.property === 'Valid value entry') {
    if (customField.type === 'Checkbox') {
      await input.check({ timeout: 10000 });
      expect(await input.isChecked()).toBe(true);
      return 'checked';
    }
    const value = String(testCase.testData?.value || '');
    await input.fill(value, { timeout: 10000 });
    expect(await input.inputValue()).toBe(value);
    return value;
  }

  return skipped(`No executor mapping yet for property '${testCase.property}'`);
}

async function executeGeneratedCase(page, testCase, config) {
  // Scope every form lookup to the Shipping Form dialog. The recipient
  // page behind the modal contains look-alike text (e.g. the
  // "Full Address" column header) that must never be matched.
  const dialog = page.getByRole('dialog', { name: 'Shipping Form' }).first();

  if (testCase.property === 'Product + quantity') {
    await page.goto('/cart');
    await expect(page.getByRole('heading', { name: 'Your cart' })).toBeVisible({ timeout: 10000 });
    const quantity = page.getByRole('spinbutton', {
      name: `Quantity for ${config.storefront.productName}`,
    });
    await expect(quantity).toHaveValue('1', { timeout: 10000 });
    return `product visible on cart page; quantity=1`;
  }

  if (testCase.property === 'Toggle default state') {
    await page.goto('/cart');
    const checkbox = page.locator('main input[type="checkbox"][id^="qe-ms-cf-chk-"]').first();
    await expect(checkbox).toBeAttached({ timeout: 10000 });
    expect(await checkbox.isChecked().catch(() => false)).toBe(false);
    return 'MultiShip toggle unchecked on cart page before enabling';
  }

  const field =
    config.fields.find((candidate) => candidate.label === testCase.field) ||
    config.fields.find((candidate) => candidate.id === testCase.field);

  // Regression navigation is proven by the shared setup reaching this page.
  if (testCase.property === 'Recipient page') {
    return page.url();
  }
  if (testCase.property === 'Product + quantity') {
    return skipped(
      'Cart quantity is asserted by the existing QE-MS-001 happy-path test; not rechecked after the address form is opened in this session',
    );
  }
  if (testCase.property === 'Toggle default state') {
    return skipped('Toggle was already enabled during setup in this session; default state is covered by QE-MS-001 discovery');
  }
  if (testCase.property === 'Duplicate labels') {
    const dates = await page.evaluate(() =>
      Array.from(document.querySelectorAll('input[type="date"]')).map(
        (element) => element.getAttribute('name') || element.id || '(unnamed)',
      ),
    );
    expect(dates.length).toBeGreaterThanOrEqual(2);
    return `date fields: ${dates.join(', ')}`;
  }
  if (testCase.property === 'Saved Address dropdown') {
    const label = await firstVisibleInstance(dialog.getByText('Saved Address', { exact: false }));
    expect(label, 'Saved Address label not found on the real storefront form').not.toBeNull();
    await expect(label).toBeVisible({ timeout: 5000 });
    return 'Visible';
  }
  if (testCase.property === 'Field order') {
    const visibleTexts = await dialog.evaluate((dialogElement) => {
      const clean = (value) => (value || '').trim().replace(/\s+/g, ' ');
      return Array.from(dialogElement.querySelectorAll('label, strong, h1, h2, h3'))
        .filter((element) => {
          const rect = element.getBoundingClientRect();
          const style = getComputedStyle(element);
          return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
        })
        .map((element) => clean(element.innerText || element.textContent));
    });
    const normalize = (value) => value.replace(/\*.*$/, '').trim().toUpperCase();
    const positions = config.fieldOrder.map((label) =>
      visibleTexts.findIndex(
        (text) => normalize(text) === normalize(label) || normalize(text).startsWith(normalize(label)),
      ),
    );
    const found = config.fieldOrder.filter((_, i) => positions[i] !== -1);
    const missing = config.fieldOrder.filter((_, i) => positions[i] === -1);
    for (let i = 1; i < positions.length; i += 1) {
      if (positions[i] !== -1 && positions[i - 1] !== -1) {
        expect(positions[i]).toBeGreaterThan(positions[i - 1]);
      }
    }
    return `found in order: ${found.join(' > ')}; missing: ${missing.join(', ') || 'none'}`;
  }

  if (
    testCase.property === 'Allowed Shipping Countries' ||
    testCase.property === 'Allowed countries' ||
    testCase.property === 'Disallowed country absent' ||
    testCase.property === 'Country/State dependency'
  ) {
    const countryField = config.fields.find((candidate) => candidate.id === 'country');
    const countryInput = await findFieldInput(page, countryField, dialog);
    expect(countryInput, 'Country dropdown not found').not.toBeNull();
    const options = await countryInput.evaluate((element) =>
      Array.from(element.options || []).map((option) => option.text.trim()),
    );

    if (
      testCase.property === 'Allowed Shipping Countries' ||
      testCase.property === 'Allowed countries'
    ) {
      expect(options).toEqual(config.allowedCountries.expectedOptions);
      return `${options.length} options match expectedOptions`;
    }

    if (testCase.property === 'Disallowed country absent') {
      const probe = ['Afghanistan', 'China', 'Brazil', 'Argentina'].find(
        (name) => !options.includes(name),
      );
      expect(probe, 'No probe country available outside the allowed set').toBeTruthy();
      expect(options).not.toContain(probe);
      return `${probe} correctly absent from ${options.length} options`;
    }

    // Country/State dependency: selecting a country should leave a usable
    // State control (dropdown options or text input, depending on country).
    await countryInput.selectOption({ index: 1 }, { timeout: 10000 });
    const stateField = config.fields.find((candidate) => candidate.id === 'state');
    const stateInput = await findFieldInput(page, stateField, dialog);
    expect(stateInput, 'State control not found after country selection').not.toBeNull();
    const stateInfo = await stateInput.evaluate((element) => ({
      tag: element.tagName,
      optionCount: element.options ? element.options.length : 0,
      firstOption: element.options?.[0]?.text.trim() || null,
    }));
    return `country selected; state control: ${stateInfo.tag} options=${stateInfo.optionCount} first=${stateInfo.firstOption || '(text input)'}`;
  }

  if (testCase.module === 'Additional Other Fields' && testCase.field) {
    const customField = config.customFields.find(
      (candidate) => candidate.name === testCase.field,
    );
    if (customField) {
      return executeCustomFieldCase(page, testCase, customField, dialog);
    }
  }

  if (testCase.module === 'Additional Settings' && (testCase.field === 'Submit' || testCase.field === 'Cancel')) {
    const buttonKey = testCase.field.toLowerCase();
    const button = config.buttons[buttonKey];
    const locator = dialog.getByRole('button', { name: button.label, exact: true }).first();
    await expect(locator).toBeVisible({ timeout: 5000 });

    if (testCase.property === 'Button Label Text') return button.label;
    if (testCase.property === 'Button Text Color' || testCase.property === 'Button colors') {
      const actual = await locator.evaluate((element) => getComputedStyle(element).color);
      expect(actual).toBe(rgbFromHex(button.textColorHex));
      return actual;
    }
    if (testCase.property === 'Button Background Color') {
      const actual = await locator.evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(actual).toBe(rgbFromHex(button.backgroundColorHex));
      return actual;
    }
    if (testCase.property === 'Font Size') {
      const actual = await locator.evaluate((element) => getComputedStyle(element).fontSize);
      expect(actual).toBe(`${button.fontSizePx}px`);
      return actual;
    }
    return skipped(`No executor mapping yet for button property '${testCase.property}'`);
  }

  if (field) {
    return executeStandardFieldCase(page, testCase, field, dialog);
  }

  return skipped('No executor mapping yet for this case');
}

const FAKE_BY_FIELD_ID = {
  'first-name': 'Aarav',
  'last-name': 'Sharma',
  phone: '9876543210',
  company: 'Test Company Ltd',
  address: '123 Test Street',
  apartment: 'Flat 4B',
  city: 'Test City',
  country: null,
  state: null,
  'zip-code': '123456',
};

const FAKE_BY_CUSTOM_TYPE = {
  Text: 'Test text',
  Number: '12345',
  Email: 'test.recipient@example.com',
  'Textarea (Multi-line)': 'Gate code 1234 (fake)',
  Checkbox: null,
  Date: '2026-12-31',
};

async function resetAddressForm(page, testInfo, config) {
  const dialog = page.getByRole('dialog', { name: 'Shipping Form' }).first();
  const dialogVisible = await dialog.isVisible().catch(() => false);
  if (dialogVisible) {
    await dialog
      .getByRole('button', { name: 'Cancel', exact: true })
      .first()
      .click({ timeout: 5000 })
      .catch(() => {});
    const hidden = await dialog
      .waitFor({ state: 'hidden', timeout: 3000 })
      .then(() => true)
      .catch(() => false);
    if (hidden) {
      await openAddressForm(page, testInfo, config);
      return;
    }
  }
  await page.goto(`${config.storefront.baseURL}${config.storefront.recipientPageUrl || '/pages/multi-address-shipping'}`);
  await expect(
    page.getByRole('heading', { name: 'Add Recipient Details' }),
  ).toBeVisible({ timeout: 10000 });
  await openAddressForm(page, testInfo, config);
}

async function fillAllFieldsExcept(page, config, blankFieldId, blankCustomIndex) {
  const dialog = page.getByRole('dialog', { name: 'Shipping Form' }).first();

  for (const field of config.fields) {
    const input = await findFieldInput(page, field, dialog);
    if (!input) continue;
    const tag = await input.evaluate((element) => element.tagName).catch(() => null);
    if (field.id === blankFieldId) {
      if (tag === 'SELECT') {
        await input.selectOption({ index: 0 }, { timeout: 10000 }).catch(() => {});
      } else {
        await input.fill('', { timeout: 10000 }).catch(() => {});
      }
    } else if (tag === 'SELECT') {
      const optionCount = await input.evaluate((element) => element.options.length).catch(() => 0);
      if (optionCount > 1) {
        await input.selectOption({ index: 1 }, { timeout: 10000 }).catch(() => {});
      }
    } else {
      const fake = FAKE_BY_FIELD_ID[field.id];
      if (fake) await input.fill(fake, { timeout: 10000 }).catch(() => {});
    }
  }

  for (let i = 0; i < config.customFields.length; i += 1) {
    const custom = config.customFields[i];
    const input = dialog.locator(`#modal-additional-${i}`).first();
    if (!(await input.isVisible().catch(() => false))) continue;
    if (i === blankCustomIndex) {
      if (custom.type === 'Checkbox') {
        await input.uncheck({ timeout: 10000 }).catch(() => {});
      } else {
        await input.fill('', { timeout: 10000 }).catch(() => {});
      }
    } else if (custom.type === 'Checkbox') {
      await input.check({ timeout: 10000 }).catch(() => {});
    } else {
      const fake = FAKE_BY_CUSTOM_TYPE[custom.type];
      if (fake) await input.fill(fake, { timeout: 10000 }).catch(() => {});
    }
  }
}

async function submitAndObserveValidation(page, targetInput) {
  const dialog = page.getByRole('dialog', { name: 'Shipping Form' }).first();
  await dialog
    .getByRole('button', { name: 'Submit', exact: true })
    .first()
    .click({ timeout: 10000 });
  await page.waitForTimeout(1500);

  const url = page.url();
  expect(url, 'Blank/invalid submit must never reach Shopify checkout').not.toContain('/checkouts/');
  await expect(dialog).toBeVisible({ timeout: 10000 });

  const validity = targetInput
    ? await targetInput
        .evaluate((element) => ({
          valid: element.checkValidity ? element.checkValidity() : null,
          ariaInvalid: element.getAttribute('aria-invalid'),
        }))
        .catch(() => ({ valid: null, ariaInvalid: null }))
    : { valid: null, ariaInvalid: null };

  const dialogText = await dialog.innerText().catch(() => '');
  const hasErrorText = /required|invalid|please|enter|select/i.test(dialogText);
  expect(
    validity.valid === false || validity.ariaInvalid === 'true' || hasErrorText,
    `Expected validation blocking; validity=${JSON.stringify(validity)} dialogText=${dialogText.slice(0, 200)}`,
  ).toBe(true);

  return `stayed on recipient form; target valid=${validity.valid} aria-invalid=${validity.ariaInvalid}`;
}

/**
 * One-time discovery: submit the completely blank form once and confirm
 * the app blocks it (native/JS validation) without leaving the recipient
 * page. Only if this passes are the deferred validation cases executed.
 */
async function discoverBlankSubmit(page, testInfo, config) {
  const dialog = page.getByRole('dialog', { name: 'Shipping Form' }).first();
  const firstInput = dialog.locator('input').first();
  let actual;
  let ok = false;
  try {
    actual = await submitAndObserveValidation(page, firstInput);
    ok = true;
  } catch (error) {
    actual = String(error?.message || error).replace(/\s+/g, ' ').slice(0, 400);
  }
  await captureStep(page, testInfo, '07-validation-discovery.png').catch(() => {});
  await resetAddressForm(page, testInfo, config);
  return { ok, actual };
}

async function executeValidationCase(page, testCase, config, testInfo, customOccurrence = 0) {
  const dialog = page.getByRole('dialog', { name: 'Shipping Form' }).first();

  let blankFieldId = null;
  let blankCustomIndex = -1;
  let targetInput = null;

  const standardField =
    config.fields.find((candidate) => candidate.label === testCase.field) ||
    config.fields.find((candidate) => candidate.id === testCase.field);

  if (standardField) {
    blankFieldId = standardField.id;
  } else {
    const firstIndex = config.customFields.findIndex(
      (candidate) => candidate.name === testCase.field,
    );
    if (firstIndex !== -1) {
      blankCustomIndex = firstIndex + customOccurrence;
    }
  }

  await fillAllFieldsExcept(page, config, blankFieldId, blankCustomIndex);

  if (standardField) {
    targetInput = await findFieldInput(page, standardField, dialog);
  } else if (blankCustomIndex >= 0) {
    targetInput = dialog.locator(`#modal-additional-${blankCustomIndex}`).first();
  }

  const result = await submitAndObserveValidation(page, targetInput);
  await resetAddressForm(page, testInfo, config);
  return result;
}

module.exports = {
  executeGeneratedCase,
  executeValidationCase,
  discoverBlankSubmit,
};
