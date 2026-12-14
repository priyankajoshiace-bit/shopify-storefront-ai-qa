const { chromium, expect } = require('@playwright/test');

const ADMIN_CONFIG_URL =
  'https://admin.shopify.com/store/qeqastore/apps/multi-shipping-2/ecom_apps_n/production/multi-shipping/configuration';
const CDP_ENDPOINT_ENV = 'PLAYWRIGHT_ADMIN_CDP_ENDPOINT';

const MUTATING_BUTTON_PATTERN =
  /save|publish|delete|remove|add another|add other field|uninstall/i;
const SECRET_LIKE_PATTERN = /password|passwd|token|secret|csrf|auth|session|cookie|otp/i;

function assertNotSecretLike(label, fieldName) {
  if (SECRET_LIKE_PATTERN.test(`${label || ''} ${fieldName || ''}`)) {
    throw new Error(
      'Refusing to read or set a secret-like field. Admin login/session fields are manual-only and are never handled by automation.',
    );
  }
}

/**
 * Connect to an already-running Chrome/Chromium browser over CDP.
 *
 * The browser must have been started manually by the QA engineer with
 * --remote-debugging-port and logged in manually. This function never
 * reads cookies, tokens, passwords, or session storage.
 */
async function connectAdminBrowser() {
  const endpoint = process.env[CDP_ENDPOINT_ENV];
  if (!endpoint) {
    throw new Error(
      `${CDP_ENDPOINT_ENV} is not set. Start a dedicated headed Chrome profile with ` +
        '--remote-debugging-port=9222, log in to Shopify manually in that browser, ' +
        `then set ${CDP_ENDPOINT_ENV}=http://localhost:9222 in this terminal and rerun.`,
    );
  }
  return chromium.connectOverCDP(endpoint);
}

async function getAdminPage(context) {
  const pages = context.pages();
  let page =
    pages.find((candidate) =>
      (candidate.url() || '').includes('admin.shopify.com'),
    ) || pages[0];

  if (!page) {
    page = await context.newPage();
  }

  if (!page.url().includes('admin.shopify.com')) {
    await page.goto(ADMIN_CONFIG_URL);
  }

  const currentUrl = page.url();
  if (
    currentUrl.includes('accounts.shopify.com') ||
    currentUrl.includes('/login')
  ) {
    throw new Error(
      'The CDP browser is on a Shopify login page. Log in manually in that browser ' +
        '(including any OTP/passkey step), open the MultiShip Configuration page, then rerun. ' +
        'Automation does not handle Admin credentials.',
    );
  }

  return page;
}

/**
 * Shopify embedded apps usually render inside an iframe. Return the app
 * frame when one is present so locators target the app, otherwise the page.
 */
function getAdminRoot(page) {
  const appFrame = page
    .frames()
    .find(
      (frame) =>
        frame !== page.mainFrame() &&
        /multi-shipping|ecom_apps/.test(frame.url() || ''),
    );
  return appFrame || page;
}

/**
 * Read-only inventory of visible Admin controls. Hidden and secret-like
 * inputs are excluded entirely; form values are capped and secret-like
 * fields are never returned.
 */
async function identifyAdminElements(page) {
  const root = getAdminRoot(page);

  return root.evaluate(() => {
    const clean = (value) =>
      value == null
        ? null
        : String(value).trim().replace(/\s+/g, ' ').slice(0, 200);
    const isVisible = (element) => {
      const rect = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        rect.width > 0 &&
        rect.height > 0 &&
        style.display !== 'none' &&
        style.visibility !== 'hidden'
      );
    };
    const isSecretLike = (element) =>
      /password|passwd|token|secret|csrf|auth|session|cookie|otp/i.test(
        `${element.getAttribute('type') || ''} ${element.getAttribute('name') || ''} ${
          element.id || ''
        } ${element.getAttribute('aria-label') || ''}`,
      );
    const labelFor = (element) => {
      if (element.getAttribute('aria-label')) {
        return clean(element.getAttribute('aria-label'));
      }
      if (element.labels && element.labels.length) {
        return clean(element.labels[0].innerText);
      }
      const wrappingLabel = element.closest('label');
      if (wrappingLabel) return clean(wrappingLabel.innerText);
      if (element.id) {
        const labelled = document.querySelector(
          `label[for="${CSS.escape(element.id)}"]`,
        );
        if (labelled) return clean(labelled.innerText);
      }
      return clean(element.parentElement?.innerText).slice(0, 200);
    };

    const controls = Array.from(
      document.querySelectorAll(
        'input, select, textarea, [role="switch"], [role="tab"]',
      ),
    )
      .filter((element) => isVisible(element) && !isSecretLike(element))
      .map((element) => ({
        tag: element.tagName,
        type: element.getAttribute('type'),
        role: element.getAttribute('role'),
        name: element.getAttribute('name'),
        id: element.id || null,
        label: labelFor(element),
        placeholder: clean(element.getAttribute('placeholder')),
        checked:
          typeof element.checked === 'boolean' ? element.checked : undefined,
        ariaChecked: element.getAttribute('aria-checked'),
        disabled: element.disabled === true,
        required:
          element.required === true ||
          element.getAttribute('aria-required') === 'true',
        // Configuration values only (labels/names in the app settings).
        // Secret-like controls were filtered out above.
        value:
          element.tagName === 'SELECT'
            ? null
            : element.getAttribute('type') === 'password'
              ? '[not captured]'
              : clean(element.value),
        options:
          element.tagName === 'SELECT'
            ? Array.from(element.options).map((option) => ({
                text: clean(option.text),
                value: clean(option.value),
                selected: option.selected,
              }))
            : undefined,
      }));

    const buttons = Array.from(
      document.querySelectorAll('button, [role="tab"], a[href]'),
    )
      .filter(isVisible)
      .map((element) => ({
        tag: element.tagName,
        text: clean(
          element.getAttribute('aria-label') ||
            element.innerText ||
            element.textContent,
        ),
        type: element.getAttribute('type'),
        role: element.getAttribute('role'),
        href: element.getAttribute('href'),
        disabled: element.disabled === true,
      }))
      .filter((button) => button.text)
      .slice(0, 120);

    return {
      url: location.href,
      title: document.title,
      headings: Array.from(document.querySelectorAll('h1, h2, h3'))
        .filter(isVisible)
        .map((element) => clean(element.innerText || element.textContent)),
      controls,
      buttons,
    };
  });
}

async function fillByLabel(root, label, value) {
  assertNotSecretLike(label);
  await root.getByLabel(label, { exact: false }).first().fill(value);
}

async function selectByLabel(root, label, option) {
  assertNotSecretLike(label);
  const locator = root.getByLabel(label, { exact: false }).first();
  try {
    await locator.selectOption({ label: option });
  } catch {
    await locator.selectOption(option);
  }
}

async function chooseRadioByLabel(root, label) {
  assertNotSecretLike(label);
  await root
    .getByRole('radio', { name: label })
    .first()
    .check({ timeout: 10000 });
}

async function setCheckboxByLabel(root, label, checked) {
  assertNotSecretLike(label);
  const locator = root
    .getByRole('checkbox', { name: label })
    .first();
  if (checked) {
    await locator.check({ timeout: 10000 });
  } else {
    await locator.uncheck({ timeout: 10000 });
  }
}

/**
 * Click an Admin button by accessible name. Mutating buttons require an
 * explicit allowMutation flag from the calling test case.
 */
async function clickAdminButton(root, name, { allowMutation = false } = {}) {
  if (MUTATING_BUTTON_PATTERN.test(name) && !allowMutation) {
    throw new Error(
      `Refusing to click mutating button "${name}" without allowMutation=true for an approved test case.`,
    );
  }
  await root.getByRole('button', { name }).first().click({ timeout: 10000 });
}

async function captureStep(page, testInfo, fileName) {
  const screenshotPath = testInfo.outputPath(fileName);
  await page.screenshot({ path: screenshotPath, fullPage: true });
  await testInfo.attach(fileName, {
    path: screenshotPath,
    contentType: 'image/png',
  });
}

async function firstVisibleInstance(locator) {
  const count = await locator.count();
  for (let i = 0; i < count; i += 1) {
    const candidate = locator.nth(i);
    if (await candidate.isVisible()) {
      return candidate;
    }
  }
  return null;
}

/**
 * Generic storefront field assertions used by Admin-to-Storefront cases.
 * Locators prefer accessible label/placeholder; computed-style checks are
 * resolved through the element handle so no fixed waits are needed.
 */
async function assertStorefrontField(page, expectation) {
  const {
    label,
    text,
    placeholder,
    color,
    fontSize,
    visible = true,
  } = expectation;

  const field =
    (await firstVisibleInstance(page.getByLabel(label, { exact: false }))) ||
    page.getByPlaceholder(placeholder || label).first();

  if (visible) {
    await expect(field).toBeVisible({ timeout: 10000 });
  } else {
    await expect(field).toBeHidden({ timeout: 10000 });
    return;
  }

  if (text) {
    await expect(field).toHaveText(text, { timeout: 10000 });
  }
  if (placeholder) {
    await expect(field).toHaveAttribute('placeholder', placeholder, {
      timeout: 10000,
    });
  }
  if (color || fontSize) {
    const styles = await field.evaluate((element) => {
      const computed = getComputedStyle(element);
      return { color: computed.color, fontSize: computed.fontSize };
    });
    if (color) expect(styles.color).toBe(color);
    if (fontSize) expect(styles.fontSize).toBe(fontSize);
  }
}

module.exports = {
  ADMIN_CONFIG_URL,
  CDP_ENDPOINT_ENV,
  connectAdminBrowser,
  getAdminPage,
  getAdminRoot,
  identifyAdminElements,
  fillByLabel,
  selectByLabel,
  chooseRadioByLabel,
  setCheckboxByLabel,
  clickAdminButton,
  captureStep,
  firstVisibleInstance,
  assertStorefrontField,
};
