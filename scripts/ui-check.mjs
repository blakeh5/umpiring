// Browser check: signs in as the sample admin, visits every tab at 390px and 1280px,
// in light and dark, and fails on console errors or sideways overflow.
// Run with the dev server going: node --no-warnings scripts/ui-check.mjs
import { chromium } from '/opt/npm-tools/node_modules/playwright/index.mjs';
import { mkdirSync } from 'node:fs';

const BASE = process.env.BASE || 'http://localhost:8788';
const OUT = process.env.OUT || '/home/claude/shots';
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const problems = [];

let session = null;
for (const [w, h] of [[390, 844], [1280, 900]]) {
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, storageState: session || undefined });
    const page = await ctx.newPage();
    page.on('console', (m) => { if (m.type() === 'error') problems.push(`${w}/${scheme} console: ${m.text()}`); });
    page.on('pageerror', (e) => problems.push(`${w}/${scheme} page error: ${e.message}`));
    if (!session) {
    await page.goto(BASE + '/');
    await page.waitForSelector('#email');
    await page.screenshot({ path: `${OUT}/${w}-${scheme}-signin.png` });
    await page.fill('#email', 'sam.example@example.com');
    await page.click('#f1 button[type=submit]');
    await page.waitForSelector('#f2:not([hidden])');
    const code = (await page.textContent('#msg')).match(/code is (\d{6})/)[1];
    await page.fill('#code', code);
    await page.click('#f2 button[type=submit]');
    await page.waitForSelector('.welcome');
    session = await ctx.storageState();
    }
    for (const tab of ['home', 'learn', 'training', 'training/2', 'training/3', 'training/new', 'record', 'admin', 'admin/hours', 'admin/import', 'admin/person/4', 'admin/person/new', 'settings']) {
      await page.goto(`${BASE}/#/${tab}`);
      await page.waitForTimeout(450);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (over > 1) problems.push(`${w}/${scheme} ${tab}: page is ${over}px wider than the screen`);
      await page.screenshot({ path: `${OUT}/${w}-${scheme}-${tab.replace(/\//g, '_')}.png`, fullPage: true });
    }
    // Attendance: search for someone and add them with one tap; the search box keeps focus for the next name.
    if (w === 390 && scheme === 'light') {
      await page.goto(`${BASE}/#/training/2`);
      await page.waitForSelector('#find');
      const before = Number(await page.textContent('.band .count'));
      await page.fill('#find', 'Ri');
      await page.waitForTimeout(150);
      await page.screenshot({ path: `${OUT}/390-attendance-search.png`, fullPage: false });
      await page.click('[data-add]');
      await page.waitForTimeout(300);
      const after = Number(await page.textContent('.band .count'));
      if (after !== before + 1) problems.push(`attendance add: count went ${before} -> ${after}`);
      const focused = await page.evaluate(() => document.activeElement && document.activeElement.id);
      if (focused !== 'find') problems.push('attendance add: search box lost focus');
    }
    // Sticky bar: after scrolling, the logo moves into the bar.
    await page.goto(`${BASE}/#/learn`);
    await page.waitForTimeout(300);
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(400);
    const compact = await page.evaluate(() => document.body.classList.contains('compact'));
    if (!compact) problems.push(`${w}/${scheme}: header did not shrink on scroll`);
    await page.screenshot({ path: `${OUT}/${w}-${scheme}-scrolled.png` });
    await ctx.close();
  }
}
await browser.close();
console.log(problems.length ? problems.join('\n') : 'UI check: no console errors, no overflow, sticky header works');
process.exit(problems.length ? 1 : 0);
