// Renders public/favicon.svg to the PNG icons the PWA manifest and iOS need.
// Uses Playwright's Chromium: `npx playwright` or a global install.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

// CommonJS require honours NODE_PATH, so a global Playwright works too.
const { chromium } = createRequire(import.meta.url)('playwright');

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = readFileSync(join(root, 'public/favicon.svg'), 'utf8');
const square = svg.replace('rx="112"', 'rx="0"');

const targets = [
  { file: 'icons/icon-192.png', size: 192, svg },
  { file: 'icons/icon-512.png', size: 512, svg },
  // iOS rounds corners itself and maskable icons get cropped: use a square.
  { file: 'icons/apple-touch-icon.png', size: 180, svg: square },
  { file: 'icons/icon-maskable-512.png', size: 512, svg: square, pad: 0.1 },
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const t of targets) {
  const inner = t.pad ? Math.round(t.size * (1 - t.pad * 2)) : t.size;
  await page.setViewportSize({ width: t.size, height: t.size });
  await page.setContent(
    `<html><body style="margin:0;background:#0D1423;display:flex;align-items:center;justify-content:center;width:${t.size}px;height:${t.size}px">` +
      t.svg.replace('<svg ', `<svg width="${inner}" height="${inner}" `) +
      '</body></html>',
  );
  await page.screenshot({ path: join(root, 'public', t.file), omitBackground: !t.pad && t.svg === svg });
  console.log('wrote', t.file);
}
await browser.close();
