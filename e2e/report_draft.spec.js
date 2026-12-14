/**
 * @fileoverview Report Draft Auto-Save and Restoration E2E Tests.
 */

const { test, expect } = require('@playwright/test');
const path = require('path');

test.describe('Report Draft Auto-Save and Restoration', () => {
  const mockGps = () => {
    window.mockGeolocation = {
      getCurrentPosition: (success) => {
        success({
          coords: { latitude: 40.7128, longitude: -74.006, accuracy: 10 },
        });
      },
    };
  };

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('ga_consent', 'granted');
    });
    await page.addInitScript(mockGps);
    await page.goto('/');
    await page.evaluate(mockGps);

    // Ensure database drafts are clear before each test
    await page.evaluate(async () => {
      if (window.DraftStorage) {
        await window.DraftStorage.clearAllDrafts();
      }
    });
  });

  test('Auto-saves coordinates, notes, and photos, and restores them on page reload', async ({
    page,
  }) => {
    await page.goto('/#report?id=GD001-AAAA');
    await expect(page.locator('#dashpoint_id')).toHaveValue('GD001-AAAA');

    // 1. Sync GPS coordinates
    await page.click('#btn-geolocation');
    await expect(page.locator('#input-lat')).toHaveValue('40.712800');
    await expect(page.locator('#input-lon')).toHaveValue('-74.006000');
    await expect(page.locator('#btn-geolocation')).toContainText('SYNCED');

    // 2. Fill out narrative log and trigger blur to ensure save flush
    await page.fill(
      '#log-textarea',
      'Explored Big Bad Wolf parking lot at dawn.',
    );
    await page.locator('#log-textarea').blur();

    // 3. Attach a test photo
    const imagePath = path.resolve(
      __dirname,
      '../public/images/android-chrome-192x192.png',
    );
    await page.setInputFiles('#input-photos', imagePath);
    await expect(page.locator('.photo-preview-item')).toHaveCount(1);

    // 4. Add a caption
    await page.locator('.photo-preview-wrapper').first().click();
    await expect(page.locator('#caption-modal-overlay')).toBeVisible();
    await page.fill('#modal-caption-text', 'Front entrance marker');
    await page.click('#btn-save-caption');
    await expect(page.locator('#caption-modal-overlay')).toHaveCount(0);
    await expect(page.locator('.photo-caption-badge')).toContainText(
      'CAPTIONED',
    );

    // 5. Verify draft exists in IndexedDB before reload
    await expect
      .poll(async () => {
        const draft = await page.evaluate(async () => {
          return await window.DraftStorage.getDraft('GD001-AAAA');
        });
        return draft && draft.photos && draft.photos[0]
          ? draft.photos[0].caption
          : null;
      })
      .toBe('Front entrance marker');

    const savedDraft = await page.evaluate(async () => {
      return await window.DraftStorage.getDraft('GD001-AAAA');
    });
    expect(savedDraft).not.toBeNull();
    expect(savedDraft.lat).toBe('40.712800');
    expect(savedDraft.lon).toBe('-74.006000');
    expect(savedDraft.notes).toBe('Explored Big Bad Wolf parking lot at dawn.');
    expect(savedDraft.photos.length).toBe(1);

    // 6. Reload the page completely and navigate back to the report view
    await page.reload();
    await page.evaluate(mockGps);
    await page.goto('/#report?id=GD001-AAAA');

    // 7. Verify draft restored banner is present
    await expect(page.locator('#draft-restore-banner')).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator('#draft-restore-banner')).toContainText(
      'Draft restored from earlier visit',
    );

    // 8. Verify coordinates and GPS button styling restored
    await expect(page.locator('#input-lat')).toHaveValue('40.712800');
    await expect(page.locator('#input-lon')).toHaveValue('-74.006000');
    await expect(page.locator('#btn-geolocation')).toContainText('SYNCED');

    // 9. Verify notes and character counter restored
    await expect(page.locator('#log-textarea')).toHaveValue(
      'Explored Big Bad Wolf parking lot at dawn.',
    );
    const counterText = await page.locator('#char-counter').innerText();
    expect(counterText).toContain('chars remaining');
    expect(counterText).not.toBe('10,000 chars remaining');

    // 10. Verify photo preview restored with caption
    await expect(page.locator('.photo-preview-item')).toHaveCount(1);
    await expect(page.locator('.photo-caption-badge')).toContainText(
      'CAPTIONED',
    );

    // 11. CRITICAL: Verify DOM inputPhotos.files has been synchronized
    const domFilesCount = await page.evaluate(() => {
      const input = document.getElementById('input-photos');
      return input ? input.files.length : 0;
    });
    expect(domFilesCount).toBe(1);
  });

  test('Discards restored draft cleanly when DISCARD DRAFT button is clicked', async ({
    page,
  }) => {
    await page.goto('/#report?id=GD001-AAAA');
    await expect(page.locator('#dashpoint_id')).toHaveValue('GD001-AAAA');

    // Populate fields and blur to flush
    await page.fill('#input-lat', '42.123456');
    await page.locator('#input-lat').blur();
    await page.fill('#input-lon', '-71.123456');
    await page.locator('#input-lon').blur();
    await page.fill('#log-textarea', 'Temporary notes to discard');
    await page.locator('#log-textarea').blur();

    await expect
      .poll(async () => {
        const draft = await page.evaluate(async () => {
          return await window.DraftStorage.getDraft('GD001-AAAA');
        });
        return draft
          ? { lat: draft.lat, lon: draft.lon, notes: draft.notes }
          : null;
      })
      .toEqual({
        lat: '42.123456',
        lon: '-71.123456',
        notes: 'Temporary notes to discard',
      });

    // Reload to trigger restore banner
    await page.reload();
    await page.evaluate(mockGps);
    await page.goto('/#report?id=GD001-AAAA');

    await expect(page.locator('#draft-restore-banner')).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator('#log-textarea')).toHaveValue(
      'Temporary notes to discard',
    );

    // Click Discard Draft button
    await page.click('#btn-discard-draft');

    // Verify banner removed and fields cleared
    await expect(page.locator('#draft-restore-banner')).toHaveCount(0);
    await expect(page.locator('#log-textarea')).toHaveValue('');
    await expect(page.locator('#input-lat')).toHaveValue('');
    await expect(page.locator('#input-lon')).toHaveValue('');
    await expect(page.locator('#btn-geolocation')).toContainText(
      'SYNC LIVE GPS',
    );

    // Verify draft deleted in IndexedDB
    const draftAfterDiscard = await page.evaluate(async () => {
      return await window.DraftStorage.getDraft('GD001-AAAA');
    });
    expect(draftAfterDiscard).toBeNull();
  });

  test('Flushes auto-save immediately on blur and visibility change without waiting for timer', async ({
    page,
  }) => {
    await page.goto('/#report?id=GD001-AAAA');
    await expect(page.locator('#dashpoint_id')).toHaveValue('GD001-AAAA');

    // Type into textarea and immediately trigger blur while timing the draftSaved event
    await page.fill('#log-textarea', 'Rapid note entry');
    const saveElapsedMs = await page.evaluate(() => {
      return new Promise((resolve, reject) => {
        const start = performance.now();
        const onDraftSaved = (ev) => {
          if (ev.detail && ev.detail.dashpointId === 'GD001-AAAA') {
            clearTimeout(timeoutId);
            document.removeEventListener('draftSaved', onDraftSaved);
            resolve(performance.now() - start);
          }
        };
        const timeoutId = setTimeout(() => {
          document.removeEventListener('draftSaved', onDraftSaved);
          reject(new Error('Timed out waiting for draftSaved event on blur'));
        }, 2000);
        document.addEventListener('draftSaved', onDraftSaved);
        const textarea = document.getElementById('log-textarea');
        textarea.focus();
        textarea.blur();
      });
    });

    // Verify immediate blur flush committed before the 500ms debounce window
    expect(saveElapsedMs).toBeLessThan(500);

    // Check storage immediately without waiting 500ms debounce
    const savedDraft = await page.evaluate(async () => {
      return await window.DraftStorage.getDraft('GD001-AAAA');
    });
    expect(savedDraft).not.toBeNull();
    expect(savedDraft.notes).toBe('Rapid note entry');
  });

  test('Preserves draft if submission fails validation or distance check', async ({
    page,
  }) => {
    await page.goto('/#report?id=GD001-AAAA');
    await expect(page.locator('#dashpoint_id')).toHaveValue('GD001-AAAA');

    // Enter coordinates far away (> 100m, target is near NYC 40.7128, -74.0060)
    await page.fill('#input-lat', '0.000000');
    await page.locator('#input-lat').blur();
    await page.fill('#input-lon', '0.000000');
    await page.locator('#input-lon').blur();
    await page.fill('#log-textarea', 'Attempted log from far away.');
    await page.locator('#log-textarea').blur();

    // Attempt submission (not checked as attempt)
    await page.click('#btn-submit-report');

    // Distance rejection alert should appear
    const feedback = page.locator('#report-feedback');
    await expect(feedback).toContainText('Too far away', { timeout: 10000 });

    // Verify draft remains intact in IndexedDB
    const draftAfterRejection = await page.evaluate(async () => {
      return await window.DraftStorage.getDraft('GD001-AAAA');
    });
    expect(draftAfterRejection).not.toBeNull();
    expect(draftAfterRejection.notes).toBe('Attempted log from far away.');
  });

  test('Prompts confirmation before overwriting locked coordinates on re-sync', async ({
    page,
  }) => {
    await page.goto('/#report?id=GD001-AAAA');
    await expect(page.locator('#dashpoint_id')).toHaveValue('GD001-AAAA');

    // Initial coordinates
    await page.fill('#input-lat', '40.712800');
    await page.fill('#input-lon', '-74.006000');

    // Configure mockGeolocation to return new position
    await page.evaluate(() => {
      window.mockGeolocation = {
        getCurrentPosition: (success) => {
          success({
            coords: { latitude: 35.0, longitude: -80.0, accuracy: 5 },
          });
        },
      };
    });

    // 1. User cancels the overwrite dialog
    page.once('dialog', async (dialog) => {
      expect(dialog.message()).toContain('Coordinates are already locked');
      await dialog.dismiss();
    });
    await page.click('#btn-geolocation');

    // Coordinates should remain untouched
    await expect(page.locator('#input-lat')).toHaveValue('40.712800');
    await expect(page.locator('#input-lon')).toHaveValue('-74.006000');

    // 2. User confirms the overwrite dialog
    page.once('dialog', async (dialog) => {
      expect(dialog.message()).toContain('Coordinates are already locked');
      await dialog.accept();
    });
    await page.click('#btn-geolocation');

    // Coordinates should now update to new mock position
    await expect(page.locator('#input-lat')).toHaveValue('35.000000');
    await expect(page.locator('#input-lon')).toHaveValue('-80.000000');
  });

  test('Protects active field report from accidental mobile backdrop dismissal', async ({
    page,
  }) => {
    // Set mobile viewport
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/#report?id=GD001-AAAA');
    await expect(page.locator('#form-report')).toBeVisible();

    // Click outside the form onto app-content background
    await page.locator('#app-content').click({ position: { x: 5, y: 5 } });

    // URL must stay on report route and form must remain visible
    await expect(page.locator('#form-report')).toBeVisible();
    expect(page.url()).toContain('#report?id=GD001-AAAA');
  });

  test('Renders native camera tip in report form photo section', async ({
    page,
  }) => {
    await page.goto('/#report?id=GD001-AAAA');
    const tips = page.locator('.photo-caption-tip');
    await expect(tips.first()).toContainText('native Camera app first');
  });

  test('Simulated Mad Dash: captures at point of approach, restores after reload, successfully submits, and cleans draft', async ({
    page,
  }, testInfo) => {
    const dynamicUser = `MadDasher_${Date.now()}_${testInfo.workerIndex}`;
    const dynamicPass = `SecurePass123!`;

    // 1. Signup and verify user
    await page.goto('/#login');
    await page.click('#toggle-signup');
    await page.fill('#signup-username', dynamicUser);
    await page.fill('#signup-email', `${dynamicUser}@example.com`);
    await page.fill('#signup-password', dynamicPass);
    await page.fill('#signup-password-verify', dynamicPass);
    const [response] = await Promise.all([
      page.waitForResponse((res) =>
        res.url().includes('auth.php?action=signup'),
      ),
      page.click('#btn-submit-signup'),
    ]);
    const responseBody = await response.json();
    expect(responseBody.status).toBe('success');

    await expect(page.locator('#verify-pane')).toBeVisible({ timeout: 10000 });

    const { execSync } = require('child_process');
    execSync(
      `mysql -h 127.0.0.1 -u geodashing_test -pgeodashing_test_secure_pass geodashing_test -e "UPDATE users SET is_verified = 1 WHERE username = '${dynamicUser}';"`,
    );

    await page.evaluate(async () => {
      if (typeof window.updateAuthState === 'function') {
        await window.updateAuthState();
      }
    });
    await expect
      .poll(() =>
        page.evaluate(
          () => window.currentUser && Number(window.currentUser.is_verified),
        ),
      )
      .toBe(1);

    await page.goto('/#home');
    await page.waitForURL('**/#home', { timeout: 5000 });

    // 2. Arrive at dashpoint, open report view
    await page.goto('/#report?id=GD001-AAAA');
    await expect(page.locator('#dashpoint_id')).toHaveValue('GD001-AAAA');

    // 3. Sync GPS while at the point
    await page.click('#btn-geolocation');
    await expect(page.locator('#input-lat')).toHaveValue('40.712800');
    await expect(page.locator('#input-lon')).toHaveValue('-74.006000');

    // 4. Attach photo at the scene
    const imagePath = path.resolve(
      __dirname,
      '../public/images/android-chrome-192x192.png',
    );
    await page.setInputFiles('#input-photos', imagePath);
    await expect(page.locator('.photo-preview-item')).toHaveCount(1);

    await expect
      .poll(async () => {
        const draft = await page.evaluate(async () => {
          return await window.DraftStorage.getDraft('GD001-AAAA');
        });
        return draft
          ? {
              lat: draft.lat,
              lon: draft.lon,
              photoCount: Array.isArray(draft.photos) ? draft.photos.length : 0,
            }
          : null;
      })
      .toEqual({
        lat: '40.712800',
        lon: '-74.006000',
        photoCount: 1,
      });

    // 5. Dasher drives away to a safe spot; browser reloads or user navigates
    await page.reload();
    await page.evaluate(mockGps);
    await page.goto('/#report?id=GD001-AAAA');

    // 6. Verify restored state in the safe spot
    await expect(page.locator('#draft-restore-banner')).toBeVisible({
      timeout: 10000,
    });
    await expect(page.locator('#input-lat')).toHaveValue('40.712800');
    await expect(page.locator('#input-lon')).toHaveValue('-74.006000');
    await expect(page.locator('.photo-preview-item')).toHaveCount(1);

    // 7. Complete the field narrative and submit
    await page.fill(
      '#log-textarea',
      'Completed mad dash safely after driving to a quiet parking lot.',
    );
    await page.click('#btn-submit-report');

    // 8. Verify successful submission feedback
    const feedback = page.locator('#report-feedback');
    await expect(feedback).toContainText('Success!', { timeout: 30000 });

    // 9. Verify draft was purged from IndexedDB
    const draftAfterSuccess = await page.evaluate(async () => {
      return await window.DraftStorage.getDraft('GD001-AAAA');
    });
    expect(draftAfterSuccess).toBeNull();

    // 10. Reopen report view and verify form is clean without restore banner
    await page.goto('/#report?id=GD001-AAAA');
    await expect(page.locator('#draft-restore-banner')).toHaveCount(0);
    await expect(page.locator('#log-textarea')).toHaveValue('');
    await expect(page.locator('#input-lat')).toHaveValue('');
    await expect(page.locator('#input-lon')).toHaveValue('');
    await expect(page.locator('.photo-preview-item')).toHaveCount(0);
  });
});
