/**
 * @fileoverview Positive Log Reactions & Post-Login Redirect E2E Tests.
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
 * Executes a SQL statement against the isolated test database.
 * @param {string} sql SQL statement to execute.
 */
function runTestSql(sql) {
  execFileSync(
    'mysql',
    [
      '-h',
      DB_HOST,
      '-P',
      DB_PORT,
      '-u',
      DB_USER,
      `-p${DB_PASS}`,
      '-N',
      '-B',
      DB_NAME,
      '-e',
      sql,
    ],
    { encoding: 'utf8' },
  );
}

/**
 * Queries a single scalar value from the isolated test database.
 * @param {string} sql SQL SELECT query returning one value.
 * @returns {string} Trimmed scalar result.
 */
function queryTestScalar(sql) {
  return execFileSync(
    'mysql',
    [
      '-h',
      DB_HOST,
      '-P',
      DB_PORT,
      '-u',
      DB_USER,
      `-p${DB_PASS}`,
      '-N',
      '-B',
      DB_NAME,
      '-e',
      sql,
    ],
    { encoding: 'utf8' },
  ).trim();
}

/**
 * Creates and verifies a dynamic test user directly in the test DB.
 * @param {string} username Unique username.
 * @param {string} password Plaintext password.
 * @returns {number} Newly inserted user ID.
 */
function createVerifiedTestUser(username, password) {
  const phpCode = [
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
    "  $username = (string) getenv('TEST_USERNAME');",
    "  $password = (string) getenv('TEST_PASSWORD');",
    '  $hash = password_hash($password, PASSWORD_DEFAULT);',
    '  $stmt = $pdo->prepare(',
    "    'INSERT INTO users (username, email, password_hash, is_verified, subscribe_group, allow_reactions) VALUES (?, ?, ?, TRUE, FALSE, TRUE)'",
    '  );',
    "  $stmt->execute([$username, $username . '@example.com', $hash]);",
    '  echo $pdo->lastInsertId();',
    '} catch (Throwable $e) {',
    '  fwrite(STDERR, $e->getMessage() . PHP_EOL);',
    '  exit(1);',
    '}',
  ].join('\n');

  let rawId;
  try {
    rawId = execFileSync('php', ['-r', phpCode], {
      encoding: 'utf8',
      env: {
        ...process.env,
        DB_HOST,
        DB_PORT,
        DB_USER,
        DB_PASS,
        DB_NAME,
        TEST_USERNAME: username,
        TEST_PASSWORD: password,
      },
    }).trim();
  } catch (error) {
    const detail =
      String(error.stderr || '').trim() ||
      error.code ||
      error.status ||
      'unknown error';
    throw new Error(`Failed to create verified test user: ${detail}`, {
      cause: error,
    });
  }

  if (!/^\d+$/.test(rawId)) {
    throw new Error(`Unexpected user ID returned for test user: ${rawId}`);
  }
  const userId = Number(rawId);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    throw new Error(`Invalid user ID returned for test user: ${rawId}`);
  }
  return userId;
}

/**
 * Logs in via the #login UI and waits for navigation to complete.
 * @param {import('@playwright/test').Page} page Playwright page.
 * @param {string} username Username.
 * @param {string} password Password.
 */
async function loginViaUi(page, username, password) {
  await page.fill('#login-username', username);
  await page.fill('#login-password', password);
  await Promise.all([
    page.waitForResponse(
      (resp) => resp.url().includes('action=login') && resp.status() === 200,
    ),
    page.click('#btn-submit-login'),
  ]);
}

test.describe('Positive Log Reactions & Redirect', () => {
  test.setTimeout(90000);

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('ga_consent', 'granted');
    });
    await page.goto('/');
    const cookieBanner = page.locator('.cookie-banner');
    if (await cookieBanner.isVisible({ timeout: 500 }).catch(() => false)) {
      await page.locator('.btn-accept').click();
    }
  });

  test('Logged-out visitor sees seeded reaction, inspects Who reacted, and redirects back after login', async ({
    page,
  }) => {
    await page.goto('/#dashpoint?id=GD000-AAAA');
    const firstVisitCard = page
      .locator('.visit-card')
      .filter({ hasText: 'TestUser' })
      .first();
    await expect(firstVisitCard).toBeVisible({ timeout: 10000 });

    const seededPill = firstVisitCard.locator('.reaction-pill.is-readonly', {
      hasText: '🥾 1',
    });
    await expect(seededPill).toBeVisible();

    await seededPill.click();
    const whoPopover = firstVisitCard.locator('.reaction-who-popover');
    await expect(whoPopover).toBeVisible();
    await expect(whoPopover).toContainText('NewUser');

    // Dismiss popover before clicking login link
    await page.keyboard.press('Escape');

    const loginLink = firstVisitCard.locator('.reaction-login-link', {
      hasText: 'Log in to react',
    });
    await expect(loginLink).toBeVisible();
    await loginLink.click();

    await expect(page.locator('#view-login')).toBeVisible();
    await expect(page).toHaveURL(/#login\?redirect=/);

    await loginViaUi(page, 'NewUser', 'testpass');
    await page.waitForURL('**/#dashpoint?id=GD000-AAAA', { timeout: 10000 });

    // Verified peer now sees the + reaction picker trigger instead of Log in to react
    await expect(firstVisitCard.locator('.reaction-add-btn')).toBeVisible({
      timeout: 10000,
    });
  });

  test('Log author cannot react to their own visit log', async ({ page }) => {
    await page.goto('/#login');
    await loginViaUi(page, 'TestUser', 'testpass');
    await page.waitForURL('**/#home');

    await page.goto('/#dashpoint?id=GD000-AAAA');
    const ownCard = page
      .locator('.visit-card')
      .filter({ hasText: 'TestUser' })
      .first();
    await expect(ownCard).toBeVisible({ timeout: 10000 });

    // Visit 1 has seeded reaction -> read-only pill visible, but no + picker
    await expect(
      ownCard.locator('.reaction-pill.is-readonly', { hasText: '🥾 1' }),
    ).toBeVisible();
    await expect(ownCard.locator('.reaction-add-btn')).toHaveCount(0);
    await expect(ownCard.locator('.reaction-login-link')).toHaveCount(0);
  });

  test('Verified peer can add/remove multiple reactions, inspect popovers, and preserve mobile layout', async ({
    page,
  }, testInfo) => {
    const suffix = `${Date.now()}_${testInfo.workerIndex}_${crypto.randomInt(1000)}`;
    const authorUser = `RxAuthor_${suffix}`;
    const peerUser = `RxPeer_${suffix}`;
    const pass = 'TestPass123!';

    const authorId = createVerifiedTestUser(authorUser, pass);
    createVerifiedTestUser(peerUser, pass);

    try {
      runTestSql(
        `INSERT INTO visits (dashpoint_id, user_id, reported_location, distance_meters, reported_time, score_awarded, status) VALUES ('GD001-AAAC', ${authorId}, ST_GeomFromText('POINT(40.7282 -73.7949)', 4326), 5, NOW(), 2, 'approved');`,
      );

      await page.goto('/#login');
      await loginViaUi(page, peerUser, pass);
      await page.waitForURL('**/#home');

      await page.goto('/#dashpoint?id=GD001-AAAC');
      const targetCard = page
        .locator('.visit-card')
        .filter({ hasText: authorUser })
        .first();
      await expect(targetCard).toBeVisible({ timeout: 10000 });

      const addBtn = targetCard.locator('.reaction-add-btn');
      await expect(addBtn).toBeVisible();
      await addBtn.click();

      const picker = targetCard.locator('.reaction-picker-popover');
      await expect(picker).toBeVisible();
      await expect(picker).toContainText('Like');
      await expect(picker).toContainText('Great Photo');
      await expect(picker).toContainText('Great Story');
      await expect(picker).toContainText('Tough Trek');
      await expect(picker).toContainText('Funny');

      const hasOverflowBefore = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      expect(hasOverflowBefore).toBe(false);

      await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('api/reactions.php') && r.status() === 200,
        ),
        picker.locator('[data-reaction-type="like"]').click(),
      ]);

      await addBtn.click();
      await expect(picker).toBeVisible();
      await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('api/reactions.php') && r.status() === 200,
        ),
        picker.locator('[data-reaction-type="photo"]').click(),
      ]);

      const likePill = targetCard.locator('.reaction-pill', {
        hasText: '👍 1',
      });
      const photoPill = targetCard.locator('.reaction-pill', {
        hasText: '📸 1',
      });
      await expect(likePill).toBeVisible();
      await expect(photoPill).toBeVisible();
      await expect(likePill).toHaveAttribute('aria-pressed', 'true');

      // Reload and verify DB persistence
      await page.reload();
      const reloadedCard = page
        .locator('.visit-card')
        .filter({ hasText: authorUser })
        .first();
      await expect(
        reloadedCard.locator('.reaction-pill', { hasText: '👍 1' }),
      ).toBeVisible({ timeout: 10000 });
      await expect(
        reloadedCard.locator('.reaction-pill', { hasText: '📸 1' }),
      ).toBeVisible();

      // Open Who reacted popover and verify peerUser appears without horizontal overflow
      await reloadedCard.locator('.reaction-who-btn').click();
      const whoPopover = reloadedCard.locator('.reaction-who-popover');
      await expect(whoPopover).toBeVisible();
      await expect(whoPopover).toContainText(peerUser);

      const hasOverflowAfter = await page.evaluate(
        () =>
          document.documentElement.scrollWidth >
          document.documentElement.clientWidth,
      );
      expect(hasOverflowAfter).toBe(false);

      await page.keyboard.press('Escape');

      // Toggle 👍 off
      await Promise.all([
        page.waitForResponse(
          (r) => r.url().includes('api/reactions.php') && r.status() === 200,
        ),
        reloadedCard.locator('.reaction-pill', { hasText: '👍 1' }).click(),
      ]);
      await expect(
        reloadedCard.locator('.reaction-pill', { hasText: '👍' }),
      ).toHaveCount(0);
      await expect(
        reloadedCard.locator('.reaction-pill', { hasText: '📸 1' }),
      ).toBeVisible();
    } finally {
      runTestSql(
        `DELETE FROM users WHERE username IN ('${authorUser}', '${peerUser}');`,
      );
    }
  });

  test('Profile opt-out hides and preserves existing reactions and blocks new ones', async ({
    page,
  }, testInfo) => {
    const suffix = `${Date.now()}_${testInfo.workerIndex}_${crypto.randomInt(1000)}`;
    const authorUser = `OptAuthor_${suffix}`;
    const peerUser = `OptPeer_${suffix}`;
    const pass = 'TestPass123!';

    const authorId = createVerifiedTestUser(authorUser, pass);
    const peerId = createVerifiedTestUser(peerUser, pass);

    try {
      runTestSql(
        `INSERT INTO visits (dashpoint_id, user_id, reported_location, distance_meters, reported_time, score_awarded, status) VALUES ('GD001-AAAC', ${authorId}, ST_GeomFromText('POINT(40.7282 -73.7949)', 4326), 5, NOW(), 2, 'approved');`,
      );
      const visitId = Number(
        queryTestScalar(
          `SELECT id FROM visits WHERE user_id = ${authorId} AND dashpoint_id = 'GD001-AAAC' LIMIT 1;`,
        ),
      );
      runTestSql(
        `INSERT INTO visit_reactions (visit_id, user_id, reaction_type) VALUES (${visitId}, ${peerId}, 'story');`,
      );

      // Author logs in and disables Log Reactions on #profile
      await page.goto('/#login');
      await loginViaUi(page, authorUser, pass);
      await page.waitForURL('**/#home');

      await page.goto(`/#profile?username=${encodeURIComponent(authorUser)}`);
      await expect(page.locator('#profile-reactions-badge')).toHaveText(
        'ENABLED',
        { timeout: 10000 },
      );

      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('api/reaction_preference.php') &&
            r.status() === 200,
        ),
        page.click('#btn-toggle-reactions'),
      ]);
      await expect(page.locator('#profile-reactions-badge')).toHaveText(
        'DISABLED',
      );

      // Visit dashpoint and confirm reaction bar is completely hidden
      await page.goto('/#dashpoint?id=GD001-AAAC');
      const authorCard = page
        .locator('.visit-card')
        .filter({ hasText: authorUser })
        .first();
      await expect(authorCard).toBeVisible({ timeout: 10000 });
      await expect(authorCard.locator('.visit-reactions-bar')).toHaveCount(0);

      // Re-enable Log Reactions and confirm previously saved 'story' reaction reappears
      await page.goto(`/#profile?username=${encodeURIComponent(authorUser)}`);
      await expect(page.locator('#profile-reactions-badge')).toHaveText(
        'DISABLED',
        { timeout: 10000 },
      );
      await Promise.all([
        page.waitForResponse(
          (r) =>
            r.url().includes('api/reaction_preference.php') &&
            r.status() === 200,
        ),
        page.click('#btn-toggle-reactions'),
      ]);
      await expect(page.locator('#profile-reactions-badge')).toHaveText(
        'ENABLED',
      );

      await page.goto('/#dashpoint?id=GD001-AAAC');
      const restoredCard = page
        .locator('.visit-card')
        .filter({ hasText: authorUser })
        .first();
      await expect(
        restoredCard.locator('.reaction-pill', { hasText: '📖 1' }),
      ).toBeVisible({ timeout: 10000 });

      // Log in as peerUser, disable via DB on author, and confirm API returns 403
      await page.evaluate(async () => {
        await API.logout();
        if (typeof window.updateAuthState === 'function') {
          await window.updateAuthState();
        }
      });
      await page.goto('/#login');
      await loginViaUi(page, peerUser, pass);
      await page.waitForURL('**/#home');

      runTestSql(
        `UPDATE users SET allow_reactions = FALSE WHERE id = ${authorId};`,
      );
      const apiStatus = await page.evaluate(async (targetVisitId) => {
        const csrfMatch = document.cookie.match(/(^| )csrf_token=([^;]+)/);
        const csrf = csrfMatch ? csrfMatch[2] : '';
        const resp = await fetch('api/reactions.php', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-CSRF-Token': csrf,
          },
          body: JSON.stringify({
            visit_id: targetVisitId,
            reaction_type: 'like',
          }),
        });
        return resp.status;
      }, visitId);
      expect(apiStatus).toBe(403);
    } finally {
      runTestSql(
        `DELETE FROM users WHERE username IN ('${authorUser}', '${peerUser}');`,
      );
    }
  });
});
