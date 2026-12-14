const path = require('path');
const { expect } = require('@playwright/test');

// Load the project-root .env file explicitly. Never log the loaded values.
require('dotenv').config({
  path: path.resolve(__dirname, '../../.env'),
  quiet: true,
});

const PASSWORD_ENV_VAR = 'SHOPIFY_QE_STORE_PASSWORD';

async function firstVisibleLocator(locators, timeout = 3000) {
  const results = await Promise.allSettled(
    locators.map((locator) =>
      locator.first().waitFor({ state: 'visible', timeout }),
    ),
  );

  const index = results.findIndex((result) => result.status === 'fulfilled');
  return index === -1 ? null : locators[index].first();
}

async function firstVisibleNow(locators) {
  for (const locator of locators) {
    const count = await locator.count().catch(() => 0);
    for (let i = 0; i < count; i += 1) {
      const candidate = locator.nth(i);
      if (await candidate.isVisible().catch(() => false)) {
        return candidate;
      }
    }
  }
  return null;
}

/**
 * Resolve the password input as soon as any candidate is visible.
 *
 * Verified live DOM: a single visible input with id="password",
 * name="password", type="password" (form POST /password, "Enter" submit).
 * The previous allSettled detection always waited the full timeout for
 * non-matching label/placeholder candidates, losing a race with the
 * password page self-navigating to "/" after ~7.5s (observed in headed
 * diagnostics). Polling resolves immediately when the fast path matches.
 */
async function findPasswordInput(page) {
  const candidates = [
    page.locator('#password'),
    page.locator('input[type="password"]'),
    page.locator('input[name="password"]'),
    page.getByLabel(/password/i),
    page.getByPlaceholder(/password/i),
  ];

  let found = null;
  await expect
    .poll(
      async () => {
        found = await firstVisibleNow(candidates);
        return found !== null;
      },
      {
        timeout: 5000,
        message: 'Waiting for the Shopify storefront password input',
      },
    )
    .toBe(true)
    .catch(() => {
      found = null;
    });

  return found;
}

async function isStorefrontUnlocked(page) {
  if (page.url().includes('/password')) {
    return false;
  }
  try {
    await page
      .getByRole('link', { name: /home|qeqastore/i })
      .first()
      .waitFor({ state: 'visible', timeout: 3000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * Detects the Shopify storefront password page and unlocks the store
 * using SHOPIFY_QE_STORE_PASSWORD from the local environment / .env file.
 *
 * - Returns false without doing anything when no password page is present
 *   (for example, on a public store such as CartJS Dev).
 * - Throws a clear error when the password page is present but the
 *   environment variable is missing or empty.
 * - Never hardcodes, prints, or logs the password.
 * - Returns true after the store has been unlocked.
 */
async function unlockStoreIfNeeded(page) {
  // Already accessible (e.g. the password page auto-redirected to the
  // storefront during goto): continue without touching the password path.
  if (!page.url().includes('/password') && (await isStorefrontUnlocked(page))) {
    return false;
  }

  const messageLocator = page.getByText(
    /this store is password protected|enter store password/i,
  );

  let passwordInput = await findPasswordInput(page);

  if (!passwordInput) {
    const passwordMessage = await firstVisibleLocator([messageLocator], 1000);
    if (!passwordMessage) {
      return false;
    }
    throw new Error(
      'A Shopify password page was detected, but no password input was found. ' +
        'Inspect the page in headed mode and update the selectors in playwright/utils/storeAccess.js.',
    );
  }

  const password = process.env[PASSWORD_ENV_VAR];
  if (!password || password.trim() === '') {
    throw new Error(
      `${PASSWORD_ENV_VAR} is not set. Create a local .env file ` +
        '(copy .env.example to .env) and set the storefront password there. ' +
        'Never hardcode the password in code or tests.',
    );
  }

  try {
    await passwordInput.fill(password, { timeout: 5000 });
  } catch {
    // The password page can self-navigate to "/" mid-fill (observed in
    // headed diagnostics at ~7.5s), detaching the input. Fail fast and
    // recover explicitly instead of hanging until the test timeout.
    if (await isStorefrontUnlocked(page)) {
      return true;
    }
    const freshInput = await findPasswordInput(page);
    if (!freshInput) {
      throw new Error(
        'The Shopify password input disappeared before it could be filled ' +
          '(the password page navigated away). Rerun the test; if this repeats, ' +
          'inspect the password page in headed mode.',
      );
    }
    try {
      await freshInput.fill(password, { timeout: 5000 });
      passwordInput = freshInput;
    } catch {
      throw new Error(
        'The Shopify password input could not be filled within 5 seconds after ' +
          're-resolving it. Rerun the test; if this repeats, inspect the password page in headed mode.',
      );
    }
  }

  const submitButton = await firstVisibleLocator(
    [
      page.getByRole('button', { name: /^enter$/i }),
      page.locator('form button[type="submit"]'),
      page.locator('button[type="submit"]'),
    ],
    3000,
  );

  if (submitButton) {
    await submitButton.click();
  } else {
    await passwordInput.press('Enter');
  }

  try {
    await passwordInput.waitFor({ state: 'hidden', timeout: 10000 });
  } catch {
    throw new Error(
      'The Shopify password page is still visible after submitting the password ' +
        `from ${PASSWORD_ENV_VAR}. Check the value in the local .env file, ` +
        'or update the selectors in playwright/utils/storeAccess.js if the page changed.',
    );
  }

  return true;
}

module.exports = { unlockStoreIfNeeded };
