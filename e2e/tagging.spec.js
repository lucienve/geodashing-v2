/**
 * @fileoverview Private Point Tagging Feature E2E Tests.
 */

const { test, expect } = require('@playwright/test');
const { execFileSync } = require('child_process');
const crypto = require('crypto');

const DB_HOST = process.env.DB_HOST || '127.0.0.1';
const DB_PORT = process.env.DB_PORT || '3306';
const DB_USER = process.env.DB_USER || 'geodashing_test';
const DB_PASS = process.env.DB_PASS || 'geodashing_test_secure_pass';
const DB_NAME = process.env.DB_NAME || 'geodashing_test';

/**
 * Runs a parameterized PHP PDO snippet against the E2E test database.
 * @param {string} phpCode PHP snippet using $pdo.
 * @param {Object<string, string>} extraEnv Additional environment variables.
 * @returns {string} Trimmed stdout output.
 */
function runTestDbPhp(phpCode, extraEnv = {}) {
  const bootstrap = [
    'try {',
    '  $dsn = sprintf(',
    "    'mysql:host=%s;port=%s;dbname=%s;charset=utf8mb4',",
    "    (string) getenv('DB_HOST'),",
    "    (string) getenv('DB_PORT'),",
    "    (string) getenv('DB_NAME')",
    '  );',
    '  $pdo = new PDO(',
    '    $dsn,',
    "    (string) getenv('DB_USER'),",
    "    (string) getenv('DB_PASS'),",
    '    [',
    '      PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,',
    '      PDO::ATTR_EMULATE_PREPARES => false,',
    '    ]',
    '  );',
    phpCode,
    '} catch (Throwable $e) {',
    '  fwrite(STDERR, $e->getMessage() . PHP_EOL);',
    '  exit(1);',
    '}',
  ].join('\n');

  return execFileSync('php', ['-r', bootstrap], {
    encoding: 'utf8',
    env: {
      ...process.env,
      DB_HOST,
      DB_PORT,
      DB_USER,
      DB_PASS,
      DB_NAME,
      ...extraEnv,
    },
  }).trim();
}

/**
 * Creates a verified test user directly in the isolated E2E test database.
 * @param {string} username Unique username.
 * @param {string} password Plaintext password.
 */
function createVerifiedTestUser(username, password) {
  runTestDbPhp(
    [
      "  $username = (string) getenv('TEST_USERNAME');",
      "  $password = (string) getenv('TEST_PASSWORD');",
      '  $hash = password_hash($password, PASSWORD_DEFAULT);',
      '  $stmt = $pdo->prepare(',
      "    'INSERT INTO users (username, email, password_hash, is_verified, subscribe_group, allow_reactions) VALUES (?, ?, ?, TRUE, FALSE, TRUE)'",
      '  );',
      "  $stmt->execute([$username, $username . '@example.com', $hash]);",
    ].join('\n'),
    { TEST_USERNAME: username, TEST_PASSWORD: password },
  );
}

/**
 * Removes a dynamic test user and cascades its private tags.
 * @param {string} username Username to delete.
 */
function deleteTestUser(username) {
  try {
    runTestDbPhp(
      [
        "  $username = (string) getenv('TEST_USERNAME');",
        "  $stmt = $pdo->prepare('DELETE FROM users WHERE username = ?');",
        '  $stmt->execute([$username]);',
      ].join('\n'),
      { TEST_USERNAME: username },
    );
  } catch (err) {
    console.warn(`Failed to delete test user ${username}:`, err.message);
  }
}

/**
 * Logs in via the #login UI and waits for redirect to #home.
 * @param {import('@playwright/test').Page} page Playwright page instance.
 * @param {string} username Account username.
 * @param {string} password Account password.
 * @returns {Promise<void>}
 */
async function loginAs(page, username, password) {
  await page.goto('/#login', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('#view-login')).toBeVisible();
  await page.fill('#login-username', username);
  await page.fill('#login-password', password);
  await Promise.all([
    page.waitForResponse(
      (resp) => resp.url().includes('action=login') && resp.status() === 200,
    ),
    page.click('#btn-submit-login'),
  ]);
  await page.waitForURL('**/#home');
}

/**
 * Waits for any in-flight user tags fetch to settle before mutating tags.
 * @param {import('@playwright/test').Page} page Playwright page instance.
 * @returns {Promise<void>}
 */
async function waitForUserTagsSettled(page) {
  await page.evaluate(async () => {
    if (window.API && window.API._userTagsPromise) {
      await window.API._userTagsPromise;
    }
  });
}

test.describe('Private Point Tagging Feature', () => {
  let activeDpId = 'GD001-AAAA';
  let previewDpId = 'GD002-AAAA';

  test.beforeEach(async ({ context }, testInfo) => {
    if (testInfo.project.name === 'iPhone 12') {
      activeDpId = 'GD001-AAAB';
      previewDpId = 'GD002-AAAB';
    } else if (testInfo.project.name === 'Pixel 7') {
      activeDpId = 'GD001-AAAC';
      previewDpId = 'GD002-AAAC';
    } else {
      activeDpId = 'GD001-AAAA';
      previewDpId = 'GD002-AAAA';
    }

    // Grant analytics consent across pages in this context without an extra page load
    await context.addInitScript(() => {
      window.localStorage.setItem('ga_consent', 'granted');
    });
  });

  test('Tag UI is hidden for unauthenticated guest users', async ({ page }) => {
    await page.goto(`/#dashpoint?id=${activeDpId}`, {
      waitUntil: 'domcontentloaded',
    });
    await expect(page.locator('#dp-id-label')).toHaveText(activeDpId);

    const tagContainer = page.locator('#dp-tag-container');
    await expect(tagContainer).toBeHidden();
  });

  test('Authenticated user can tag an active game dashpoint and see the marker badge', async ({
    page,
  }, testInfo) => {
    const dynamicUser = `Tagger_${Date.now()}_${testInfo.workerIndex}_${testInfo.repeatEachIndex}_${crypto.randomInt(1000)}`;
    const pass = 'TestPass123!';
    createVerifiedTestUser(dynamicUser, pass);

    try {
      await loginAs(page, dynamicUser, pass);

      // Navigate to active game dashpoint
      await page.goto(`/#dashpoint?id=${activeDpId}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(page.locator('#dp-id-label')).toHaveText(activeDpId);

      const tagContainer = page.locator('#dp-tag-container');
      await expect(tagContainer).toBeVisible();
      await waitForUserTagsSettled(page);

      // Select the Google Blue swatch
      const blueSwatch = tagContainer.locator('.swatch-google-blue');
      await expect(blueSwatch).toBeVisible();
      await blueSwatch.click();

      // Verify swatch is selected and has correct accessibility state
      await expect(blueSwatch).toHaveClass(/selected/);
      await expect(blueSwatch).toHaveAttribute('aria-pressed', 'true');

      const tagToast = page.locator('#dp-tag-toast');
      await expect(tagToast).toHaveText('Saved');

      // Clear the tag
      const clearBtn = page.locator('#btn-clear-tag');
      await clearBtn.click();

      await expect(blueSwatch).not.toHaveClass(/selected/);
      await expect(blueSwatch).toHaveAttribute('aria-pressed', 'false');
      await expect(tagToast).toHaveText('Cleared');
    } finally {
      deleteTestUser(dynamicUser);
    }
  });

  test('Tag UI is read-only for historical past games', async ({
    page,
  }, testInfo) => {
    const dynamicUser = `Tagger_${Date.now()}_${testInfo.workerIndex}_${testInfo.repeatEachIndex}_${crypto.randomInt(1000)}`;
    const pass = 'TestPass123!';
    createVerifiedTestUser(dynamicUser, pass);

    try {
      await loginAs(page, dynamicUser, pass);

      // Navigate to historical game dashpoint (Game 1)
      await page.goto('/#dashpoint?id=GD000-AAAA', {
        waitUntil: 'domcontentloaded',
      });
      await expect(page.locator('#dp-id-label')).toHaveText('GD000-AAAA');

      const tagContainer = page.locator('#dp-tag-container');
      await expect(tagContainer).toBeVisible();
      await waitForUserTagsSettled(page);

      // Read-only badge must be displayed
      const readonlyBadge = page.locator('#dp-tag-readonly-badge');
      await expect(readonlyBadge).toBeVisible();

      // Swatches and clear button must be disabled
      const swatches = tagContainer.locator('.dash-tag-swatch');
      const count = await swatches.count();
      expect(count).toBe(4);
      for (let i = 0; i < count; i++) {
        await expect(swatches.nth(i)).toBeDisabled();
      }

      const clearBtn = page.locator('#btn-clear-tag');
      await expect(clearBtn).toBeDisabled();
    } finally {
      deleteTestUser(dynamicUser);
    }
  });

  test('Authenticated user can tag preview game dashpoint', async ({
    page,
  }, testInfo) => {
    const dynamicUser = `Tagger_${Date.now()}_${testInfo.workerIndex}_${testInfo.repeatEachIndex}_${crypto.randomInt(1000)}`;
    const pass = 'TestPass123!';
    createVerifiedTestUser(dynamicUser, pass);

    try {
      await loginAs(page, dynamicUser, pass);

      // Navigate to preview game dashpoint (Game 3)
      await page.goto(`/#dashpoint?id=${previewDpId}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(page.locator('#dp-id-label')).toHaveText(previewDpId);

      const tagContainer = page.locator('#dp-tag-container');
      await expect(tagContainer).toBeVisible();
      await waitForUserTagsSettled(page);

      // Read-only badge should NOT be visible on preview
      const readonlyBadge = page.locator('#dp-tag-readonly-badge');
      await expect(readonlyBadge).toBeHidden();

      // Select the Google Purple swatch
      const purpleSwatch = tagContainer.locator('.swatch-google-purple');
      await purpleSwatch.click();
      await expect(purpleSwatch).toHaveClass(/selected/);
    } finally {
      deleteTestUser(dynamicUser);
    }
  });

  test('Cross-tab synchronization updates marker badges and swatch selection in real-time', async ({
    context,
    page,
  }, testInfo) => {
    const dynamicUser = `Tagger_${Date.now()}_${testInfo.workerIndex}_${testInfo.repeatEachIndex}_${crypto.randomInt(1000)}`;
    const pass = 'TestPass123!';
    createVerifiedTestUser(dynamicUser, pass);

    try {
      await loginAs(page, dynamicUser, pass);

      // Open page 2 in the same browser context (shares cookies / session)
      const page2 = await context.newPage();
      await page2.goto(`/#dashpoint?id=${activeDpId}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(page2.locator('#dp-id-label')).toHaveText(activeDpId);

      const page2TagContainer = page2.locator('#dp-tag-container');
      await expect(page2TagContainer).toBeVisible();
      await waitForUserTagsSettled(page2);
      const page2OrangeSwatch = page2TagContainer.locator(
        '.swatch-google-orange',
      );
      await expect(page2OrangeSwatch).not.toHaveClass(/selected/);

      // In page 1, navigate to the active dashpoint and select Google Deep Orange
      await page.goto(`/#dashpoint?id=${activeDpId}`, {
        waitUntil: 'domcontentloaded',
      });
      await expect(page.locator('#dp-id-label')).toHaveText(activeDpId);
      await expect(page.locator('#dp-tag-container')).toBeVisible();
      await waitForUserTagsSettled(page);
      const page1OrangeSwatch = page.locator(
        '#dp-tag-container .swatch-google-orange',
      );
      await page1OrangeSwatch.click();
      await expect(page1OrangeSwatch).toHaveClass(/selected/);

      // Assert that page 2 automatically reflects the selected tag via BroadcastChannel
      await expect(page2OrangeSwatch).toHaveClass(/selected/);

      // In page 2, clear the tag
      const page2ClearBtn = page2.locator('#btn-clear-tag');
      await page2ClearBtn.click();
      await expect(page2OrangeSwatch).not.toHaveClass(/selected/);

      // Assert that page 1 automatically reflects the cleared tag
      await expect(page1OrangeSwatch).not.toHaveClass(/selected/);

      await page2.close();
    } finally {
      deleteTestUser(dynamicUser);
    }
  });
});
