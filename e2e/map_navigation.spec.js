/**
 * @fileoverview Map Navigation and Deep Linking Behavior E2E Tests.
 */

const { test, expect } = require('@playwright/test');

test.describe('Map Navigation & Deep Linking Behavior', () => {
  let externalMapsRequests = [];

  test.beforeEach(async ({ page, context }) => {
    externalMapsRequests = [];
    page.on('request', (req) => {
      const url = req.url();
      if (
        url.includes('maps.googleapis.com') ||
        url.includes('unpkg.com/@googlemaps/markerclusterer')
      ) {
        externalMapsRequests.push(url);
      }
    });

    // Set a recognizable test location (e.g., London, UK)
    // This simulates the user's GPS coordinate
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 51.5074, longitude: -0.1278 });
  });

  test.afterEach(() => {
    expect(externalMapsRequests).toEqual([]);
  });

  test('Deep-linking to a dashpoint prevents native GPS auto-centering', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.__initialGeoCallbackDone = false;
      window.__initialGeoError = null;
      const origGetPos = navigator.geolocation.getCurrentPosition;
      navigator.geolocation.getCurrentPosition = function (
        success,
        error,
        options,
      ) {
        return origGetPos.call(
          this,
          (pos) => {
            try {
              if (typeof success === 'function') {
                success(pos);
              }
            } finally {
              window.__initialGeoCallbackDone = true;
            }
          },
          (err) => {
            try {
              window.__initialGeoError = err
                ? err.message || String(err)
                : 'unknown';
              if (typeof error === 'function') {
                error(err);
              }
            } finally {
              window.__initialGeoCallbackDone = true;
            }
          },
          options,
        );
      };
    });

    // We navigate to a dashpoint deep link without triggering the default home route
    await page.goto('/#dashpoint?id=GD001-AAAA');

    // Wait for the app and map to fully initialize
    await page.waitForLoadState('networkidle');

    // Wait for the dashpoint UI to be visibly mounted
    // This ensures the application router has caught the deep link and rendered the template
    await expect(page.locator('#view-dashpoint')).toBeVisible({
      timeout: 15000,
    });

    // Await the instantiation of the exposed global map object
    await page.waitForFunction(() => window.__geodashingMap !== undefined, {
      timeout: 10000,
    });

    await expect(page.locator('#dp-id-label')).toHaveText('GD001-AAAA', {
      timeout: 10000,
    });
    await page.waitForFunction(() => window.__initialGeoCallbackDone === true, {
      timeout: 10000,
    });
    const initialGeoError = await page.evaluate(() => window.__initialGeoError);
    expect(initialGeoError).toBeNull();

    // Retrieve the current map center naturally processed by Google Maps
    const mapCenter = await page.evaluate(() => {
      if (window.__geodashingMap) {
        return {
          lat: window.__geodashingMap.getCenter().lat(),
          lng: window.__geodashingMap.getCenter().lng(),
        };
      }
      return null;
    });

    expect(mapCenter).not.toBeNull();

    // Assert the map center has NOT snapped to the user's mocked GPS location (London: 51.5074, -0.1278)
    // If the regression occurs, the map would blindly follow the geolocation tracker and snap to London
    // ignoring the fact the user is specifically deep-linked to a dashpoint.
    const latitudeDiff = Math.abs(mapCenter.lat - 51.5074);
    const longitudeDiff = Math.abs(mapCenter.lng - -0.1278);

    // The exact center should be noticeably disconnected from the GPS mock
    expect(latitudeDiff).toBeGreaterThan(0.5);
    expect(longitudeDiff).toBeGreaterThan(0.5);
  });

  test('Deep-linking to a dashpoint sets zoom level to 10', async ({
    page,
  }) => {
    await page.goto('/#dashpoint?id=GD001-AAAA');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('#view-dashpoint')).toBeVisible({
      timeout: 15000,
    });
    await page.waitForFunction(() => window.__geodashingMap !== undefined, {
      timeout: 10000,
    });
    await expect(page.locator('#dp-id-label')).toHaveText('GD001-AAAA', {
      timeout: 10000,
    });

    const zoom = await page.evaluate(() => window.__geodashingMap.getZoom());
    expect(zoom).toBe(10);
  });

  test('Clicking a dashpoint marker on the map preserves close zoom and gently pans', async ({
    page,
    context,
  }) => {
    // Set geolocation to NYC slightly south of the dashpoint to prevent the location blue dot from overlapping the marker
    await context.setGeolocation({ latitude: 40.7, longitude: -74.01 });

    await page.goto('/#home');
    await page.waitForLoadState('networkidle');

    // Dismiss cookie banner if present
    const cookieBanner = page.locator('.cookie-banner');
    try {
      if (await cookieBanner.isVisible({ timeout: 1000 })) {
        const acceptBtn = page.locator('.btn-accept');
        if (await acceptBtn.isVisible({ timeout: 500 })) {
          await acceptBtn.click();
        }
      }
    } catch (_err) {
      // Ignore if cookie banner not present
    }

    // Wait for map and dashpoints to load
    await page.waitForFunction(() => window.__geodashingMap !== undefined, {
      timeout: 10000,
    });
    await page.waitForFunction(
      () => window.loadedDashpoints && window.loadedDashpoints.length > 0,
      { timeout: 10000 },
    );

    // Zoom into NYC at level 16 and await idle + search API refresh
    await Promise.all([
      page.waitForResponse(
        (resp) =>
          resp.url().includes('api/search.php') && resp.status() === 200,
      ),
      page.evaluate(() => {
        return new Promise((resolve) => {
          window.google.maps.event.addListenerOnce(
            window.__geodashingMap,
            'idle',
            resolve,
          );
          window.__geodashingMap.setCenter({ lat: 40.7128, lng: -74.006 });
          window.__geodashingMap.setZoom(16);
        });
      }),
    ]);

    const zoomBeforeClick = await page.evaluate(() =>
      window.__geodashingMap.getZoom(),
    );
    expect(zoomBeforeClick).toBe(16);

    // Find and click the visible marker pin
    const marker = page.locator('.custom-pin-container').first();
    await expect(marker).toBeVisible({ timeout: 10000 });
    await marker.click();

    // Wait for dashpoint view and ensure ledger fetch completed
    await expect(page.locator('#view-dashpoint')).toBeVisible({
      timeout: 15000,
    });
    await expect(page.locator('#dp-id-label')).not.toHaveText('[ LOADING ]', {
      timeout: 10000,
    });

    // Assert that zoom level is preserved at 16 (not reset to 10)
    const zoom = await page.evaluate(() => window.__geodashingMap.getZoom());
    expect(zoom).toBe(16);

    // Assert that map panned to near the target dashpoint
    const center = await page.evaluate(() => ({
      lat: window.__geodashingMap.getCenter().lat(),
      lng: window.__geodashingMap.getCenter().lng(),
    }));
    expect(Math.abs(center.lat - 40.7128)).toBeLessThan(0.05);
    expect(Math.abs(center.lng - -74.006)).toBeLessThan(0.05);
  });
});
