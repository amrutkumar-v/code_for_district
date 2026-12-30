// Read-only public smoke test. Does not submit credentials, inspections or evidence.
// Windows: set ECP_BASE, optionally CHROME_PATH, then node server/tests/hosted-public-mobile.mjs
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const base = (process.env.ECP_BASE || 'https://ecp-shivamogga.onrender.com').replace(/\/$/, '');
const browser = await chromium.launch({ headless: true, ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
try {
  for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]]) {
    const ctx = await browser.newContext({ viewport: { width, height }, isMobile: width === 390, hasTouch: width < 1000 });
    try {
      const page = await ctx.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const health = await ctx.request.get(base + '/api/health', { timeout: 120_000 });
      assert.equal(health.status(), 200);
      const body = await health.json();
      assert.equal(body.ok, true);
      assert.equal(body.environment, 'sample');
      assert.equal((await ctx.request.get(base + '/api/workspace')).status(), 401);

      const res = await page.goto(base + '/login', { waitUntil: 'domcontentloaded', timeout: 120_000 });
      assert.equal(res.status(), 200);
      assert.ok(res.headers()['content-security-policy']);
      await page.locator('#signin-title').waitFor();
      const check = async (lang) => {
        await page.waitForFunction(value => document.documentElement.lang === value, lang);
        await page.evaluate(() => document.fonts.ready);
        const sizes = await page.evaluate(() => ({
          viewport: document.documentElement.clientWidth,
          scrollWidth: document.documentElement.scrollWidth,
        }));
        assert.ok(sizes.scrollWidth <= sizes.viewport + 1, 'Page-level horizontal overflow');
        assert.equal(await page.locator('input[type="password"]').isVisible(), true);
        assert.equal(await page.locator('button[type="submit"]').isVisible(), true);
        console.log('PASS ' + width + '×' + height + ' ' + lang + ' login: ' + JSON.stringify(sizes));
      };
      await check('en');
      await page.getByText('ಕನ್ನಡ', { exact: true }).click();
      await check('kn');
      await page.goto(base + '/dashboard', { waitUntil: 'domcontentloaded' });
      await page.waitForURL(url => url.pathname === '/login');
      assert.deepEqual(errors, [], 'Uncaught page errors');
      console.log('PASS ' + width + '×' + height + ' protected dashboard redirects; zero uncaught page errors');
    } finally {
      await ctx.close();
    }
  }
} finally {
  await browser.close();
}
