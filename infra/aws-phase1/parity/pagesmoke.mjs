import { chromium } from 'playwright-core';
const base = process.argv[2]; const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
for (const path of (process.argv[3]||'/,/medicines,/medicines/1201,/companies,/baby-formulas,/account').split(',')) {
  const ctx = await b.newContext(); const p = await ctx.newPage(); const errs = []; const js = [];
  p.on('pageerror', e => errs.push(e.message.slice(0, 120))); p.on('console', m => { if (m.type() === 'error' && !/CORS|Failed to load resource|401|ERR_FAILED/.test(m.text())) errs.push(m.text().slice(0, 120)); });
  p.on('request', r => { if (/\/assets\/.*\.js$/.test(r.url())) js.push(r.url().split('/').pop()); });
  await p.goto(base + path, { waitUntil: 'networkidle', timeout: 60000 }).catch(e => errs.push('goto ' + e.message.slice(0, 60)));
  const text = (await p.evaluate(() => document.body.innerText)).replace(/\s+/g, ' ');
  console.log(path, '| chars', text.length, '| js', js.length, '| dataset chunk', js.some(f => f.startsWith('egyptian-medicines-dataset')), '| errors', JSON.stringify(errs.slice(0, 3)), '|', text.slice(0, 90));
  await ctx.close();
}
await b.close();
