import { strict as assert } from 'node:assert';
import path from 'node:path';
import type { Browser, Page } from 'puppeteer';
import { launchBrowser } from './util';
import type { WCAGOptions, WCAGTechniquesRunner } from '../src/WcagTechniquesRunner';

describe('WCAG 2.2 web profile', function () {
  this.timeout(30000);
  let browser: Browser;
  let page: Page;
  before(async () => {
    browser = await launchBrowser();
    page = await browser.newPage();
    await page.addScriptTag({ path: path.resolve(__dirname, '../dist/__webpack/wcag.bundle.js') });
  });
  after(async () => { await browser?.close(); });

  async function run(options: WCAGOptions = {}) {
    return page.evaluate(config => {
      const Runner = (window as unknown as { WCAGTechniquesRunner: typeof WCAGTechniquesRunner }).WCAGTechniquesRunner;
      return new Runner(config, 'en').test({}).getReport().assertions;
    }, { wcagVersion: '2.2' as const, wcag22Only: true, ...options });
  }

  it('respects levels, exclusions and opt-in without leaking state', async () => {
    assert.equal(Object.keys(await run()).length, 9);
    assert.equal(Object.keys(await run({ levels: ['A'] })).length, 2);
    assert.equal(Object.keys(await run({ levels: ['A', 'AA'], exclude: ['2.5.8'] })).length, 5);
    const legacy = await page.evaluate(() => {
      const Runner = (window as unknown as { WCAGTechniquesRunner: typeof WCAGTechniquesRunner }).WCAGTechniquesRunner;
      const runner = new Runner({}, 'en');
      return Object.keys(Reflect.get(runner, 'tester').getAllToExecute());
    });
    assert.ok(legacy.includes('QW-WCAG-T35'));
    assert.ok(!legacy.some(code => code.startsWith('QW-WCAG-22-')));
  });

  it('does not attribute generic validation errors to 4.1.2 or alter the legacy profile', async () => {
    const outcomes = await page.evaluate(() => {
      const Runner = (window as unknown as { WCAGTechniquesRunner: typeof WCAGTechniquesRunner }).WCAGTechniquesRunner;
      return (['2.1', '2.2', '2.1'] as const).map(wcagVersion => {
        const runner = new Runner({ wcagVersion }, 'en');
        const codes = Object.keys(Reflect.get(runner, 'tester').getAllToExecute());
        runner.configure({ exclude: codes.filter(code => code !== 'QW-WCAG-T16') });
        const assertions = runner.test({ validation: { messages: [
          { type: 'error', message: 'Stray end tag div.', url: 'https://example.test/', extract: '</div>' }
        ] } }).getReport().assertions;
        return assertions['QW-WCAG-T16']?.metadata.outcome ?? null;
      });
    });
    assert.deepEqual(outcomes, ['failed', null, 'failed']);
  });

  it('checks size, spacing and possible inline exceptions', async () => {
    await page.setContent(`<style>button {width:12px;height:12px;padding:0;border:0;vertical-align:top}</style>
      <button>A</button><button>B</button><button style="margin-left:60px">C</button>
      <button style="margin-left:60px;width:24px;height:24px">D</button><button style="width:40px;height:40px">E</button>
      <p><a href="#a">a</a><a href="#b">b</a></p>
      <p><button style="pointer-events:none">F</button><button>G</button></p>`);
    const rule = (await run())['QW-WCAG-22-258'];
    assert.equal(rule.metadata.failed, 2);
    assert.equal(rule.metadata.passed, 4);
    assert.equal(rule.metadata.warning, 2);
  });

  it('requests review for clipped targets, clipped ancestors and uncertain spacing', async () => {
    await page.setContent(`<style>button {position:absolute;top:10px;width:24px;height:24px;padding:0;border:0}</style>
      <button style="left:0;clip-path:circle(5px)">A</button><button style="left:12px;clip-path:circle(5px)">B</button>
      <button style="left:36px;width:12px">C</button><div style="clip-path:circle(5px)"><button style="left:80px">D</button></div>
      <button style="left:150px;width:12px">E</button><button style="left:174px;width:12px">F</button>`);
    const rule = (await run())['QW-WCAG-22-258'];
    assert.deepEqual(rule.results.map(result => result.resultCode), ['W1', 'W1', 'W1', 'W1', 'P1', 'P1']);
  });

  it('reviews only targets cut by overflow bounds, including nested ancestors', async () => {
    await page.setContent(`<style>body {display:flex;gap:2px;margin:0} div {width:10px;height:10px;overflow:hidden}
      button {display:block;width:24px;height:24px;padding:0;border:0}</style>
      <div><section><button>A</button></section></div><div style="overflow:clip"><button>B</button></div>
      <div style="width:24px;height:24px"><button>C</button></div>`);
    const rule = (await run())['QW-WCAG-22-258'];
    assert.deepEqual(rule.results.map(result => result.resultCode), ['W1', 'W1', 'P1']);
  });

  it('distinguishes partial from complete obstruction on a keyboard checkpoint', async () => {
    await page.setContent('<button style="width:100px;height:40px">Focus</button><div style="position:fixed;inset:0;width:55px;background:black"></div>');
    assert.equal((await run())['QW-WCAG-22-2411'].results.length, 0);
    await page.keyboard.press('Tab');
    const partial = await run();
    assert.equal(partial['QW-WCAG-22-2411'].metadata.passed, 1);
    assert.equal(partial['QW-WCAG-22-2412'].metadata.warning, 1);
    assert.equal(partial['QW-WCAG-22-2413'].metadata.warning, 1);
    await page.$eval('div', element => { element.style.width = '200px'; });
    assert.equal((await run())['QW-WCAG-22-2411'].metadata.warning, 1);
  });

  it('distinguishes pointer-transparent covers from visually transparent layers', async () => {
    await page.setContent(`<button style="width:100px;height:40px">Focus</button>
      <div style="position:fixed;inset:0;background:black;pointer-events:none"><span></span></div>`);
    await page.keyboard.press('Tab');
    const covered = await run();
    await page.$eval('div', layer => {
      layer.style.pointerEvents = 'auto';
      layer.style.opacity = '0';
      layer.firstElementChild?.setAttribute('style', 'position:fixed;inset:0;background:black');
    });
    const transparent = await run();
    for (const code of ['QW-WCAG-22-2411', 'QW-WCAG-22-2412']) {
      assert.equal(covered[code].results[0].resultCode, 'W1');
      assert.equal(transparent[code].results[0].resultCode, 'P1');
    }
  });

  it('reviews pointer-transparent pseudo covers without flagging hidden or distant ones', async () => {
    await page.setContent(`<style>body::after, main::before {content:'';pointer-events:none;inset:0;
        background:black;z-index:999;display:none} body::after {position:fixed} main::before {position:absolute}
      body.fixed::after, body.distant::after, body.transparent::after, body.absolute main::before {display:block}
      body.distant::after {top:300px} body.transparent::after {opacity:0}</style><main><button>Focus</button></main>`);
    await page.keyboard.press('Tab');
    for (const state of ['', 'fixed', 'absolute', 'transparent', 'distant']) {
      await page.evaluate(value => { document.body.className = value; }, state);
      const assertions = await run();
      for (const code of ['QW-WCAG-22-2411', 'QW-WCAG-22-2412']) {
        assert.equal(assertions[code].results[0].resultCode, ['fixed', 'absolute'].includes(state) ? 'W1' : 'P1', state);
      }
    }
  });

  it('recognizes Finnish help labels at Unicode word boundaries', async () => {
    await page.setContent(`<header><a href="#a">Ohje</a><a href="#b">Ohjeet</a></header>
      <footer><a href="#c">Ota yhteyttä!</a><a href="#d">Ohjeistus</a><a href="#e">Äohje</a></footer>`);
    const rule = (await run())['QW-WCAG-22-326'];
    assert.deepEqual(rule.results.map(result => result.attributes[0]), ['help:header', 'help:header', 'help:footer']);
  });

  it('requests human review without exporting input values', async () => {
    await page.setContent('<div draggable="true">item</div><a href="mailto:test@example.org">Help</a><input autocomplete="email"><input autocomplete="email"><input type="password" value="sensitive-test-value" onpaste="return false">');
    const assertions = await run();
    for (const id of ['257', '326', '337', '338', '339']) {
      assert.equal(assertions[`QW-WCAG-22-${id}`].metadata.outcome, 'warning');
    }
    assert.equal(assertions['QW-WCAG-22-337'].results[1].resultCode, 'W2');
    assert.equal(assertions['QW-WCAG-22-338'].results[0].resultCode, 'W2');
    assert.ok(!JSON.stringify(assertions).includes('sensitive-test-value'));
  });
});
