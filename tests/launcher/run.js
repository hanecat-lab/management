// ランチャー（launcher.html）の動きのテスト。使い方は README.md
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');

const args = process.argv.slice(2), opt = k => { const i = args.indexOf(k); return i < 0 ? null : args[i + 1]; };
const TARGET = path.resolve(opt('--target') || path.join(__dirname, '../../launcher.html'));
const ONLY = opt('--only') && opt('--only').split(','), PAGES = 4;   // 同時に開く画面の数

// ===== 仮のデータ =====  本0〜本7: 本0〜2 は改訂あり（本2 は前日）、本1 はよく使う、本5・6 はシークレット、本7 は隠した本
const id = n => `r/a${n}.html`;
function seed(o) {
  const N = Date.now(), D = 864e5, today = new Date().toDateString();
  localStorage.clear();
  cache.apps = {}; cache.repos = ['r']; cache.checkedAt = N;
  for (let i = 0; i < 8; i++) {
    const id = `r/a${i}.html`;
    cache.apps[id] = { id, repo: 'r', path: `a${i}.html`, title: '本' + i, name: '本' + i, url: `/a${i}.html`, revised: [N - 1000, N - 2000, N - D, 0, 0, N, 0, N][i] };
  }
  Object.assign(state, {
    order: [], favs: ['r/a1.html'], names: {}, hidden: { 'r/a7.html': true }, recent: [], tab: '', memos: {}, opens: {}, log: {}, view: 'shelf',
    folders: [{ id: 's', name: 'ひみつ', secret: true }], folderOf: { 'r/a5.html': 's', 'r/a6.html': 's' }, secretWord: 'ひみつ',
    cat: true, den: { pos: 'top', items: ['auto'] }, gift: null, gifts: [], giftDay: today, met: [N, N, N, N],   // 今日のお届けと、2匹が会うのは済んだことにする
  }, o || {});
  saveCache(); saveState();
}

// ===== 画面の操作 =====
async function open(ctx, { state: st, query = '', tab, rest } = {}) {
  const p = await ctx.newPage(); p.errs = [];
  p.on('pageerror', e => p.errs.push(e.message));
  const go = async () => { await p.goto(ctx.base + '/launcher.html' + query, { waitUntil: 'domcontentloaded' }); await p.waitForFunction(() => typeof cats !== 'undefined' && document.querySelector('#tabs .tab')); };
  await go(); await p.evaluate(seed, st); await go();
  await p.evaluate(() => { meetWait = strollWait = 9999; });   // 気まぐれな散歩で結果が変わらないようにする
  if (tab) await p.click(`#tabs [data-tab="${tab}"]`);
  if (rest) await p.evaluate(r => cats.forEach(c => catRest(c, r, true)), rest);
  return p;
}
const wait = (p, f, arg, ms = 25000) => p.waitForFunction(f, arg, { timeout: ms, polling: 30 });
const book = n => `#list .app[data-id="${id(n)}"]`;
const quiet = p => wait(p, () => !document.querySelector('#bookFx').classList.contains('show'));
async function pull(p, n) {   // 棚の本を押して、見開きまで待つ
  await p.locator(book(n)).first().click();
  await wait(p, () => bookState && bookState.phase === 'spread');
}
async function use(p, n) {   // 本を開いて、アプリを出す
  await pull(p, n); await p.evaluate(() => useBook());
  await wait(p, () => current && document.getElementById('fbtns').classList.contains('show'));
}
async function back(p) {   // アプリから戻る。戻る間のいちばん薄い瞬間と、猫が運ぶ様子を記録する
  await p.evaluate(() => {
    const t0 = performance.now(), r = window.rec = { op: 1, at: {} };
    closeApp();
    (function look() {
      const bk = document.querySelector('#bookFx .bk'); if (bk) r.op = Math.min(r.op, +getComputedStyle(bk).opacity);
      const s = document.querySelector('#bookFx').classList.contains('show') ? 'fx' : tidies.length ? tidies[0].phase : 'none';
      if (!(s in r.at)) r.at[s] = performance.now() - t0;
      if (s !== 'none') requestAnimationFrame(look);
    })();
  });
}
const carried = async p => { await quiet(p); await wait(p, () => 'none' in rec.at); return p.evaluate(() => ({ ...rec, left: document.querySelectorAll('.tidy').length })); };
const titles = p => p.evaluate(() => [...document.querySelectorAll('#list .app[data-id]')].filter(e => !e.closest('.gift-lane')).map(e => '本' + e.dataset.id.match(/\d/)[0]).join());
const tabs = p => p.evaluate(() => [...document.querySelectorAll('#tabs .tab')].map(e => e.textContent));
const shown = (p, n) => p.evaluate(s => { const e = document.querySelector(s); return !!e && getComputedStyle(e).visibility === 'visible'; }, book(n));

// ===== テスト =====  [名前, すること]。ok(内容, 合っているか, 違った時に見せる値)
const TESTS = {
  shelf: [   // ふつうの棚
    ...['fav', 'all', 'recent'].map(tab => [`本を使って戻すと、元の場所に収まる（${tab}）`, async (ctx, ok) => {
      const p = await open(ctx, { tab, state: { recent: [{ id: id(1), t: Date.now() - 1000 }] } });
      await use(p, 1); await back(p); await quiet(p);
      ok('棚に本が見えている', await shown(p, 1));
      ok('途中で薄くならない', (await p.evaluate(() => rec.op)) > .99);
      ok('猫には渡さない', await p.evaluate(() => !tidies.length));
      ok('開いた日が残る', await p.evaluate(i => state.opens[i].length === 1 && state.recent[0].id === i, id(1)));
      return p;
    }]),
    ['使わずに棚へ戻すと、開いた記録は付かない', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' });
      await pull(p, 3); await p.click('#bookBar .main'); await quiet(p);
      ok('棚に本が見えている', await shown(p, 3));
      ok('記録が付いていない', await p.evaluate(i => !state.opens[i] && !state.recent.length, id(3)));
      return p;
    }],
    ['「隠す」は2回押すと隠れ、棚から消える', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' });
      await pull(p, 3); await p.click('#bbHide');
      ok('1回目では隠れない', await p.evaluate(i => !state.hidden[i], id(3)));
      await p.click('#bbHide'); await quiet(p);
      ok('2回目で隠れる', await p.evaluate(i => state.hidden[i] === true, id(3)));
      ok('棚にない', !(await titles(p)).includes('本3'));
      ok('猫には渡さない', await p.evaluate(() => !tidies.length));
      return p;
    }],
  ],
  revised: [   // 改訂の札
    ...['shelf', 'grid'].map(view => [`札の冊数と並び（${view}）`, async (ctx, ok) => {
      const p = await open(ctx, { tab: 'rev', state: { view } });
      const t = await tabs(p), l = await titles(p);
      ok('シークレットと隠した本を数えない', t.includes('改訂 3'), t);
      ok('見つけた日の新しい順', l === '本0,本1,本2', l);
      return p;
    }]),
    ...['back', 'sleep'].map(rest => [`閉じた本を猫が運ぶ（猫: ${rest}）`, async (ctx, ok) => {
      const p = await open(ctx, { tab: 'rev', rest });
      await use(p, 0); await back(p); const r = await carried(p), t = await tabs(p);
      ok('途中で薄くならない', r.op > .99, r);
      ok('猫がくわえて運ぶ', 'fetch' in r.at && 'back' in r.at, r);
      ok('本が残らない', r.left === 0, r);
      ok('札の冊数が減る', t.includes('改訂 2'), t);
      ok('一覧から外れる', (await titles(p)) === '本1,本2');
      return p;
    }]),
    ['続けて2冊閉じても、両方運ばれる', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'rev' });
      await use(p, 0); await back(p); await wait(p, () => tidies.some(j => j.phase === 'fetch'));
      await use(p, 1); await back(p);
      ok('2冊とも猫のところにある', await p.evaluate(() => tidies.length === 2));
      const r = await carried(p);
      ok('本が残らない', r.left === 0 && r.op > .99, r);
      return p;
    }],
    ['運んでいる途中で、札を替えても猫をいなくしても崩れない', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'rev' });
      await use(p, 0); await back(p); await wait(p, () => tidies.some(j => j.phase === 'back'));
      await p.click('#tabs [data-tab="all"]');
      ok('札を替えても運び続ける', await p.evaluate(() => tidies.length === 1));
      await p.evaluate(() => toggleCat());
      ok('猫をいなくすると、本も残らない', await p.evaluate(() => !tidies.length && !document.querySelector('.tidy')));
      return p;
    }],
    ['猫がいない時は、薄くなって消える', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'rev', state: { cat: false } });
      await use(p, 0); await back(p); const r = await carried(p);
      ok('薄くなって消える', r.op < .1 && r.left === 0, r);
      return p;
    }],
  ],
  secret: [   // シークレット
    ['合言葉を入れるまで、どこにも出ない', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' });
      ok('すべての棚にない', !/本[56]/.test(await titles(p)));
      await p.fill('#q', '本');
      ok('検索は働いている', (await titles(p)).includes('本3'));
      ok('検索しても出ない', !/本[56]/.test(await titles(p)));
      await p.fill('#q', 'ひみつ');
      ok('合言葉で出る', (await titles(p)) === '本5,本6', await titles(p));
      return p;
    }],
    ...['back', 'sleep'].map(rest => [`閉じた本を猫が急いで運ぶ（猫: ${rest}）`, async (ctx, ok) => {
      const p = await open(ctx, { tab: 'fav' });
      await p.fill('#q', 'ひみつ'); await use(p, 5);
      await back(p); await p.evaluate(r => cats.forEach(c => catRest(c, r, true)), rest);
      const r = await carried(p), took = (r.at.none - (r.at.wait || r.at.fetch)) / 1000;
      ok('途中で薄くならない', r.op > .99, r);
      ok('5秒以内に運び去る', took < 5, took);
      ok('本が残らない', r.left === 0, r);
      ok('シークレットが閉じている', await p.evaluate(() => !secretOpen()) && !/本[56]/.test(await titles(p)));
      ok('「最近」に残らない', await p.evaluate(() => !state.recent.length));
      return p;
    }]),
  ],
  gift: [   // 猫が本を持ってくる
    ['本を持ってきて、放っておくと返しに行く', async (ctx, ok) => {
      const p = await open(ctx, { query: '?gift=1', tab: 'all' });
      await wait(p, () => state.gift && !errand && document.querySelector('.gift.on'));
      const g = await p.evaluate(() => state.gift.id);
      ok('隠した本とシークレットは持ってこない', ![5, 6, 7].map(id).includes(g), g);
      await wait(p, () => cats.every(c => !c.walking)); await p.evaluate(() => { giftSeen = 9999; });
      await wait(p, () => errand && errand.phase === 'back'); await wait(p, () => !errand);
      ok('返し終えると、本が残らない', await p.evaluate(() => !state.gift && !giftLane));
      return p;
    }],
  ],
};

(async () => {
  const srv = http.createServer((q, r) => {
    const u = q.url.split('?')[0];
    if (u === '/launcher.html') { r.setHeader('Content-Type', 'text/html; charset=utf-8'); return fs.createReadStream(TARGET).pipe(r); }
    const m = u.match(/^\/a(\d)\.html$/);   // 仮のアプリ。題名はランチャーが読みに来るので、本ごとに変える
    if (m) { r.setHeader('Content-Type', 'text/html; charset=utf-8'); return r.end(`<!doctype html><title>本${m[1]}</title><p>app</p>`); }
    r.statusCode = 404; r.end();
  });
  await new Promise(f => srv.listen(0, '127.0.0.1', f));
  const base = 'http://127.0.0.1:' + srv.address().port, browser = await chromium.launch(), t0 = Date.now();
  const unknown = (ONLY || []).filter(g => !TESTS[g]); if (unknown.length) { console.log('ない名前です: ' + unknown); process.exit(2); }
  const queue = Object.entries(TESTS).filter(([g]) => !ONLY || ONLY.includes(g)).flatMap(([g, l]) => l.map(([name, run]) => ({ name: `${g}: ${name}`, run })));
  const total = queue.length; let bad = 0;
  await Promise.all(Array.from({ length: PAGES }, async () => {
    for (let t; (t = queue.shift());) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 790 } }), ng = [];
      ctx.base = base; await ctx.route(u => u.origin !== base, r => r.abort());   // 外とは通信しない
      try {
        const p = await t.run(ctx, (what, pass, got) => { if (!pass) ng.push(what + (got === undefined ? '' : ' … ' + JSON.stringify(got))); });
        if (p.errs.length) ng.push('エラー … ' + p.errs.join(' / '));
      } catch (e) { ng.push('途中で止まった … ' + e.message.split('\n')[0]); }
      await ctx.close();
      if (ng.length) bad++;
      console.log((ng.length ? 'FAIL ' : 'PASS ') + t.name + ng.map(x => '\n     - ' + x).join(''));
    }
  }));
  console.log(`\n${total - bad} / ${total} PASS（${Math.round((Date.now() - t0) / 1000)}秒）`);
  await browser.close(); srv.close(); process.exit(bad ? 1 : 0);
})();
