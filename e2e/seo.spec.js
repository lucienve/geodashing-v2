/**
 * @fileoverview SEO, Crawling, Sitemap, Deep-Link Rendering, and GA4 Hygiene E2E Tests.
 */

const { test, expect } = require('@playwright/test');

test.describe('SEO, Crawling, and Deep-Link Indexing', () => {
  test('robots.txt allows SPA rendering resources and declares sitemap', async ({
    request,
  }) => {
    const res = await request.get('/robots.txt');
    expect(res.status()).toBe(200);

    const body = await res.text();
    expect(body).toContain('Allow: /');
    expect(body).toContain('Sitemap: https://www.geodashing.org/sitemap.xml');
    expect(body).not.toMatch(/^Disallow:\s*\/api\/\s*$/m);
    expect(body).not.toMatch(/^Disallow:\s*\/templates\/\s*$/m);
    expect(body).toContain('Disallow: /api/report.php');
    expect(body).toContain('Disallow: /api/export.php');
  });

  test('X-Robots-Tag noindex is set on /api/ and /templates/ but not / or /sitemap.xml', async ({
    request,
  }) => {
    const tplRes = await request.get('/templates/dashpoint.html');
    expect(tplRes.status()).toBe(200);
    expect(tplRes.headers()['x-robots-tag']).toBe('noindex');

    const gamesRes = await request.get('/api/games.php');
    expect(gamesRes.status()).toBe(200);
    expect(gamesRes.headers()['x-robots-tag']).toBe('noindex');

    const badDpRes = await request.get('/api/dashpoint.php');
    expect(badDpRes.status()).toBe(400);
    expect(badDpRes.headers()['x-robots-tag']).toBe('noindex');

    const homeRes = await request.get('/');
    expect(homeRes.status()).toBe(200);
    expect(homeRes.headers()['x-robots-tag']).toBeUndefined();

    const sitemapRes = await request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    expect(sitemapRes.headers()['x-robots-tag']).toBeUndefined();
  });

  test('sitemap.xml serves valid XML with ISO 8601 UTC lastmod and omits deprecated tags', async ({
    request,
  }) => {
    const res = await request.get('/sitemap.xml');
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toContain('application/xml');

    const xml = await res.text();
    expect(xml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(xml).toContain('?dashpoint=GD000-AAAA');
    expect(xml).toContain('?summary=1');
    expect(xml).toMatch(
      /<lastmod>\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z<\/lastmod>/,
    );
    expect(xml).not.toContain('<changefreq>');
    expect(xml).not.toContain('<priority>');
  });

  test('/?dashpoint=GD000-AAAA renders dashpoint details, visit logs, canonical URL, and metadata', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('ga_consent', 'granted');
    });

    await page.goto('/?dashpoint=GD000-AAAA');

    await expect(page.locator('#dp-id-label')).toContainText('GD000-AAAA');
    await expect(page.locator('#dp-coord-label')).toContainText('51.50740');
    await expect(page.locator('#dp-visits-container')).toContainText(
      'TestUser',
    );
    await expect(page.locator('#game-context-banner')).toHaveClass(/d-none/);

    // Visit details are expanded and visible by default without clicking
    const firstDetailsBody = page.locator('.visit-details-body').first();
    await expect(firstDetailsBody).toBeVisible();
    await expect(firstDetailsBody).toContainText('REPORTED LOCATION:');
    await expect(firstDetailsBody).toContainText('DISTANCE FROM DASHPOINT:');

    // Native <details>/<summary> still toggles cleanly
    const firstSummary = page.locator('.visit-details-summary').first();
    await firstSummary.click();
    await expect(firstDetailsBody).not.toBeVisible();
    await firstSummary.click();
    await expect(firstDetailsBody).toBeVisible();

    const canonicalHref = await page
      .locator('#canonical-link')
      .getAttribute('href');
    expect(canonicalHref).toBe(
      'https://www.geodashing.org/?dashpoint=GD000-AAAA',
    );

    await expect(page).toHaveTitle(/GD000-AAAA/);
    const metaDesc = await page
      .locator('meta[name="description"]')
      .getAttribute('content');
    expect(metaDesc).toContain('GD000-AAAA');
  });

  test('/?summary=1 auto-opens summary modal, sets metadata, and closes on hash navigation', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('ga_consent', 'granted');
    });

    await page.goto('/?summary=1');

    const overlay = page.locator('#summary-modal-overlay');
    await expect(overlay).toBeVisible();
    await expect(overlay.locator('.summary-rich-content')).toContainText(
      'Game 1 Finished!',
    );

    const canonicalHref = await page
      .locator('#canonical-link')
      .getAttribute('href');
    expect(canonicalHref).toBe('https://www.geodashing.org/?summary=1');

    await expect(page).toHaveTitle(/Game 1 Summary/);

    await page.click('#test-summary-link');
    await expect(overlay).toHaveCount(0);
    await expect(page.locator('#profile-container')).toContainText('TestUser');
  });

  test('/?profile=TestUser renders player profile, canonical URL, and dynamic title', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('ga_consent', 'granted');
    });

    await page.goto('/?profile=TestUser');

    await expect(page.locator('#profile-container')).toContainText('TestUser');
    const canonicalHref = await page
      .locator('#canonical-link')
      .getAttribute('href');
    expect(canonicalHref).toBe('https://www.geodashing.org/?profile=TestUser');
    await expect(page).toHaveTitle(/TestUser/);
  });

  test('GA4 script is suppressed on localhost even when ga_consent is granted', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('ga_consent', 'granted');
    });

    await page.goto('/#home');
    await expect(page.locator('#top-nav')).toBeVisible();

    const gaScriptCount = await page
      .locator('script[src*="googletagmanager.com/gtag/js"]')
      .count();
    expect(gaScriptCount).toBe(0);

    const analyticsLoaded = await page.evaluate(() =>
      Boolean(window.analyticsLoaded),
    );
    expect(analyticsLoaded).toBe(false);
  });

  test('server-rendered HTML includes route-specific title, description, canonical, and pinned markerclusterer', async ({
    request,
  }) => {
    const homeRes = await request.get('/');
    expect(homeRes.status()).toBe(200);
    const homeHtml = await homeRes.text();
    expect(homeHtml).toContain(
      '<title>Geodashing V2 | The Global GPS Challenge</title>',
    );
    expect(homeHtml).toContain(
      '<link id="canonical-link" rel="canonical" href="https://www.geodashing.org/">',
    );
    expect(homeHtml).toContain(
      'https://unpkg.com/@googlemaps/markerclusterer@2.6.2/dist/index.min.js',
    );
    expect(homeHtml).toContain('data-maps-mode="mock"');
    expect(homeHtml).not.toContain('maps.googleapis.com/maps/api/js');

    const dpRes = await request.get('/?dashpoint=GD000-AAAA');
    expect(dpRes.status()).toBe(200);
    const dpHtml = await dpRes.text();
    expect(dpHtml).toContain(
      '<title>GD000-AAAA Dashpoint (2 Visits) | Geodashing V2</title>',
    );
    expect(dpHtml).toContain(
      'content="Dashpoint GD000-AAAA at 51.50740, -0.12780 (2 visits)."',
    );
    expect(dpHtml).toContain(
      '<link id="canonical-link" rel="canonical" href="https://www.geodashing.org/?dashpoint=GD000-AAAA">',
    );

    const sumRes = await request.get('/?summary=1');
    expect(sumRes.status()).toBe(200);
    const sumHtml = await sumRes.text();
    expect(sumHtml).toMatch(
      /<title>[A-Z][a-z]{2} \d{4} Game 1 Summary \| Geodashing V2<\/title>/,
    );
    expect(sumHtml).toContain('Game 1 Finished!');
    expect(sumHtml).toContain(
      '<link id="canonical-link" rel="canonical" href="https://www.geodashing.org/?summary=1">',
    );

    const profRes = await request.get('/?profile=TestUser');
    expect(profRes.status()).toBe(200);
    const profHtml = await profRes.text();
    expect(profHtml).toContain(
      '<title>TestUser — Player Profile | Geodashing V2</title>',
    );
    expect(profHtml).toContain(
      'content="Geodashing profile for TestUser: 3 points across 2 logged dashpoints."',
    );
    expect(profHtml).toContain(
      '<link id="canonical-link" rel="canonical" href="https://www.geodashing.org/?profile=TestUser">',
    );

    const aboutRes = await request.get('/?page=about');
    expect(aboutRes.status()).toBe(200);
    const aboutHtml = await aboutRes.text();
    expect(aboutHtml).toContain(
      '<title>About Geodashing V2 | The Global GPS Challenge</title>',
    );
    expect(aboutHtml).toContain(
      '<link id="canonical-link" rel="canonical" href="https://www.geodashing.org/?page=about">',
    );
  });

  test('/index.html permanently redirects (301) to /', async ({ request }) => {
    const res = await request.get('/index.html', { maxRedirects: 0 });
    expect(res.status()).toBe(301);
    expect(res.headers().location).toMatch(/\/$/);
  });

  test('anonymous session probe returns HTTP 200 with unauthenticated status', async ({
    request,
  }) => {
    const res = await request.post('/api/auth.php?action=session');
    expect(res.status()).toBe(200);
    const json = await res.json();
    expect(json.status).toBe('unauthenticated');
  });

  test('mobile cookie consent banner is compact (<15% viewport height) and dismissible', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/?dashpoint=GD000-AAAA');

    const banner = page.locator('#cookie-consent-banner');
    await expect(banner).toBeVisible();

    const box = await banner.boundingBox();
    expect(box).not.toBeNull();
    expect(box.height / 844).toBeLessThan(0.15);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(390);

    await page.click('#btn-deny-cookies');
    await expect(banner).toHaveCount(0);
  });

  test('non-map routes defer map loading and make zero external Maps API requests', async ({
    page,
  }) => {
    const externalMapsRequests = [];
    page.on('request', (req) => {
      const url = req.url();
      if (
        url.includes('maps.googleapis.com') ||
        url.includes('unpkg.com/@googlemaps/markerclusterer')
      ) {
        externalMapsRequests.push(url);
      }
    });

    await page.goto('/#about');
    await expect(page.locator('#view-about')).toBeVisible();
    await expect(page.locator('script[src*="mock-maps.js"]')).toHaveCount(0);
    expect(
      await page.evaluate(() => window.__geodashingMap === undefined),
    ).toBe(true);

    await page.goto('/?summary=1');
    await expect(page.locator('#summary-modal-overlay')).toBeVisible();
    await expect(page.locator('script[src*="mock-maps.js"]')).toHaveCount(0);
    expect(
      await page.evaluate(() => window.__geodashingMap === undefined),
    ).toBe(true);

    await page.goto('/#home');
    await page.waitForFunction(() => window.__geodashingMap !== undefined, {
      timeout: 10000,
    });
    await expect(page.locator('script[src*="mock-maps.js"]')).toHaveCount(1);
    expect(externalMapsRequests).toEqual([]);
  });
});
