const { test, expect } = require('@playwright/test');
const { unlockStoreIfNeeded } = require('../utils/storeAccess');
const { clearCart } = require('../utils/cartApi');

const QE_BASE_URL = 'https://qeqastore.myshopify.com';

// Specific product pinned after the first headed discovery run.
const PRODUCT_PATH = '/products/14k-bloom-earrings';
const PRODUCT_NAME = '14k Bloom Earrings';

async function captureStep(page, testInfo, fileName) {
  const screenshotPath = testInfo.outputPath(fileName);
  await page.screenshot({ path: screenshotPath, fullPage: true });
  await testInfo.attach(fileName, {
    path: screenshotPath,
    contentType: 'image/png',
  });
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

// Some text also exists in the hidden cart drawer, so return the first
// matching element that is actually visible on the current page.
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

test.describe('QeQaStore MultiShip storefront', () => {
  test('QE-MS-001: add product and enable shipping to multiple addresses', async (
    { page },
    testInfo,
  ) => {
    // Open the password-protected store and unlock it with the local
    // SHOPIFY_QE_STORE_PASSWORD from .env. The helper never prints it.
    await page.goto('/');
    await unlockStoreIfNeeded(page);

    // Start from an empty cart using the unlocked browser session.
    await clearCart(page.request, QE_BASE_URL);
    await page.goto('/');
    await captureStep(page, testInfo, '01-storefront-unlocked.png');

    await page.goto(PRODUCT_PATH);
    await expect(
      page.getByRole('heading', { name: PRODUCT_NAME }).first(),
    ).toBeVisible();
    await captureStep(page, testInfo, '02-product-page.png');

    const addToCartButton = await firstVisibleLocator([
      page.getByRole('button', { name: /add to cart/i }),
      page.locator('button[name="add"]'),
      page.locator('form[action*="/cart/add"] button[type="submit"]'),
    ]);

    expect(
      addToCartButton,
      'Add to Cart button was not found on the product page',
    ).not.toBeNull();
    await addToCartButton.click();

    // Some themes open a cart drawer; wait briefly, then go directly to
    // the standard cart page. No checkout action is taken.
    await page.waitForTimeout(2000);
    await captureStep(page, testInfo, '03-after-add-to-cart.png');

    await page.goto('/cart');
    await expect(page.getByRole('heading', { name: 'Your cart' })).toBeVisible();
    await expect(page.getByText(PRODUCT_NAME).first()).toBeVisible();
    await expect(
      page.getByRole('spinbutton', {
        name: `Quantity for ${PRODUCT_NAME}`,
      }),
    ).toHaveValue('1');
    await captureStep(page, testInfo, '04-cart-page.png');

    // Real cart-page behaviour discovered in headed runs:
    // - Visible label: "Shipping to multiple addresses."
    // - The same text also exists in the hidden cart drawer.
    // - The switch is a checkbox inside <main> with an id such as
    //   "qe-ms-cf-chk-*"; clicking the visible label enables it and
    //   navigates to the MultiShip recipient-details page.
    const toggleCheckbox = page.locator(
      'main input[type="checkbox"][id^="qe-ms-cf-chk-"]',
    );
    const toggleLabelText = await firstVisibleInstance(
      page.getByText(/Shipping to multiple addresses\./i),
    );

    expect(
      toggleLabelText,
      'Visible shipping-to-multiple-addresses text was not found on the cart page',
    ).not.toBeNull();

    const checkedBefore = await toggleCheckbox
      .first()
      .isChecked()
      .catch(() => false);

    if (!checkedBefore) {
      await toggleLabelText.click();
    }

    await expect(page).toHaveURL(/\/pages\/multi-address-shipping$/);

    await expect(
      page.getByRole('heading', { name: 'Ship to Multiple Addresses' }),
    ).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Add Recipient Details' }),
    ).toBeVisible();
    await expect(
      page.locator('main').getByText(PRODUCT_NAME).first(),
    ).toBeVisible();
    await expect(
      page.getByPlaceholder('Click here to add an address').first(),
    ).toBeVisible();

    // Capture only after the recipient content has actually rendered.
    await captureStep(page, testInfo, '05-multiship-recipient-page.png');

    // Stop here: do not click NEXT, checkout, payment, or place an order.
    // Missing-address validation is deferred to a later test.
  });
});
