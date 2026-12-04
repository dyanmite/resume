// Renders docs/architecture.html to docs/Resume-Architecture.pdf and the diagram to docs/architecture.png.
// Usage: node docs/render-docs.mjs
import { chromium } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ deviceScaleFactor: 2, viewport: { width: 900, height: 1200 } });
await page.goto(pathToFileURL(path.join(dir, 'architecture.html')).href);
await page.evaluate(() => document.fonts.ready);
await page.pdf({ path: path.join(dir, 'Resume-Architecture.pdf'), format: 'A4', printBackground: true, preferCSSPageSize: true });
await page.locator('#diagram').screenshot({ path: path.join(dir, 'architecture.png') });
for (const [i, el] of (await page.locator('.page').all()).entries()) {
  await el.screenshot({ path: path.join(dir, `.preview-page-${i + 1}.png`) });
}
await browser.close();
console.log('rendered');
