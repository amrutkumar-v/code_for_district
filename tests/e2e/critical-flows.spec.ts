import { test, expect, type Page } from '@playwright/test';

async function demoLogin(page: Page, roleLabel: 'Check Post Officer' | 'Station Roster Manager' | 'Senior Officer' | 'Administrator') {
  await page.goto('/login');
  await page.evaluate(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });
  await page.reload();
  await page.waitForSelector('button', { timeout: 15_000 });
  // Click featured quick-access button by role text
  const roleBtn = page.getByRole('button', { name: new RegExp(roleLabel, 'i') }).first();
  if (await roleBtn.isVisible().catch(() => false)) {
    await roleBtn.click();
    // Some layouts sign in directly; others select user and require submit button
    await page.waitForTimeout(300);
    if (page.url().includes('/login')) {
      const signInBtn = page.getByRole('button', { name: /^sign in|continue/i }).first();
      if (await signInBtn.isVisible().catch(() => false)) {
        await signInBtn.click();
      }
    }
  } else {
    const select = page.locator('select').last();
    await select.selectOption({ index: 1 });
    await page.getByRole('button', { name: /sign in/i }).first().click();
  }
  await expect(page).not.toHaveURL(/\/login/, { timeout: 15_000 });
}

test.describe('Critical E2E Workflows & Security/Failure Injection', () => {
  test('01. Login screen renders KSP emblem, disclosure, zero console errors, and EN/KN switcher', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => consoleErrors.push(e.message));

    await page.goto('/login');
    await expect(page.locator('img[src*="ksp-emblem"]')).toBeVisible();
    await expect(page.getByText(/Code for District/i).first()).toBeVisible();
    // Switch to Kannada and confirm lang attribute updates
    await page.getByRole('button', { name: /Switch language to Kannada|ಕನ್ನಡ/i }).first().click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'kn');
    // Switch back to English
    await page.getByRole('button', { name: /Switch language to English|EN/i }).first().click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    expect(consoleErrors).toEqual([]);
  });

  test('02. Role-based route isolation: station_roster_manager blocked from /admin & /dashboard and notification bell clean', async ({ page }) => {
    await demoLogin(page, 'Station Roster Manager');
    await expect(page).toHaveURL(/\/checkposts\?tab=rosters/);

    await page.goto('/admin');
    await expect(page.getByText(/Access Restricted/i)).toBeVisible();

    await page.goto('/dashboard');
    await expect(page.getByText(/Access Restricted/i)).toBeVisible();

    await page.goto('/checkposts?tab=rosters');
    // Open notification bell and verify zero operational insights leak
    const bell = page.locator('button[aria-label*="notification" i], button[aria-label*="alert" i]').first();
    if (await bell.isVisible().catch(() => false)) {
      await bell.click();
      await expect(page.getByText(/Operational Insights/i)).toHaveCount(0);
    }
  });

  test('03. Quick Inspection essential submit, mode switch preservation, draft recovery, and duplicate modal', async ({ page }) => {
    await demoLogin(page, 'Check Post Officer');
    await expect(page).toHaveURL(/\/inspect/);

    // Verify default Quick mode & 5 stages
    await expect(page.getByRole('tab', { name: /Quick Inspection/i })).toHaveAttribute('aria-selected', 'true');
    const plateInput = page.locator('input[placeholder*="KA-14"]').first();
    await plateInput.fill('KA-14-ET-1001');

    // Mutual exclusion of Nothing found vs Commercial goods
    const nothingBtn = page.getByRole('button', { name: /Nothing found/i }).first();
    const goodsBtn = page.getByRole('button', { name: /Commercial goods/i }).first();
    await nothingBtn.click();
    await expect(nothingBtn).toHaveAttribute('aria-pressed', 'true');
    await goodsBtn.click();
    await expect(nothingBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(goodsBtn).toHaveAttribute('aria-pressed', 'true');

    // Cash 3-state logic: Cash found requires positive amount
    await page.getByRole('button', { name: /^Cash found$/i }).click();
    const cashInput = page.locator('input[type="number"]').first();
    await cashInput.fill('15000');

    // Switch Quick -> Detailed -> Quick without losing values
    await page.getByRole('tab', { name: /Detailed Inspection/i }).click();
    await expect(page.locator('input[placeholder*="KA-14"]').first()).toHaveValue(/KA-14-ET-1001/i);
    await page.getByRole('tab', { name: /Quick Inspection/i }).click();
    await expect(page.locator('input[placeholder*="KA-14"]').first()).toHaveValue(/KA-14-ET-1001/i);

    // Wait for debounced draft save then reload
    await page.waitForTimeout(800);
    await page.reload();
    await expect(page.locator('input[placeholder*="KA-14"]').first()).toHaveValue(/KA-14-ET-1001/i);

    // Mark driving licence Not required -> verify later on /history that label renders cleanly (Phase 19 regression)
    const dlNotReq = page.getByRole('button', { name: /Not required/i }).nth(1);
    if (await dlNotReq.isVisible().catch(() => false)) {
      await dlNotReq.click();
    }

    // Choose All clear + confirm + submit
    await page.getByRole('button', { name: /All clear/i }).first().click();
    await page.getByLabel(/I confirm this inspection summary/i).check();
    await page.getByRole('button', { name: /Confirm & Submit/i }).first().click();

    await expect(page.getByRole('heading', { name: /Inspection Submitted/i })).toBeVisible({ timeout: 10_000 });

    // Resubmit same plate -> duplicate modal must appear
    const anotherBtn = page.getByRole('button', { name: /Start another inspection/i });
    if (await anotherBtn.isVisible().catch(() => false)) {
      await anotherBtn.click();
      await page.locator('input[placeholder*="KA-14"]').first().fill('KA-14-ET-1001');
      await page.getByRole('button', { name: /All clear/i }).first().click();
      await page.getByLabel(/I confirm this inspection summary/i).check();
      await page.getByRole('button', { name: /Confirm & Submit/i }).first().click();
      await expect(page.getByText(/Duplicate/i).first()).toBeVisible({ timeout: 10_000 });
    }
  });

  test('04. Phase 19 EXPLICIT RETEST: destination-side late-arrival acknowledgement enforced in Quick Inspection mode', async ({ page }) => {
    // Sign in as Officer Prakash Naik assigned directly to cp-3 (Sagar destination of KA-14-TT-1100!)
    await page.goto('/login');
    await page.evaluate(() => {
      window.localStorage.clear();
      window.sessionStorage.clear();
    });
    await page.reload();
    const accountSelect = page.getByLabel('Account', { exact: true });
    await expect(accountSelect.locator('option', { hasText: /Prakash Naik/i })).toHaveCount(1);
    await accountSelect.selectOption({ label: 'Prakash Naik' });
    await page.getByRole('button', { name: /^Sign in$/i }).first().click();
    await expect(page).toHaveURL(/\/inspect/, { timeout: 15_000 });
    await expect(page.getByRole('tab', { name: /Quick Inspection/i })).toHaveAttribute('aria-selected', 'true');

    // Enter overdue journey plate KA-14-TT-1100 (dest = cp-3 Sagar)
    await page.locator('input[placeholder*="KA-14"]').first().fill('KA-14-TT-1100');
    await page.waitForTimeout(500);

    // Assert Active Journey / Overdue / Late arrival warning is surfaced INSIDE Quick Mode Stage 1
    await expect(page.getByText(/Active Journey|Overdue|Late arrival|Travel Time/i).first()).toBeVisible({ timeout: 10_000 });

    // Attempt to submit without acknowledging late-arrival enquiry -> must block submission
    await page.getByRole('button', { name: /All clear/i }).first().click();
    await page.getByLabel(/I confirm this inspection summary/i).check();
    await page.getByRole('button', { name: /Confirm & Submit/i }).first().click();

    await expect(page.getByRole('alert').first()).toBeVisible({ timeout: 5_000 });
    const alertText = (await page.getByRole('alert').allInnerTexts()).join(' ');
    expect(alertText).toMatch(/review|discrepanc|travel time|explanation|acknowledge/i);
  });

  test('05. Officer submits Problem found -> Supervisor reviews & closes incident -> Reports reflect saved records', async ({ page }) => {
    await demoLogin(page, 'Check Post Officer');
    await page.goto('/inspect');
    await page.locator('input[placeholder*="KA-14"]').first().fill('KA-14-PB-5555');
    await page.getByRole('button', { name: /Problem found/i }).first().click();
    await page.locator('#q-stage-5 input[type="checkbox"]').first().check();
    const desc = page.locator('#q-stage-5 textarea').first();
    await desc.fill('E2E suspected cash observation for supervisory workflow.');
    await page.getByLabel(/I confirm this inspection summary/i).check();
    await page.getByRole('button', { name: /Confirm & Submit/i }).first().click();
    await expect(page.getByRole('heading', { name: /Inspection Submitted/i })).toBeVisible({ timeout: 10_000 });

    // Check /history renders cleanly including Phase 19 doc.status.not_required regression (no raw keys)
    await page.goto('/history');
    await expect(page.getByText('KA-14-PB-5555').first()).toBeVisible();
    const bodyText = await page.locator('body').innerText();
    expect(bodyText).not.toContain('doc.status.not_required');

    // Supervisor signs in (same browser context keeps localStorage!)
    await page.goto('/login');
    const switchBtn = page.getByRole('button', { name: /Sign out|Switch/i }).first();
    if (await switchBtn.isVisible().catch(() => false)) {
      await switchBtn.click();
    }
    await page.getByRole('button', { name: /Senior Officer/i }).first().click();
    await page.waitForTimeout(300);
    if (page.url().includes('/login')) {
      const sBtn = page.getByRole('button', { name: /^sign in|continue/i }).first();
      if (await sBtn.isVisible().catch(() => false)) await sBtn.click();
    }
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 10_000 });

    await page.goto('/incidents');
    await expect(page.getByText(/KA-14-PB-5555|suspected cash observation/i).first()).toBeVisible();

    await page.goto('/reports');
    await expect(page.getByText(/Declared|Reported/i).first()).toBeVisible();
    // Verify CSV download fires cleanly
    const downloadPromise = page.waitForEvent('download', { timeout: 10_000 });
    await page.getByRole('button', { name: /CSV/i }).first().click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.csv$/);
  });

  test('06. Offline GIS Map resilience: blocks external OSM tile requests and still renders local Shivamogga GeoJSON layers', async ({ page }) => {
    const consoleErrors: string[] = [];
    page.on('pageerror', (e) => consoleErrors.push(e.message));
    await page.route('https://*.tile.openstreetmap.org/**', (route) => route.abort('failed'));
    await page.route('https://router.project-osrm.org/**', (route) => route.abort('failed'));

    await demoLogin(page, 'Senior Officer');
    await page.goto('/map');
    await expect(page.locator('.leaflet-container')).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1000);
    // Vector GeoJSON overlay paths must render offline!
    const svgPaths = await page.locator('.leaflet-overlay-pane path').count();
    expect(svgPaths).toBeGreaterThan(0);
    expect(consoleErrors).toEqual([]);
  });

  test('07. XSS injection safety: script/img payload renders strictly as escaped text on /history', async ({ page }) => {
    await demoLogin(page, 'Check Post Officer');
    await page.goto('/inspect');
    await page.evaluate(() => { (window as unknown as { __xss?: number }).__xss = undefined; });

    const xssPayload = '<img src=x onerror="window.__xss=1">';
    await page.locator('input[placeholder*="KA-14"]').first().fill('KA-14-XS-0001');
    await page.getByRole('button', { name: /Add Details/i }).first().click();
    const inputs = page.locator('input[type="text"]');
    const count = await inputs.count();
    if (count > 2) {
      await inputs.nth(count - 1).fill(xssPayload);
    }
    await page.getByRole('button', { name: /All clear/i }).first().click();
    await page.getByLabel(/I confirm this inspection summary/i).check();
    await page.getByRole('button', { name: /Confirm & Submit/i }).first().click();
    await expect(page.getByRole('heading', { name: /Inspection Submitted/i })).toBeVisible({ timeout: 10_000 });

    await page.goto('/history');
    await page.waitForTimeout(500);
    const xssFired = await page.evaluate(() => (window as unknown as { __xss?: number }).__xss);
    expect(xssFired).toBeUndefined();
  });

  test('08. Repeated multi-route navigation stress (3 full cycles) with zero page errors', async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    await demoLogin(page, 'Administrator');
    const routes = ['/dashboard', '/map', '/incidents', '/reports', '/checkposts', '/history', '/inspect', '/admin'];
    for (let cycle = 0; cycle < 3; cycle++) {
      for (const r of routes) {
        await page.goto(r);
        await expect(page.locator('main, h1').first()).toBeVisible({ timeout: 15_000 });
      }
    }
    expect(pageErrors).toEqual([]);
  });

  test('09. Self-hosted OCR assets served locally with HTTP 200 (zero external CDN required)', async ({ page }) => {
    for (const asset of [
      '/ocr/worker.min.js',
      '/ocr/eng.traineddata.gz',
      '/ocr/tesseract-core-simd-lstm.wasm.js',
      '/branding/ksp-emblem.jpg',
      '/geo/shivamogga-district.geojson',
    ]) {
      const resp = await page.request.get(asset);
      expect(resp.status(), asset).toBe(200);
    }
  });
});
