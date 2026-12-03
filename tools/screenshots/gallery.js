const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({viewport:{width:1440,height:900}, locale:"en-US", colorScheme:"dark", deviceScaleFactor:1});
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  const out = require('path').join(__dirname, '..', '..', 'assets', 'gallery') + '/';
  await p.goto('http://localhost:5092/'); await p.waitForTimeout(2500);
  await p.screenshot({path: out + '1.png'});
  await p.evaluate(() => document.querySelector('.charts').scrollIntoView({block:'center'})); await p.waitForTimeout(300);
  await p.hover('#chDays svg', {position:{x:290, y:60}}).catch(()=>{}); await p.waitForTimeout(300);
  await p.screenshot({path: out + '2.png'});
  await p.evaluate(() => scrollTo(0, 0)); await p.click('#gear'); await p.waitForTimeout(800);
  await p.evaluate(() => document.querySelector('[data-i=n_title]').scrollIntoView({block:'start'})); await p.evaluate(() => scrollBy(0, -20));
  await p.waitForTimeout(300);
  await p.screenshot({path: out + '3.png'});
  console.log('errors', JSON.stringify(errs)); await b.close();
})();
