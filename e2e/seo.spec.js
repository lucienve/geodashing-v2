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
});
