// Renders the video title and end cards to 1920x1080 PNGs. Usage: node docs/video/render-cards.mjs
import { chromium } from '@playwright/test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const browser = await chromium.launch({ channel: 'msedge' });
const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
await page.goto(pathToFileURL(path.join(dir, 'cards.html')).href);
await page.evaluate(() => document.fonts.ready);
await page.locator('#title').screenshot({ path: path.join(dir, '01-title-card.png') });
await page.locator('#end').screenshot({ path: path.join(dir, '99-end-card.png') });
await browser.close();
console.log('rendered');
