/**
 * Cross-device scenarios. Each browser context has its own storage, so two
 * contexts = two devices ("Laptop A" and "Tablet B") on the same workspace.
 */
import { expect, test, type Browser, type Page } from '@playwright/test';

const code = () => 'e2e' + Math.random().toString(36).slice(2, 9);

async function device(browser: Browser, label: string, viewport = { width: 1440, height: 900 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  return { ctx, page, label };
}

async function open(page: Page, ws: string, path: string, label: string) {
  await page.goto(`/w/${ws}${path}?device=${encodeURIComponent(label)}`);
  await expect(page.getByTestId('sync-pill')).toHaveText(/Synced|conflict|need/, { timeout: 15_000 });
  await expect(page.locator('.canvas, .table').first()).toBeVisible();
}

/** Close the Resume Card if this device was offered another device's state. */
async function dismissCard(page: Page) {
  const btn = page.getByRole('button', { name: 'Start fresh' });
  await btn.waitFor({ timeout: 3000 }).then(
    () => btn.click(),
    () => {},
  );
}

const pill = (p: Page) => p.getByTestId('sync-pill');
const synced = (p: Page) => expect(pill(p)).toHaveText('Synced', { timeout: 15_000 });

async function selectWidget(page: Page, title: string) {
  await page.locator('.layers').getByRole('button', { name: title }).click();
  await expect(page.locator('[data-panel="properties"]')).toBeVisible();
}

test('1 · handoff: wizard step, inputs, drafts, cached computation and selection move to another device', async ({ browser }) => {
  const ws = code();
  const a = await device(browser, 'Laptop A');
  await open(a.page, ws, '/d/d_q3apac', 'Laptop A');

  // Unsaved draft on a widget
  await selectWidget(a.page, 'Orders by product');
  await a.page.locator('[data-resume-key="draft.w_orders_prod:title"]').last().fill('Orders by product (APAC, Q3)');

  // Wizard to step 3 with a title and a computed preview
  await a.page.getByRole('button', { name: 'Add widget' }).first().click();
  await a.page.getByRole('button', { name: /^Bar/ }).click();
  await a.page.getByRole('button', { name: 'Next' }).click();
  await a.page.getByText('Sales ledger', { exact: true }).click();
  await a.page.getByRole('button', { name: 'Next' }).click();
  await a.page.locator('[data-resume-key="wf.title"]').fill('Refunds by region');
  await a.page.locator('[data-resume-key="wf.metric"]').selectOption('refunds');
  await a.page.locator('[data-resume-key="wf.groupBy"]').selectOption('region');
  await a.page.getByRole('button', { name: 'Run preview' }).click();
  await expect(a.page.getByText(/Cached · inputs/)).toBeVisible();
  await synced(a.page);

  // Laptop A loses its connection; Tablet B opens the workspace root.
  await a.ctx.setOffline(true);
  const b = await device(browser, 'Tablet B', { width: 1024, height: 1366 });
  await open(b.page, ws, '', 'Tablet B');
  const card = b.page.getByRole('dialog', { name: 'Resume where you left off' });
  await expect(card.locator('.slip-route')).toContainText('Laptop A');
  await expect(card).toContainText('step 3/4');
  await expect(card.getByRole('heading')).toHaveText('You were editing Q3 Revenue — APAC, at step 3 of 4 (Configure) of adding a widget, with 1 unsaved change.');
  await card.getByRole('button', { name: 'Resume exactly' }).click();

  await expect(b.page).toHaveURL(new RegExp(`/w/${ws}/d/d_q3apac`));
  await expect(b.page.locator('[data-wizard-step]')).toHaveAttribute('data-wizard-step', '3');
  await expect(b.page.locator('[data-resume-key="wf.title"]')).toHaveValue('Refunds by region');
  await expect(b.page.locator('[data-cache-key="preview:d_q3apac"]')).toBeVisible();
  await expect(b.page.locator('.drafts')).toContainText('Orders by product (APAC, Q3)');
  await expect(b.page.getByRole('status').filter({ hasText: 'Fidelity' })).toContainText('Fidelity 100%');
});

test('2 · offline edits are kept locally and reach the other device on reconnect', async ({ browser }) => {
  const ws = code();
  const a = await device(browser, 'Laptop A');
  const b = await device(browser, 'Tablet B');
  await open(a.page, ws, '/d/d_emea_ops', 'Laptop A');
  await open(b.page, ws, '/d/d_emea_ops', 'Tablet B');
  await dismissCard(b.page);

  await a.ctx.setOffline(true);
  await selectWidget(a.page, 'EMEA refunds');
  await a.page.locator('[data-resume-key="draft.w_emea_refunds:title"]').last().fill('EMEA refunds (Q3)');
  await a.page.getByRole('button', { name: /^Apply/ }).click();
  await expect(pill(a.page)).toContainText('Offline');

  await expect(a.page.locator('.canvas')).toContainText('EMEA refunds (Q3)');
  await expect(b.page.locator('.canvas')).not.toContainText('EMEA refunds (Q3)');

  await a.ctx.setOffline(false);
  await expect(b.page.locator('.canvas')).toContainText('EMEA refunds (Q3)', { timeout: 15_000 });
});

test('3 · concurrent offline edits to the same field produce a Conflict Card, nothing is lost', async ({ browser }) => {
  const ws = code();
  const a = await device(browser, 'Laptop A');
  const b = await device(browser, 'Tablet B');
  await open(a.page, ws, '/d/d_board_sep', 'Laptop A');
  await open(b.page, ws, '/d/d_board_sep', 'Tablet B');
  await dismissCard(b.page);

  await a.ctx.setOffline(true);
  await b.ctx.setOffline(true);
  for (const [d, v] of [[a, 'Revenue by region (USD)'], [b, 'Regional revenue']] as const) {
    await selectWidget(d.page, 'Revenue by region');
    await d.page.locator('[data-resume-key="draft.w_board_rev:title"]').last().fill(v);
    await d.page.getByRole('button', { name: /^Apply/ }).click();
  }
  await a.ctx.setOffline(false);
  await synced(a.page);
  await b.ctx.setOffline(false);

  for (const d of [a, b]) {
    await expect(pill(d.page)).toContainText('1 conflict', { timeout: 15_000 });
    const card = d.page.getByRole('group', { name: 'Conflict on title' });
    await expect(card).toContainText('Revenue by region (USD)');
    await expect(card).toContainText('Regional revenue');
  }
  // Resolve on A → clears on B too.
  await a.page.getByRole('group', { name: 'Conflict on title' }).getByRole('button', { name: 'Keep this' }).first().click();
  await expect(pill(b.page)).not.toContainText('conflict', { timeout: 15_000 });
});

test('4 · crash mid-workflow restores the step and inputs; the API key is never captured', async ({ browser }) => {
  const ws = code();
  const a = await device(browser, 'Laptop A');
  const SECRET = ['sk', 'live', '51HqLyjWDarjtT1zdp7dc9xQ'].join('_');
  const payloads: string[] = [];
  a.page.on('request', (r) => r.url().includes('/api/') && payloads.push(r.postData() ?? ''));

  await open(a.page, ws, '/d/d_q3apac', 'Laptop A');
  await a.page.getByRole('button', { name: 'Add widget' }).first().click();
  await a.page.getByRole('button', { name: /^KPI/ }).click();
  await a.page.getByRole('button', { name: 'Next' }).click();
  await a.page.getByText('REST endpoint').click();
  await a.page.locator('[data-resume-key="wf.endpoint"]').fill('https://api.example.com/sales');
  await a.page.locator('input[type="password"]').fill(SECRET);
  await a.page.waitForTimeout(800);

  // Crash: reload without the normal save-on-exit.
  await a.page.evaluate(() => {
    window.addEventListener('pagehide', (e) => e.stopImmediatePropagation(), { capture: true });
  });
  await a.page.reload();
  await expect(a.page.locator('[data-wizard-step]')).toHaveAttribute('data-wizard-step', '2');
  await expect(a.page.locator('[data-resume-key="wf.endpoint"]')).toHaveValue('https://api.example.com/sales');
  await expect(a.page.locator('input[type="password"]')).toHaveValue('');

  const stored = await a.page.evaluate(async (wsCode) => {
    const db = await new Promise<IDBDatabase>((r) => {
      const q = indexedDB.open(`resume-${wsCode}`);
      q.onsuccess = () => r(q.result);
    });
    const all = await new Promise<unknown[]>((r) => {
      const t = db.transaction('kv').objectStore('kv').getAll();
      t.onsuccess = () => r(t.result);
    });
    return JSON.stringify(all);
  }, ws);
  expect(stored).not.toContain(SECRET);
  expect(payloads.join('\n')).not.toContain(SECRET);
  expect(payloads.join('\n')).toContain('api.example.com'); // the non-secret field was synced
});

test('5 · a queued action is quarantined if permission was revoked while offline', async ({ browser, request }) => {
  const ws = code();
  const a = await device(browser, 'Laptop A');
  await open(a.page, ws, '/d/d_q3apac', 'Laptop A');
  await a.ctx.setOffline(true);
  await a.page.getByRole('button', { name: 'Share' }).click();
  await a.page.getByText('Priya Raman').click();
  await a.page.getByRole('button', { name: /^Send to 1/ }).click();
  await expect(pill(a.page)).toContainText('Offline');

  await request.post('/api/role', { data: { ws, role: 'viewer' } });
  await a.ctx.setOffline(false);
  await expect(pill(a.page)).toContainText('1 action needs you', { timeout: 15_000 });
  await pill(a.page).click();
  await expect(a.page.locator('.outbox')).toContainText('quarantined');
  await expect(a.page.locator('.outbox')).toContainText('Your role is now viewer');
});

test('6 · a queued delete is held when another device edited the widget meanwhile', async ({ browser }) => {
  const ws = code();
  const a = await device(browser, 'Laptop A');
  const b = await device(browser, 'Tablet B');
  await open(a.page, ws, '/d/d_q3apac', 'Laptop A');
  await open(b.page, ws, '/d/d_q3apac', 'Tablet B');
  await dismissCard(b.page);

  await a.ctx.setOffline(true);
  await selectWidget(a.page, 'Refunds this quarter');
  await a.page.getByRole('button', { name: 'Delete widget' }).click();

  await selectWidget(b.page, 'Refunds this quarter');
  await b.page.locator('[data-resume-key="draft.w_refunds:title"]').last().fill('Refunds this quarter (audited)');
  await b.page.getByRole('button', { name: /^Apply/ }).click();
  await synced(b.page);

  await a.ctx.setOffline(false);
  await expect(pill(a.page)).toContainText('1 action needs you', { timeout: 15_000 });
  await pill(a.page).click();
  await expect(a.page.locator('.outbox')).toContainText('held');
  await expect(a.page.locator('.outbox')).toContainText('Edited on Tablet B');
  // The widget still exists everywhere.
  await expect(b.page.locator('[data-widget-id="w_refunds"]')).toBeVisible();
});

test('7 · two tabs on one device stay in step, even offline, and a tab offers the other tab’s newer place', async ({ browser }) => {
  const ws = code();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const t1 = await ctx.newPage();
  await open(t1, ws, '/d/d_board_sep', 'Laptop A');
  const t2 = await ctx.newPage();
  await open(t2, ws, '', 'Laptop A');

  // Offline: anything tab 2 sees must have come from tab 1 directly, not via the server.
  await ctx.setOffline(true);
  await t1.bringToFront();
  await selectWidget(t1, 'Total orders');
  await t1.locator('[data-resume-key="draft.w_board_orders:title"]').last().fill('Total orders (Q3)');
  await t1.getByRole('button', { name: /^Apply/ }).click();
  await t1.getByRole('button', { name: 'Add widget' }).first().click();
  await t1.getByRole('button', { name: /^Line/ }).click();
  await t1.getByRole('button', { name: 'Next' }).click();

  await t2.bringToFront();
  await t2.evaluate(() => window.dispatchEvent(new Event('focus')));
  const card = t2.getByRole('dialog', { name: 'Resume where you left off' });
  await expect(card).toContainText('another tab on this device');
  await card.getByRole('button', { name: 'Resume exactly' }).click();
  await expect(t2).toHaveURL(new RegExp('/d/d_board_sep'));
  await expect(t2.locator('[data-wizard-step]')).toHaveAttribute('data-wizard-step', '2');
  await expect(t2.locator('.canvas')).toContainText('Total orders (Q3)');
});
