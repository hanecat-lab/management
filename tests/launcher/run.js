// ランチャー（launcher.html）の動きのテスト。使い方は README.md
const http = require('http'), fs = require('fs'), path = require('path');
const { chromium } = require('playwright');

const args = process.argv.slice(2), opt = k => { const i = args.indexOf(k); return i < 0 ? null : args[i + 1]; };
const TARGET = path.resolve(opt('--target') || path.join(__dirname, '../../launcher.html'));
const ONLY = opt('--only') && opt('--only').split(','), PAGES = 4;   // 同時に開く画面の数

// ===== 仮のデータ =====  本0〜本7: 本0〜2 は改訂あり（本2 は前日）、本1 はよく使う、本5・6 はシークレット、本7 は隠した本
const id = n => `r/a${n}.html`;
const LIVE = {};   // テストごとに、公開中のファイルの代わりをする { '/x1.html': 要求 => { body, at } }
const sha = t => require('crypto').createHash('sha1').update(`blob ${Buffer.byteLength(t)}\0${t}`).digest('hex');
const page = t => `<!doctype html><title>${t}</title><p>${t}</p>`;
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
const away = p => p.evaluate(() => {   // ホームへ出て、戻る
  for (const v of [true, false]) { Object.defineProperty(document, 'hidden', { value: v, configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }
});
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
    ['夜だけ、見開きの「このアプリを使う」を光らせる', async (ctx, ok) => {
      const lit = p => p.evaluate(() => { const g = document.querySelector('#tagGlow'), n = document.querySelector('.lt-night').style.clipPath; return [g.classList.contains('show'), n]; });
      const p = await open(ctx, { tab: 'all', query: '?light=night' }); ok('棚では光らない', !(await lit(p))[0]);
      await pull(p, 3); const [on, clip] = await lit(p); ok('見開きで光る', on && clip.startsWith('polygon'), clip);
      const r = await p.locator('.tag.use').boundingBox(), n = clip.match(/[\d.]+px [\d.]+px/g).map(x => x.split(' ').map(parseFloat)).slice(-5), xs = n.map(a => a[0]), ys = n.map(a => a[1]);
      ok('札の形に合う', [Math.min(...xs) - r.x, Math.max(...xs) - r.x - r.width, Math.min(...ys) - r.y, Math.max(...ys) - r.y - r.height].every(d => Math.abs(d) < 2), [n, r]);
      await p.mouse.click(r.x + r.width / 2, r.y + r.height / 2); await wait(p, () => bookState && bookState.phase === 'loading'); ok('押すと消える', (await lit(p)).join() === 'false,'); await wait(p, () => document.getElementById('fbtns').classList.contains('show')); await back(p); await quiet(p);
      await pull(p, 3); await p.click('#bookBar .main'); ok('棚に戻しても消える', (await lit(p)).join() === 'false,'); await quiet(p);
      const q = await open(ctx, { tab: 'all', query: '?light=day' }); await pull(q, 3); ok('昼は光らない', (await lit(q)).join() === 'false,');
      return p;
    }],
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
  hide: [   // シークレットを出したままホームへ出た時と、書き出しの画面
    ['選択・情報の画面と見開きの本も、裏に回すと閉じる', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }), left = () => p.evaluate(() => secretOpen() || !!bookState || !!document.querySelector('.sheet-bg.show, #bookFx.show, #bookBar.show') || document.body.classList.contains('bookopen'));
      await p.fill('#q', 'ひみつ'); await p.evaluate(() => openPicker('s')); await away(p); ok('選択の画面', !await left());
      await p.fill('#q', 'ひみつ'); await p.evaluate(i => openAppInfo(i), id(5)); await away(p); ok('情報の画面', !await left());
      await p.fill('#q', 'ひみつ'); await pull(p, 5); await away(p); ok('見開きの本', !await left());
      await p.fill('#q', 'ひみつ'); await p.locator(book(6)).first().click(); await p.waitForTimeout(300); await away(p); await p.waitForTimeout(3500); ok('取り出している途中の本', !await left());
      ok('棚にも出ていない', !/本[56]/.test(await titles(p)));
      await pull(p, 3); await away(p); ok('ふつうの本は、開いたまま', await p.evaluate(() => bookState.phase === 'spread'));
      return p;
    }],
    ['シークレットのアプリを使っている間は、そのまま続けられる', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }); await p.fill('#q', 'ひみつ'); await use(p, 5); await away(p);
      ok('アプリは出たまま', await p.evaluate(i => current.id === i && !!document.querySelector('#frameWrap.show iframe'), id(5)));
      await back(p); await carried(p); ok('閉じると隠れている', !/本[56]/.test(await titles(p)));
      return p;
    }],
    ['書き出しの画面に、シークレットのアプリの名前を出さない', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' });
      const [a, b] = await p.evaluate(async () => {
        for (const f of ['photo-location', 'photo-exhibition', 'komichi']) cache.apps[`r/${f}.html`] = { id: `r/${f}.html`, repo: 'r', path: f + '.html', title: f, url: '/x.html' };
        let db = await locDb(true); await photoRun(db, 'readwrite', s => { s.put({ json: '{"records":[],"folders":[]}', savedAt: 5, mirrorAt: 0 }, 'state'); }, LOC_STORE); db.close();
        db = await expoDb(true); await photoRun(db, 'readwrite', s => { s.put({ id: 'p', blob: null }); }, EXPO_STORE); db.close();
        const text = async () => { await openFullBackup(); return document.getElementById('editBody').innerText; }, before = await text();
        for (const f of ['photo-location', 'photo-exhibition', 'komichi']) state.folderOf[`r/${f}.html`] = 's';
        const real = readPhotos; readPhotos = async () => { throw new Error('x'); }; const after = await text(); readPhotos = real; return [before, after];
      });
      ok('ふつうは名前が出る', /photo-location の記録の本体/.test(a) && /展示の写真 1枚/.test(a), a); ok('シークレットなら出ない', !/photo-|展示|komichi/.test(b) && b.includes('シークレットの本のデータ'), b);
      return p;
    }],
  ],
  refresh: [   // 一覧の更新・札
    ['更新している間に開いた本に、改訂が戻らない', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' });
      const r = await p.evaluate(async ([a0, a1, a3]) => {
        Object.values(cache.apps).forEach(a => { a.sha = 's'; a.metaSha = 's'; a.metaVer = META_VER; }); cache.apps[a3].firstSeen = Date.now(); cache.apps[a3].spine = 'hsl(1, 2%, 40%)'; cache.apps[a3].spineTc = '#fff';
        const wait = ms => new Promise(r => setTimeout(r, ms)), n = Object.values(cache.apps).map(a => ({ type: 'blob', path: a.path, sha: a.id === a1 ? 'new' : 's' })); fetchMeta = async () => true;
        gh = async x => { await wait(150); return x.startsWith('/users') ? ['r', 'z'].map(name => ({ name, has_pages: true, default_branch: 'main' })) : { tree: x.includes('/z/') ? [] : n }; };
        const job = refresh(true); await wait(370); openApp(a0); await job; closeApp();   // r を集め終え、z を集めている間に開く
        const colors = [...document.querySelectorAll('#list .app[data-id="' + a3 + '"]')].map(e => e.style.getPropertyValue('--c'));
        bookState = { a: { ...cache.apps[a3] }, phase: 'x' }; launchApp(bookState.a, false); bookState = null;   // 見開きの間に入れ替わった本
        return { a0: cache.apps[a0].revised, a1: cache.apps[a1].revised, a3: cache.apps[a3].firstSeen, spine: cache.apps[a3].spine, want: fadeColor('hsl(1, 2%, 40%)'), colors };
      }, [id(0), id(1), id(3)]);
      ok('開いた本の印は外れたまま', r.a0 === 0, r); ok('中身の変わった本には付く', r.a1 > Date.now() - 20000, r);
      ok('背の色を引き継ぐ', r.spine === 'hsl(1, 2%, 40%)' && r.colors.length && r.colors.every(c => c.replace(/\s/g, '') === r.want.replace(/\s/g, '')), r); ok('見開きの間に入れ替わっても、NEW が外れる', r.a3 === 0, r);
      return p;
    }],
    ['フォルダーに入れていないアプリを、まとめてフォルダーへ移す', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all', state: { folders: [{ id: 's', name: 'ひみつ', secret: true }, { id: 'w', name: '仕事', memo: '' }], folderOf: { 'r/a5.html': 's', 'r/a6.html': 's', 'r/a0.html': 'w' } } }), said = []; let name = '';
      p.on('dialog', d => { said.push(d.message()); return d.type() === 'prompt' ? (name ? d.accept(name) : d.dismiss()) : d.accept(); });
      const list = () => p.evaluate(() => [...document.querySelectorAll('#pickList input')].map(x => x.value.match(/\d/)[0]).sort().join('')), to = () => p.evaluate(() => JSON.stringify(state.folderOf));
      const go = () => p.click('.loose-head button'), first = await to();
      await go(); ok('フォルダーに入れていない本だけが並ぶ（シークレット・隠した本は出ない）', await list() === '1234', await list());
      const o = await p.evaluate(() => [...document.querySelectorAll('#pickTo option')].map(x => x.textContent)); ok('移す先に、シークレットは出ない', o.join() === '選んでください,仕事,＋ 新しいフォルダーを作る', o);
      await p.click('#pickOk'); await p.check(`#pickList input[value="${id(1)}"]`); await p.click('#pickOk');
      ok('選び忘れを知らせ、移さない', said.length === 2 && said[0].includes('アプリを選んで') && said[1].includes('フォルダーを選んで') && await to() === first, said);
      await p.check(`#pickList input[value="${id(3)}"]`); ok('選んだ数が出る', await p.textContent('#pickOk') === '移す（2件）');
      await p.selectOption('#pickTo', 'w'); await p.click('#pickOk');
      ok('選んだ本が移る', await p.evaluate(([a, b]) => state.folderOf[a] === 'w' && state.folderOf[b] === 'w', [id(1), id(3)]) && !(await p.isVisible('#pickBg')));
      await go(); ok('移した本は、もう並ばない', await list() === '24', await list());
      await p.check(`#pickList input[value="${id(2)}"]`); await p.selectOption('#pickTo', '__new'); await p.click('#pickOk'); ok('名前を入れなければ、そのまま', await p.isVisible('#pickBg') && await p.evaluate(() => state.folders.length === 2));
      name = '趣味'; await p.click('#pickOk'); ok('新しいフォルダーを作って移せる', await p.evaluate(i => folderById(state.folderOf[i]).name === '趣味', id(2)));
      await p.evaluate(() => openPicker('w')); const row = await p.locator('#pickList .prow').first().boundingBox(); ok('チェック欄・アイコン・名前が1行に並ぶ', row.height < 75, row); const head = await p.locator('#pickBg .sticky-head').boundingBox(); ok('1件目が見出しに隠れない', row.y >= head.y + head.height - 1, [row, head]); ok('これまでの選択の画面も使える', await p.textContent('#pickOk') === '決定' && !(await p.isVisible('#pickTo')) && await p.evaluate(() => document.querySelectorAll('#pickList input:checked').length === 3));
      await p.click('#pickOk'); ok('決定しても、中身はそのまま', await p.evaluate(() => Object.values(state.folderOf).filter(x => x === 'w').length === 3));
      return p;
    }],
    ['検索中に札を押すと、検索を消してその棚を出す', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }); await p.fill('#q', '本3'); await p.click('#tabs [data-tab="fav"]');
      ok('よく使うの棚が出る', (await titles(p)) === '本1' && (await p.inputValue('#q')) === '', await titles(p));
      await p.fill('#q', 'ひみつ'); await p.click('#tabs [data-tab="all"]'); ok('シークレットは隠れる', !/本[56]/.test(await titles(p)));
      return p;
    }],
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
  changes: [   // 改訂の中身
    ['改訂の本を開くと、前に開いた後の変更が出る', async (ctx, ok) => {
      const c = (msg, h, n = 1) => ({ parents: Array(n).fill({}), commit: { message: msg, committer: { date: new Date(Date.now() - h * 36e5).toISOString() } } }), asked = [];
      await ctx.route(/api\.github\.com.*commits/, r => { asked.push(r.request().url()); r.fulfill({ json: [c('chore: auto-stamp version [skip ci]', 1), c('本0: ボタンを大きくする\n\n詳しい説明', 2), c('Merge branch', 3, 2), c('本0 の色を変える', 3), c('Add files via upload', 4)] }); });
      const p = await open(ctx, { tab: 'rev', state: { opens: { [id(0)]: [Date.now() - 864e5] } } });
      await pull(p, 0); await wait(p, () => document.querySelector('.slip u'));
      const t = await p.evaluate(() => document.querySelector('.slip').innerText);
      ok('版の番号付けと、まとめるだけの記録は数えない', t.includes('3件') && !/auto-stamp|Merge/.test(t), t);
      ok('アプリ名を省き、1行目だけを出す', t.includes('ボタンを大きくする') && t.includes('色を変える') && !/本0|詳しい/.test(t), t);
      ok('説明のない更新は、そう出す', t.includes('説明は書かれていません'), t);
      ok('前に開いた日より後を聞く', /since=/.test(asked[0]), asked);
      const b = await p.locator('.slip').boundingBox(); await p.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
      ok('押すと一覧が出る', await p.evaluate(() => document.querySelectorAll('#editBg.show .revlist > div').length === 3));
      return p;
    }],
    ['読めない時は紙を抜き、ふつうの本には挟まない', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' });
      await pull(p, 0); await wait(p, () => !document.querySelector('.slip')); ok('アプリは使える', await p.evaluate(() => !!document.querySelector('.tag.use')));
      await p.click('#bookBar .main'); await quiet(p); await pull(p, 3);
      ok('改訂のない本には挟まない', await p.evaluate(() => !document.querySelector('.slip')));
      return p;
    }],
  ],
  fresh: [   // 最新の版で開く
    ...['shelf', 'grid'].flatMap(view => [['new', '最新なら、知らせを出さずに開く'], ['stale', '控えが古ければ、読み直して最新にする'], ['old', '公開の途中なら知らせ、次も確かめる'],
      ['newer', '一覧より新しい版が届いても、途中とは言わない'], ['unknown', '確かめられなくても開く']].map(([kind, name]) => [`${name}（${view}）`, async (ctx, ok) => {
      const u = `/x-${view}-${kind}.html`, OLD = { body: page('前の版'), at: Date.now() - 864e5 }, NEW = { body: page('新しい版'), at: Date.now() - 6e4 }; let frames = 0, asked = 0;
      LIVE[u] = q => { const inFrame = q.headers['sec-fetch-dest'] === 'iframe'; if (inFrame) frames++;
        return kind === 'old' || kind === 'unknown' || (kind === 'stale' && inFrame && frames === 1) ? OLD : NEW; };   // stale: 開く画面だけ、初めは古い控えが出る
      await ctx.route(/api\.github\.com.*trees/, r => { asked++; return kind === 'unknown' ? r.abort() : r.fulfill({ json: { tree: [{ path: 'a0.html', sha: sha(NEW.body) }] } }); });
      const p = await open(ctx, { tab: 'rev', state: { view } });
      await p.evaluate(([i, url, s]) => { Object.assign(cache.apps[i], { url, sha: s }); saveCache(); }, [id(0), u, kind === 'newer' ? 'f'.repeat(40) : sha(NEW.body)]);
      if (view === 'grid') await p.locator(book(0)).first().click(); else await use(p, 0);
      const want = kind === 'old' || kind === 'unknown' ? '前の版' : '新しい版';
      await wait(p, t => { try { return document.querySelector('#frameWrap iframe').contentDocument.title === t; } catch (e) { return false; } }, want);
      if (want === '前の版') await wait(p, () => document.querySelector('#verNote.show') && !/取り寄せ/.test(document.querySelector('#verNote').textContent));
      else await wait(p, i => cache.apps[i].unsure === 0, id(0));
      const n = await p.evaluate(() => { const e = document.querySelector('#verNote'); return e.classList.contains('show') ? e.textContent : ''; });
      ok('知らせ', kind === 'old' ? n.includes('公開の途中') : kind === 'unknown' ? n.includes('確かめられませんでした') : !n, n);
      ok('読み込みは、古い控えの時だけ2回', frames === (kind === 'stale' ? 2 : 1), frames);
      ok('GitHub に聞くのは、合わない時だけ', asked === (kind === 'new' || kind === 'stale' ? 0 : 1), asked);
      ok('まだの時は、次も確かめる', await p.evaluate(([i, w]) => !!cache.apps[i].unsure === w, [id(0), want === '前の版']));
      ok('札の冊数が減る', (await tabs(p)).includes('改訂 2'));
      await p.evaluate(() => closeApp()); ok('閉じると知らせも消える', await p.evaluate(() => !current && !document.querySelector('#verNote.show')));
      return p;
    }])),
    ...[['dev', 'const APP_VERSION="dev"', true, 0, 0], ['日付', 'const APP_VERSION = "20260703-020824"', true, 1, 1], ['途中', 'const APP_VERSION="20260703-020824"', false, 1, 1]].map(([kind, line, done, trees, blobs]) =>
      [`公開する時だけ番号が付くアプリでも、正しく見分ける（${kind}）`, async (ctx, ok) => {
        const u = `/x-stamp-${trees}-${done}.html`, src = page('新しい版') + `<script>${line};</script>`, n = { trees: 0, blobs: 0 };
        LIVE[u] = () => ({ body: page(done ? '新しい版' : '前の版') + '<script>const APP_VERSION="20261225-020729";</script>', at: Date.now() - 6e4 });
        await ctx.route(/api\.github\.com.*(trees|blobs)/, r => { const k = /blobs/.test(r.request().url()) ? 'blobs' : 'trees'; n[k]++; return r.fulfill(k === 'blobs' ? { body: src } : { json: { tree: [{ path: 'a0.html', sha: sha(src) }] } }); });
        const p = await open(ctx, { tab: 'rev', state: { view: 'grid' } });
        await p.evaluate(([i, url, s]) => { Object.assign(cache.apps[i], { url, sha: s }); saveCache(); }, [id(0), u, sha(src)]);
        const go = async () => { await p.evaluate(i => { cache.apps[i].revised = 1; openApp(i); }, id(0));
          await wait(p, ([i, d]) => d ? cache.apps[i].unsure === 0 : /公開の途中/.test(document.querySelector('#verNote.show')?.textContent), [id(0), done]); await p.evaluate(() => closeApp()); };
        await go(); ok('GitHub に聞く回数', n.trees === trees && n.blobs === blobs, n);
        ok('GitHub の印を残す（また改訂と出ないように）', await p.evaluate(i => cache.apps[i].sha, id(0)) === sha(src));
        if (done) { await go(); ok('2回目は聞かずに分かる', n.trees === trees && n.blobs === blobs, n); }
        return p;
      }]),
    ['開いたまま、🏠の長押しから最新の版か確かめられる', async (ctx, ok) => {
      const u = '/x-latest.html', N = Date.now(), A = page('前の版'), B = page('新しい版'); let live = { body: A, at: N - 864e5 }, top = A, down = false, yes = false; const said = [];
      LIVE[u] = () => live;
      await ctx.route(/api\.github\.com.*trees/, r => down ? r.abort() : r.fulfill({ json: { tree: [{ path: 'a3.html', sha: sha(top) }] } }));
      const p = await open(ctx, { tab: 'all', state: { view: 'grid' } }); p.on('dialog', d => { said.push(d.message()); return yes ? d.accept() : d.dismiss(); });
      await p.evaluate(([i, url, s]) => { Object.assign(cache.apps[i], { url, sha: s }); saveCache(); openApp(i); }, [id(3), u, sha(A)]);
      const title = () => p.evaluate(() => document.querySelector('#frameWrap iframe').contentDocument.title); await wait(p, () => document.querySelector('#frameWrap iframe').contentDocument.title === '前の版');
      await p.evaluate(() => { document.querySelector('#frameWrap iframe').contentWindow.mark = 1; });
      const kept = () => p.evaluate(() => document.querySelector('#frameWrap iframe').contentWindow.mark === 1);
      const ask = async () => { await p.evaluate(() => openSwitch()); await p.locator('#swBox button', { hasText: '最新の版か' }).click(); await wait(p, () => !asking); return p.evaluate(() => { const e = document.querySelector('#verNote'); return e.classList.contains('show') ? e.textContent : ''; }); };
      const note = async () => { await ask(); await p.waitForTimeout(50); return p.evaluate(() => document.querySelector('#verNote.show')?.textContent || ''); };
      let n = await note(); ok('最新なら、そう出す', n === '最新の版です' && !said.length, n);
      live = { body: A, at: N - 36e5 }; n = await note(); ok('公開し直しただけなら、最新のまま', n === '最新の版です' && !said.length, [n, said]);
      top = B; n = await note(); ok('公開の途中なら、そう出す', n.includes('公開の途中') && !said.length, n);
      down = true; n = await note(); ok('GitHub に聞けなければ、最新とは言わない', n.includes('確かめられませんでした'), n); down = false;
      live = { body: B, at: N - 6e4 }; await note(); ok('新しい版があれば聞き、断ると読み直さない', said.length === 1 && said[0].includes('新しい版') && await kept(), said);
      await note(); ok('断った後も、もう一度聞ける', said.length === 2 && await kept(), said);
      yes = true; await ask(); await wait(p, () => document.querySelector('#frameWrap iframe')?.contentDocument?.title === '新しい版'); await wait(p, i => cache.apps[i].unsure === 0, id(3));
      ok('「はい」で新しい版になり、印も新しくなる', await p.evaluate(([i, s]) => cache.apps[i].sha === s && state.opens[i].length === 1, [id(3), sha(B)]));
      n = await note(); ok('開き直した後は最新', n === '最新の版です' && said.length === 3, [n, said]);
      await p.evaluate(() => { closeApp(); openApp('r/a5.html'); }); await p.setViewportSize({ width: 375, height: 560 }); await p.evaluate(() => { closeApp(); openApp('r/a3.html'); openSwitch(); });
      const b = await p.locator('#swBox').boundingBox(); ok('メニューが画面に収まる', b.y >= 0 && b.y + b.height <= 560, b);
      await p.evaluate(() => { closeSwitch(); checkLatest(); closeApp(); }); await wait(p, () => !asking); ok('確かめている間に閉じたら、知らせを出さない', !(await p.evaluate(() => current || document.querySelector('#verNote.show'))));
      return p;
    }],
    ['別ファイルのプログラムだけが変わっても、改訂に気づき、新しい版で開く', async (ctx, ok) => {
      const u = '/r/x-parts.html', N = Date.now(), H = page('別ファイル') + '<script src="lib/x.js"></script><script src="sw.js"></script>', HS = sha(H), js = v => `window.ver=${v};`;
      let live = js(1), top = js(1); const commits = [], said = [];
      LIVE[u] = () => ({ body: H, at: N - 864e5 }); LIVE['/r/lib/x.js'] = () => ({ body: live, at: N - 864e5 }); LIVE['/r/sw.js'] = () => ({ body: '', at: N });
      await ctx.route(/api\.github\.com/, r => { const q = r.request().url();
        if (/\/users\//.test(q)) return r.fulfill({ json: [{ name: 'r', has_pages: true, default_branch: 'main' }] });
        if (/commits/.test(q)) { commits.push(decodeURIComponent(q)); return r.fulfill({ json: /x\.js/.test(q) ? [{ sha: 'c1', parents: [{}], commit: { message: '音を直す', committer: { date: new Date().toISOString() } } }] : [] }); }
        return r.fulfill({ json: { tree: [{ type: 'blob', path: 'x-parts.html', sha: HS }, { type: 'blob', path: 'lib/x.js', sha: sha(top) }, { type: 'blob', path: 'sw.js', sha: 's' + N + Math.random() }, { type: 'blob', path: 'lib/other.js', sha: 'o' + Math.random() }] } }); });
      const p = await open(ctx, { tab: 'all', state: { view: 'grid' } }), K = 'r/x-parts.html'; p.on('dialog', d => { said.push(d.message()); d.accept(); });
      const load = () => p.evaluate(() => refresh(true)), app = () => p.evaluate(k => cache.apps[k], K);
      const ver = n => wait(p, n => { try { return document.querySelector('#frameWrap iframe').contentWindow.ver === n; } catch (e) { return false; } }, n);
      const go = async n => { await p.evaluate(k => openApp(k), K); await ver(n); await wait(p, k => 'lib/x.js' in (cache.apps[k].parts || {}), K); };
      await load(); await go(1); await p.evaluate(() => closeApp());
      let a = await app(); ok('読み込んだファイルを控える（sw.js は除く）', Object.keys(a.parts).join() === 'lib/x.js' && a.parts['lib/x.js'] === sha(js(1)), a.parts);
      await load(); ok('変わらなければ、改訂にしない', !(await app()).revised);
      live = top = js(2); await load(); a = await app(); ok('別ファイルだけの変更で、改訂になる', a.revised > 0 && a.parted.join() === 'lib/x.js', a);
      const note = await p.evaluate(k => readChanges(cache.apps[k], Date.now() - 864e5), K); ok('別ファイルの変更点も出る', note.length === 1 && note[0].t === '音を直す', [note, commits]);
      await go(2); await wait(p, k => cache.apps[k].unsure === 0, K); a = await app(); ok('新しい版で開き、印が外れる', !a.revised && !a.parted.length && a.parts['lib/x.js'] === sha(js(2)), a);
      const ask = async () => { await p.evaluate(() => checkLatest()); return p.evaluate(() => new Promise(r => setTimeout(() => r(document.querySelector('#verNote.show')?.textContent || ''), 60))); };
      let n = await ask(); ok('開いたまま確かめると、最新', n === '最新の版です' && !said.length, [n, said]);
      top = js(3); n = await ask(); ok('公開の途中', n.includes('公開の途中') && !said.length, [n, said]);
      live = js(3); await ask(); await ver(3); ok('別ファイルだけの新しい版でも、聞いてから開き直す', said.length === 1, said); await wait(p, k => cache.apps[k].unsure === 0, K);
      await p.evaluate(() => closeApp()); await load(); ok('もう改訂とは出ない', !(await app()).revised, await app());
      top = js(4); await load(); await go(3); await wait(p, () => /公開の途中/.test(document.querySelector('#verNote.show')?.textContent)); a = await app(); ok('公開の途中で開いたら、次も確かめる', !!a.unsure && a.parted.length === 1, a);
      await p.evaluate(() => closeApp()); live = js(4); await go(4); await wait(p, k => cache.apps[k].unsure === 0, K); ok('公開が済んだら、新しい版で開く', true);
      return p;
    }],
    ['取り寄せている間に閉じたら、後から開かない', async (ctx, ok) => {
      const u = '/x-close.html'; let frames = 0; LIVE[u] = q => { if (q.headers['sec-fetch-dest'] === 'iframe') frames++; return { body: page('新しい版'), at: Date.now() }; };
      const p = await open(ctx, { tab: 'rev', state: { view: 'grid' } });
      await p.evaluate(([i, url, s]) => { Object.assign(cache.apps[i], { url, sha: s }); const o = fetch; window.fetch = async (...a) => { if (a[0] === url) await new Promise(r => setTimeout(r, 1500)); return o(...a); }; }, [id(0), u, sha(page('新しい版'))]);
      await p.locator(book(0)).first().click(); await wait(p, () => document.querySelector('#verNote.show'));
      ok('取り寄せ中と出る', (await p.evaluate(() => document.querySelector('#verNote').textContent)).includes('取り寄せています'));
      await p.click('#homeBtn'); await p.waitForTimeout(1800);
      ok('開かない', await p.evaluate(() => !current && !document.querySelector('#frameWrap iframe') && !document.querySelector('#verNote.show')) && frames === 0, frames);
      return p;
    }],
    ['改訂のない本は、照合せずに開く', async (ctx, ok) => {
      const u = '/x-none.html', from = []; LIVE[u] = q => { from.push(q.headers['sec-fetch-dest']); return { body: page('そのまま'), at: Date.now() }; };
      const p = await open(ctx, { tab: 'all', state: { view: 'grid' } });
      await p.evaluate(([i, url]) => Object.assign(cache.apps[i], { url, sha: 'f'.repeat(40) }), [id(3), u]);
      await p.locator(book(3)).first().click(); await wait(p, () => document.querySelector('#frameWrap iframe').contentDocument.title === 'そのまま');
      ok('1回読むだけ', from.join() === 'iframe', from);
      return p;
    }],
  ],
  remind: [   // 開いていない日数の知らせ
    ['決めた日数を過ぎたら棚の上に出て、見開きの「警告を解除する」で消える', async (ctx, ok) => {
      const D = 864e5, N = Date.now(), at = n => N - n * D, rm = (d, n = 90) => ({ d, at: at(n) });
      const p = await open(ctx, { tab: 'all', state: { opens: { [id(0)]: [at(8)], [id(1)]: [at(6)], [id(3)]: [at(20)], [id(5)]: [at(50)], [id(7)]: [at(50)] },
        remind: { [id(0)]: rm(7), [id(1)]: rm(7), [id(3)]: rm(14), [id(4)]: rm(3, 4), [id(5)]: rm(3), [id(7)]: rm(3) } } });
      const l = () => p.evaluate(() => [...document.querySelectorAll('#remind .rmd span')].map(e => e.textContent.replace(/[^本0-9日]/g, '')).join());
      ok('過ぎた本だけが長い順に出る（シークレット・隠した本は出ない）', await l() === '本320日,本08日,本44日', await l());
      await p.fill('#q', '本'); ok('検索中は出さない', await l() === ''); await p.fill('#q', ''); await p.evaluate(() => render());
      await p.locator('#remind .rmd button').first().click(); ok('✕で、その本だけ消える', await l() === '本08日,本44日', await l());
      await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForSelector('#tabs .tab'); ok('開き直しても、今日は出ない', await l() === '本08日,本44日');
      await p.evaluate(i => { state.remindOff[i] = new Date(Date.now() - 864e5).toDateString(); }, id(3)); await away(p); ok('次の日には、また出る', (await l()).startsWith('本320日'), await l());
      const spread = () => wait(p, () => bookState && bookState.phase === 'spread'), bar = () => p.evaluate(() => { const b = document.getElementById('bbRemind'); return b.style.display === 'none' ? '' : b.textContent; });
      await p.click('#quickBtn'); await p.click('#tabs [data-tab="fav"]');
      await p.locator('#remind .rmd span').nth(1).click(); await spread(); ok('押すと、すぐ開く設定でも・今の札になくても見開きが出る', await p.evaluate(i => bookState.a.id === i, id(0)) && (await bar()).includes('8日開いていません'), await bar());
      await p.evaluate(() => useBook()); await wait(p, () => current && document.getElementById('fbtns').classList.contains('show')); await p.click('#homeBtn'); await quiet(p);
      ok('開いただけでは消えない', (await p.evaluate(() => [...document.querySelectorAll('#remind .rmd')].map(e => e.textContent).join())).includes('「本0」は開きましたが'), await l());
      await p.click('#tabs [data-tab="all"]'); await p.locator(book(0)).first().click(); await spread(); ok('棚の本から開いても、ボタンが出る', (await bar()).includes('未解除'), await bar());
      await p.click('#bbRemind'); ok('解除したと出る', (await bar()).includes('解除しました') && await p.isDisabled('#bbRemind')); await p.click('#bookBar .main'); await quiet(p); ok('警告が消える', await l() === '本320日,本44日', await l());
      await p.click('#quickBtn'); await pull(p, 0); ok('警告のない本には、ボタンが出ない', await bar() === ''); await p.click('#bookBar .main'); await quiet(p);
      await pull(p, 3); await p.click('#bbRemind'); await p.click('#bookBar .main'); await quiet(p); ok('使わなくても解除でき、解除した日から数え直す', await l() === '本44日' && await p.evaluate(i => { state.remind[i].done -= 14 * 864e5; const on = remindOn(i); return on && daysFrom(state.remind[i].on) === 14; }, id(3)), await l());
      await p.evaluate(i => { toggleView(); openApp(i); closeApp(); }, id(4)); ok('アイコンの表示では、開けば消える', !(await l()).includes('本4'), await l()); await p.evaluate(() => toggleView());
      await p.evaluate(() => { for (const n of [0, 1, 2]) { const i = `r/a${n}.html`; state.remind[i] = { d: 1, at: 1 }; state.opens[i] = [Date.now() - 2 * 864e5]; } state.remind['r/a4.html'] = { d: 1, at: 1, on: 5 }; state.recent = []; render(); });
      ok('多い時は3件までにして、残りの数を出す', (await l()).split(',').length === 3 && (await p.textContent('.rmd-more')) === 'ほかに 2件', await l());
      return p;
    }],
    ['アプリの情報で、日数を決める・変える・やめる', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }), said = []; p.on('dialog', d => { said.push(d.message()); d.accept(); });
      const set = async (v, own) => { await p.evaluate(i => openAppInfo(i), id(3)); await p.selectOption('#eaRemind', v); if (own != null) await p.fill('#eaDays', own); await p.click('#editBody .primary'); return p.evaluate(i => state.remind[i] && state.remind[i].d, id(3)); };
      await p.evaluate(i => openAppInfo(i), id(3)); ok('はじめは「なし」', await p.inputValue('#eaRemind') === '0' && !(await p.isVisible('#eaDays'))); await p.click('#editBody .primary'); ok('そのまま保存しても付かない', await p.evaluate(() => !Object.keys(state.remind).length));
      ok('選んで決める', await set('7') === 7); ok('決めた日は、まだ出ない', !(await p.locator('#remind .rmd').count()));
      ok('おかしな日数は保存しない', await set('own', '0') === 7 && said.length === 1 && await p.isVisible('#editBg'), said);
      await p.fill('#eaDays', '１０'); await p.click('#editBody .primary'); ok('全角の数字でも入る', await p.evaluate(i => state.remind[i].d === 10, id(3)));
      await p.evaluate(i => openAppInfo(i), id(3)); ok('次に開くと、決めた日数が出る', await p.inputValue('#eaRemind') === '10'); await p.evaluate(() => closeSheet('editBg'));
      ok('やめられる', await set('0') === undefined);
      await p.evaluate(i => openAppInfo(i), id(5)); ok('シークレットの本には出さない', !(await p.locator('#eaRemind').count()));
      await p.evaluate(([a, b]) => { closeSheet('editBg'); state.remind[a] = { d: 5, at: 1 }; moveBook(a, b, true); }, [id(3), id(4)]); ok('置き場所が変わっても引き継ぐ', await p.evaluate(([a, b]) => !state.remind[a] && state.remind[b].d === 5, [id(3), id(4)]));
      return p;
    }],
  ],
  info: [   // アプリの情報
    ['「最近の変更」は、改訂のない本でも読める', async (ctx, ok) => {
      let asked = 0, down = true;
      await ctx.route(/api\.github\.com.*commits/, r => { asked++; return down ? r.abort() : r.fulfill({ json: Array.from({ length: 12 }, (_, i) => ({ parents: [{}], commit: { message: `本3: <b>変更${i}`, committer: { date: new Date(Date.now() - i * 36e5).toISOString() } } })) }); });
      const p = await open(ctx, { tab: 'all' }), text = () => p.evaluate(() => document.querySelector('.chg .revlist').innerText);
      await p.evaluate(i => openAppInfo(i), id(3)); ok('押すまで聞かない', asked === 0);
      await p.click('.chg summary'); await wait(p, () => /読めませんでした/.test(document.querySelector('.chg').innerText));
      down = false; await p.click('.chg summary'); await p.click('.chg summary'); await wait(p, () => document.querySelectorAll('.chg .revlist > div').length === 10);
      const t = await text(); ok('新しい10件を、記号もそのまま出す', t.includes('<b>変更0') && t.includes('変更9') && !t.includes('本3'), t);
      await p.click('.chg summary'); await p.click('.chg summary'); ok('読めた後は聞き直さない', asked === 2, asked);
      const s = await p.evaluate(() => { const e = document.querySelector('#editBg .sheet'); e.scrollTop = 1e5; const b = e.querySelector('.primary').getBoundingClientRect(); return b.bottom <= innerHeight; });
      ok('保存のボタンまで届く', s);
      return p;
    }],
  ],
  condition: [   // アプリの調子
    ...['plain', 'fresh'].map(how => [`エラーを初めから書き留め、設定と一緒にコピーできる（${how}）`, async (ctx, ok) => {
      const u = `/x-cond-${how}.html`, body = `<!doctype html><script>const APP_VERSION = 120; early()</script><title>x</title><script>setTimeout(() => { document.body.insertAdjacentHTML("beforeend", "<img src=/none.png?key=himitsu>"); }, 150);\n\n\nconsole.error('保存に失敗', new Error('容量不足'), 'https://e.com/a?token=himitsu', 'AIzaSyA1234567890abc');</script><button style="margin:90px" onclick="late()">b</button>`;
      LIVE[u] = () => ({ body, at: Date.now() - 6e4 });
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
      const p = await open(ctx, { tab: 'all', state: { view: 'grid' } });
      await p.evaluate(([i, url, s, r]) => { Object.assign(cache.apps[i], { url, sha: s, revised: r }); saveCache(); openApp(i); }, [id(3), u, sha(body), how === 'fresh' ? 1 : 0]);
      const f = p.frameLocator('#frameWrap iframe').locator('button'); for (let i = 0; i < 3; i++) await f.click();
      await p.evaluate(() => { document.querySelector('#frameWrap iframe').contentWindow.eval("Promise.reject(new TypeError('約束'))"); }); await wait(p, () => errs.length >= 5);
      await p.evaluate(() => openSwitch()); ok('件数が出る', (await p.locator('#swBox .cond').last().innerText()).includes('エラー 5件'), await p.locator('#swBox .cond').last().innerText());
      await p.locator('#swBox .cond').last().click(); await p.click('#condBody .primary'); await wait(p, () => /コピーしました/.test(document.querySelector('#condBody .primary').textContent));
      const t = await p.evaluate(() => navigator.clipboard.readText());
      ok('アプリと版', t.includes('本3（r/a3.html）') && t.includes('版: 120 / 公開'), t);
      ok('読み込みの初めのエラーと行', /early is not defined ― x-cond-\w+\.html の 1行目/.test(t), t);
      ok('同じエラーは回数でまとめる', /late is not defined.*（3回）/.test(t), t);
      ok('アプリが記録したエラーと、約束の失敗', /保存に失敗 Error: 容量不足/.test(t) && /TypeError: 約束/.test(t), t);
      ok('読み込めない画像', /読み込めない: img .*none\.png\?…/.test(t), t);
      ok('鍵や ? の後ろを残さない', !/himitsu|AIza/.test(t + await p.evaluate(() => localStorage.getItem(ERR_KEY))), t);
      ok('書き出しに入らない', await p.evaluate(() => !backupKeys().includes(ERR_KEY)));
      await p.click('#condBody .acts button'); ok('閉じるとアプリに戻る', await p.evaluate(() => !document.querySelector('#condBg.show') && !!current));
      await p.waitForTimeout(1100); await p.reload(); await wait(p, () => typeof errs !== 'undefined' && errs.length === 5); ok('読み直しても残る', true);
      p.errs = []; return p;
    }]),
    ['シークレットの本は書き留めず、札も出さない', async (ctx, ok) => {
      const u = '/x-cond-secret.html'; LIVE[u] = () => ({ body: '<!doctype html><title>x</title><script>nai()</script>', at: Date.now() });
      const p = await open(ctx, { tab: 'all', state: { view: 'grid' } });
      await p.evaluate(([i, url]) => { cache.apps[i].url = url; openApp(i); }, [id(5), u]); await wait(p, () => document.querySelector('#frameWrap iframe').contentDocument.title === 'x'); await p.waitForTimeout(200);
      ok('書き留めない', await p.evaluate(() => !errs.length && !localStorage.getItem(ERR_KEY)));
      await p.evaluate(() => openSwitch()); ok('札がない', !(await p.locator('#swBox .cond').count()));
      await p.evaluate(i => { closeSwitch(); closeApp(); errs = [3, 4].map(n => ({ id: `r/a${n}.html`, m: 'x', t: Date.now(), n: 1, s: 1 })); state.folderOf[i] = 's'; saveState(); saveErrs(); }, id(3));
      ok('後からシークレットにした本の分は消える', await p.evaluate(() => JSON.parse(localStorage.getItem(ERR_KEY)).map(x => x.id).join()) === id(4));
      p.errs = []; return p;
    }],
    ['Mac と名乗る iPhone・iPad を見分ける', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }), mac = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/27.2 Safari/605.1.15';
      const r = await p.evaluate(m => [deviceName(m, 5, 390), deviceName(m, 5, 820), deviceName(m, 0, 900), deviceName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)', 5, 390)], mac);
      ok('端末の名前', r.join('|') === 'iPhone（デスクトップ用の表示）|iPad（デスクトップ用の表示）||iPhone', r);
      return p;
    }],
    ['エラーが続いても、ため込まない', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' });
      const r = await p.evaluate(([a, b]) => { let n = 0; const o = Storage.prototype.setItem; Storage.prototype.setItem = function (...x) { n++; return o.apply(this, x); }; for (let i = 0; i < 500; i++) noteErr(a, 'エラー', 'e' + i, ''); noteErr(b, 'エラー', 'x', ''); return { n, a: errs.filter(x => x.id === a).map(x => x.m), all: errs.length }; }, [id(3), id(4)]);
      ok('新しい20件だけ残す', r.a.length === 20 && r.a[19] === 'e499' && r.all === 21, r); ok('書き込みは1回', r.n === 1, r.n);
      return p;
    }],
  ],
  todo: [   // 直したい所のメモ
    ['アプリを閉じずに書き、まとめてコピーし、直ったら消せる', async (ctx, ok) => {
      await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
      const p = await open(ctx, { tab: 'all', state: { view: 'grid' } }), saved = () => p.evaluate(() => JSON.parse(localStorage.getItem(APP_KEY)).todos), row = t => p.locator('.td-r', { hasText: t });
      const clip = async () => { await p.click('#todoBody [data-do=copy]'); await p.click('#condBody .primary'); await wait(p, () => /コピーしました/.test(document.querySelector('#condBody .primary').textContent)); const t = await p.evaluate(() => navigator.clipboard.readText()); await p.click('#condBody .acts button'); return t; };
      await p.evaluate(i => { cache.apps[i].sha = 'abcdef1234'; openApp(i); openSwitch(); }, id(3)); await p.locator('#swBox .cond').first().click();
      await p.fill('#tdText', '<b>1つ目</b>\n2行目'); await p.click('#todoBody [data-do=add]');
      ok('記号もそのまま出る', (await row('1つ目').innerText()).includes('<b>1つ目</b>')); ok('欄が空になる', await p.inputValue('#tdText') === '');
      await p.fill('#tdText', '書きかけ'); await p.click('#todoBody [data-do=close]'); ok('アプリは開いたまま', await p.evaluate(() => !!current && !document.querySelector('.sheet-bg.show')));
      await p.evaluate(i => openTodos(i), id(3)); ok('書きかけが残る', await p.inputValue('#tdText') === '書きかけ');
      let t = await clip(); ok('書きかけも入れ、書いた順に、版と調子を付ける', /【本3】の直したい所（r\/a3\.html）\n1\. <b>1つ目<\/b>\n   2行目（.*印 abcdef1）\n2\. 書きかけ/.test(t) && t.includes('― アプリの調子 ―\nアプリ: 本3'), t);
      ok('コピー済みになる', (await saved()).every(x => x.s > 0) && (await row('1つ目').innerText()).includes('コピー済み'));
      await p.fill('#tdText', '3つ目'); t = await clip(); ok('次は新しい分だけ', t.includes('1. 3つ目') && !t.includes('1つ目</b>'), t);
      await row('書きかけ').locator('[data-do=again]').click(); t = await clip(); ok('選べば、もう一度入る', t.includes('1. 書きかけ') && !t.includes('3つ目'), t);
      await row('3つ目').locator('[data-do=done]').click(); ok('直ったら消える', (await saved()).length === 2);
      await row('3つ目').locator('[data-do=undo]').click(); ok('閉じるまでは戻せる', (await saved()).length === 3);
      await row('3つ目').locator('[data-do=done]').click(); await p.click('#todoBody [data-do=close]'); await p.evaluate(() => { closeApp(); openMenu(); });
      ok('設定に件数が出る', await p.locator('#todoCount').innerText() === '(2)'); await p.click('#todoCount'); ok('全アプリの分が出る', await p.locator('.td-r').count() === 2 && (await p.locator('.td-h').innerText()).includes('本3'));
      return p;
    }],
    ['シークレットの本のメモは出さない・本の引っ越しと前のバックアップでも残る', async (ctx, ok) => {
      const N = Date.now(), p = await open(ctx, { tab: 'all', state: { todos: [3, 5].map(n => ({ k: 'k' + n, id: id(n), m: 'メモ' + n, t: N, v: '', s: 0 })) } }); p.on('dialog', d => d.accept());
      await p.evaluate(() => openTodos()); const t = await p.locator('#todoBody').innerText(); ok('シークレットの分は出ない', t.includes('メモ3') && !/メモ5|本5/.test(t), t);
      await p.evaluate(i => { closeSheet('todoBg'); openTodos(i); }, id(5)); ok('シークレットの本では開かない', !(await p.locator('#todoBg.show').count()));
      ok('引っ越しても付いてくる', await p.evaluate(([a, b]) => { moveBook(a, b, false); saveState(); return state.todos[0].id; }, [id(3), id(4)]) === id(4));
      const old = await p.evaluate(() => { const d = JSON.parse(localStorage.getItem(APP_KEY)); delete d.todos; return JSON.stringify(d); });
      await Promise.all([p.waitForNavigation(), p.setInputFiles('#import-file', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(old) })]); await wait(p, () => typeof cats !== 'undefined');
      ok('メモのないファイルを復元しても、今のメモが残る', await p.evaluate(() => state.todos.length) === 2);
      return p;
    }],
    ...['shelf', 'grid'].map(view => [`改訂されたら、新しい版で開けた時に1度だけ、直ったかを聞く（${view}）`, async (ctx, ok) => {
      const u = `/x-fix-${view}.html`, N = Date.now(), NEW = page('新しい版'); let live = page('前の版'); LIVE[u] = () => ({ body: live, at: N - 6e4 });
      await ctx.route(/api\.github\.com.*trees/, r => r.fulfill({ json: { tree: [{ path: 'a0.html', sha: sha(NEW) }] } }));
      const T = (k, i, s) => ({ k, id: id(i), m: 'メモ' + k, t: N - 9e6, v: '', s });
      const p = await open(ctx, { tab: 'all', state: { view, todos: [T('済み', 0, N - 8e6), T('まだ', 0, 0), T('後', 0, N + 9e6), T('別', 1, N - 8e6)] } });
      await p.evaluate(([i, url, s]) => { Object.assign(cache.apps[i], { url, sha: s, revised: Date.now() }); saveCache(); }, [id(0), u, sha(NEW)]);
      const go = async want => { if (view === 'grid') await p.evaluate(i => openApp(i), id(0)); else await use(p, 0);
        await wait(p, t => document.querySelector('#frameWrap iframe')?.contentDocument?.title === t && document.querySelector('#frameWrap iframe').contentDocument.readyState === 'complete', want); await p.waitForTimeout(400); }, shown = () => p.locator('#fixAsk.show').count();
      const leave = async () => { await p.evaluate(() => closeApp()); await quiet(p); };
      await go('前の版'); await wait(p, () => document.querySelector('#verNote.show')); ok('公開の途中なら、まだ聞かない', !(await shown())); await leave();
      live = NEW; await go('新しい版'); ok('新しい版で開けたら聞く', await shown() === 1); ok('コピーした後に改訂された分だけ数える', (await p.locator('#fixAsk').innerText()).includes('直したい所 1件'), await p.locator('#fixAsk').innerText());
      await p.locator('#fixAsk button').first().click(); ok('押すとメモが出て、知らせは消える', await p.locator('#todoBg.show').count() === 1 && !(await shown()) && await p.locator('.td-r').count() === 3);
      await p.locator('.td-r', { hasText: 'メモ済み' }).locator('[data-do=done]').click(); await p.click('#todoBody [data-do=close]'); ok('直ったら消える', await p.evaluate(() => state.todos.length) === 3); await leave();
      await go('新しい版'); ok('次に開いた時は聞かない', !(await shown()));
      await p.evaluate(i => { state.todos[0].s = 1; closeApp(); cache.apps[i].revised = Date.now(); }, id(0)); await quiet(p); await go('新しい版'); ok('また改訂されたら聞く', await shown() === 1);
      await leave(); ok('閉じると消える', !(await shown()));
      return p;
    }]),
    ['保存できない時は、書きかけのまま知らせる', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }); let said = ''; p.on('dialog', d => { said = d.message(); d.accept(); });
      await p.evaluate(i => { openTodos(i); Storage.prototype.setItem = () => { throw new Error('full'); }; }, id(3)); await p.fill('#tdText', '大事'); await p.click('#todoBody [data-do=add]');
      ok('知らせる', said.includes('書き留められませんでした'), said); ok('消えない', await p.inputValue('#tdText') === '大事' && await p.evaluate(() => !state.todos.length));
      return p;
    }],
  ],
  fail: [   // 開けなかった時の案内
    ...['shelf', 'grid'].map(view => [`見つからない時は案内を出し、一覧を更新できる（${view}）`, async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all', state: { view } }); await p.evaluate(i => { cache.apps[i].url = '/nai.html'; saveCache(); window.asked = 0; refresh = async f => { asked += f ? 1 : 0; }; }, id(3));
      if (view === 'grid') await p.evaluate(i => openApp(i), id(3)); else await use(p, 3);
      await wait(p, () => document.querySelector('#openFail')); const t = await p.locator('#openFail').innerText();
      ok('理由と、することが出る', /「本3」が見つかりません[^]*一覧を更新する[^]*もう一度開く[^]*棚に戻る/.test(t), t);
      ok('🏠も押せる', await p.evaluate(() => { const r = document.querySelector('#homeBtn').getBoundingClientRect(); return document.elementFromPoint(r.x + 5, r.y + 5).id === 'homeBtn'; }));
      const n = await p.evaluate(i => state.log && JSON.stringify(state.log), id(3));
      await p.evaluate(() => retryApp()); await wait(p, () => document.querySelector('#openFail')); ok('開き直しても、回数を重ねて数えない', n === await p.evaluate(() => state.log && JSON.stringify(state.log)));
      await p.locator('#openFail button').first().click(); await quiet(p); ok('棚に戻って、更新する', await p.evaluate(() => !current && asked === 1)); return p;
    }]),
    ['通信が切れた時は案内を出し、もう一度開ける', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }); let cut = true; await ctx.route('**/a3.html', r => cut ? r.abort() : r.continue());
      await use(p, 3); await wait(p, () => document.querySelector('#openFail')); const t = await p.locator('#openFail').innerText(); ok('理由が出る', t.includes('「本3」を読み込めませんでした'), t);
      cut = false; await p.locator('#openFail .primary').click(); await wait(p, () => document.querySelector('#frameWrap iframe').contentDocument?.title === '本3'); await p.waitForTimeout(300); ok('開けたら消える', !(await p.locator('#openFail').count())); return p;
    }],
    ['遅い時は待てて、届いたら消える。開けたアプリには出ない', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all', state: { view: 'grid' } }); let go; await ctx.route('**/a3.html', async r => { if (r.request().method() === 'HEAD') return r.fulfill({ body: '' }); await new Promise(f => { go = f; }); await r.continue(); });
      await p.evaluate(i => { const D = Date.now; let add = 0; Date.now = () => D() + add; openApp(i); setTimeout(() => { add = 16000; }, 300); }, id(3)); await wait(p, () => document.querySelector('#openFail'));
      ok('時間がかかっていると出る', (await p.locator('#openFail').innerText()).includes('時間がかかっています')); go(); await wait(p, () => !document.querySelector('#openFail')); ok('届いたら消える', true);
      await p.evaluate(i => { closeApp(); openApp(i); }, id(4)); await wait(p, () => document.querySelector('#frameWrap iframe').contentDocument?.title === '本4'); await p.waitForTimeout(400); ok('開けたアプリには出ない', !(await p.locator('#openFail').count())); return p;
    }],
  ],
  awake: [   // 画面を消さない
    ['入れたアプリの間だけ掛け、裏から戻ったら掛け直す', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all', state: { view: 'grid' } }); const n = () => p.evaluate(() => [locks.filter(x => !x.released).length, locks.length].join());
      await p.evaluate(() => { window.locks = []; window.deny = false; Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { if (deny) throw new Error('x'); const l = { released: false, release: async () => { l.released = true; } }; locks.push(l); return l; } } }); });
      const go = async i => { await p.evaluate(x => openApp(x), id(i)); await wait(p, t => document.querySelector('#frameWrap iframe').contentDocument?.title === t, '本' + i); await p.waitForTimeout(150); };
      await go(3); ok('初めは掛けない', await n() === '0,0'); await p.evaluate(() => openSwitch()); await p.locator('#swBox .cond', { hasText: '画面を消さない：切' }).click(); await wait(p, () => locks.length === 1);
      ok('押すと掛かる', await n() === '1,1'); await p.evaluate(() => { locks[0].released = true; }); await away(p); await wait(p, () => locks.length === 2); ok('戻ったら掛け直す', await n() === '1,2');
      await p.evaluate(() => closeApp()); await p.waitForTimeout(100); ok('閉じると外す', await n() === '0,2');
      await go(4); ok('ほかのアプリでは掛けない', await n() === '0,2'); await p.evaluate(() => closeApp());
      await p.evaluate(() => { deny = true; }); await go(3); await p.evaluate(() => { deny = false; }); await p.frameLocator('#frameWrap iframe').locator('p').click({ position: { x: 200, y: 10 } }); await wait(p, () => locks.length === 3); ok('断られたら、触れた時に掛ける', true);
      await p.evaluate(() => toggleAwake()); await p.waitForTimeout(100); ok('切ると外す', await n() === '0,3' && await p.evaluate(() => !Object.keys(state.awake).length));
      await p.evaluate(() => { deny = true; return toggleAwake(); }); await wait(p, () => /できませんでした/.test(document.querySelector('#verNote.show')?.textContent)); ok('使えない端末では、入にしない', await p.evaluate(() => !Object.keys(state.awake).length)); return p;
    }],
  ],
  snap: [   // 毎日の自動の控えと、1つだけ戻す
    ['1日1回控え、新しい7日分だけ残す', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }); const ids = () => p.evaluate(async () => (await readSnaps()).map(x => x.id));
      await p.evaluate(() => takeSnap()); ok('ランチャーの設定しかなければ、控えない', !(await ids()).length);
      await p.evaluate(async () => { localStorage.setItem('kb_a', '1'); localStorage.setItem('kb_ai_key', 'himitsu'); for (let i = 1; i <= 8; i++) await putSnap({ id: dayId(Date.now() - i * 864e5), t: Date.now() - i * 864e5, items: {}, loc: null }); await putSnap({ id: 'before:x', name: 'x', t: Date.now() - 9 * 864e5, items: {} }); await takeSnap(); });
      const l = await ids(); ok('新しい7日分と今日', l.length === 7 && l[0] === await p.evaluate(() => dayId(Date.now())), l);
      ok('中身は書き出しと同じで、鍵は入らない', await p.evaluate(async () => { const x = (await readSnaps())[0].items; return x.kb_a === '1' && !('kb_ai_key' in x) && !(CACHE_KEY in x); }));
      await p.evaluate(async () => { localStorage.setItem('kb_a', '2'); snapDay = ''; await takeSnap(); }); ok('同じ日は上書きしない', await p.evaluate(async () => (await readSnaps())[0].items.kb_a) === '1');
      await p.evaluate(() => openFullBackup()); await wait(p, () => document.querySelector('#bkLeft')); ok('書き出しに入らないものとして出さない', !(await p.locator('#bkLeft').innerText()).includes('launcher-snaps')); return p;
    }],
    ['選んだアプリだけを戻し、元にも戻せる', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }), said = []; p.on('dialog', d => { said.push(d.message()); d.accept(); }); const now = () => p.evaluate(() => ['kb_a', 'kb_b', 'kb_c', 'kb_ai_key', 'saifu_a', 'diaper_x', 'nazo'].map(k => localStorage.getItem(k)).join());
      await p.evaluate(async () => { const s = (k, v) => localStorage.setItem(k, v); s('kb_a', 'A1'); s('kb_b', 'B1'); s('saifu_a', 'S1'); s('saifu_same', 'x'); s('diaper_x', 'D1'); s('nazo', 'N1'); s('hyoka_a', 'H'); await takeSnap(); s('kb_a', 'A2'); localStorage.removeItem('kb_b'); s('kb_c', 'C2'); s('kb_ai_key', 'K2'); s('saifu_a', 'S2'); s('diaper_x', 'D2'); s('nazo', 'N2'); await openOne(); });
      await p.locator('.one-list button', { hasText: 'の控え' }).click(); await wait(p, () => document.querySelector('#oneApps')); const t = await p.locator('#oneApps').innerText();
      ok('違いが分かり、共有のものと持ち主の分からないものは選べない', /家計簿\s*今と違う/.test(t) && /評価\s*今と同じ/.test(t) && /オムツ注文管理\s*共有の記録/.test(t) && !t.includes('nazo') && await p.locator('#oneApps button', { hasText: 'オムツ' }).isDisabled(), t);
      await p.locator('#oneApps button', { hasText: '家計簿' }).click(); await wait(p, () => document.querySelector('#oneUndo'));
      ok('家計簿だけが戻り、鍵は残る', await now() === 'A1,B1,,K2,S2,D2,N2', await now()); ok('確認が出る', said.some(x => x.includes('「家計簿」を') && x.includes('ほかのアプリは変わりません')), said);
      await p.click('#oneUndo'); await wait(p, () => localStorage.getItem('kb_a') === 'A2'); ok('元に戻せる', await now() === 'A2,,C2,K2,S2,D2,N2', await now());
      await p.evaluate(() => openOne()); ok('後からでも取り消せる', (await p.locator('#editBody').innerText()).includes('「家計簿」を戻す前の状態')); return p;
    }],
    ['書けない時は、今のまま変えない', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }), said = []; p.on('dialog', d => { said.push(d.message()); d.accept(); });
      const r = await p.evaluate(async () => {
        localStorage.setItem('kb_a', 'A2'); localStorage.setItem('kb_c', 'C2'); const o = ownerOf('kb_a'), src = { t: 1, items: { kb_a: 'A1', kb_big: 'x'.repeat(6e6) } }, now = () => ['kb_a', 'kb_c', 'kb_big'].map(k => localStorage.getItem(k)).join();
        await askOne(src, o, 'x'); const a = now(), put = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = () => { throw new Error('控えられない'); }; await askOne({ t: 1, items: { kb_a: 'A0' } }, o, 'x'); IDBObjectStore.prototype.put = put; return [a, now()];
      });
      ok('容量が足りない時', r[0] === 'A2,C2,', r); ok('戻す前の控えが取れない時', r[1] === 'A2,C2,', r); ok('知らせる', said.filter(x => x.includes('今のままです')).length === 2, said); return p;
    }],
    ['photo-location は本体ごと戻る・ファイルから1つだけ戻せる', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }), j = (t, n) => JSON.stringify({ records: Array(n).fill({ id: 1 }), folders: [], savedAt: t }); p.on('dialog', d => d.accept());
      const set = (a, b, c) => p.evaluate(async ([a, b, c]) => { localStorage.setItem(LOC_KEY, a); const db = await locDb(true); await photoRun(db, 'readwrite', s => { s.put({ json: b, savedAt: c, mirrorAt: JSON.parse(a).savedAt }, 'state'); }, LOC_STORE); db.close(); }, [a, b, c]);
      const n = () => p.evaluate(async () => JSON.parse((await readLoc()).json).records.length);
      await set(j(100, 1), j(200, 5), 200); await p.evaluate(() => takeSnap()); await set(j(900, 0), j(900, 0), 900); await p.evaluate(() => openOne());
      await p.locator('.one-list button', { hasText: 'の控え' }).click(); await p.locator('#oneApps button', { hasText: 'photo-location' }).click(); await wait(p, () => document.querySelector('#oneUndo')); ok('控えの本体が戻る', await n() === 5, await n());
      await p.click('#oneUndo'); await p.waitForTimeout(300); ok('元に戻せる', await n() === 0, await n());
      await p.evaluate(() => { localStorage.setItem('kb_a', 'A2'); localStorage.setItem('saifu_a', 'S2'); return openOne(); });
      const f = { kind: 'hanecat-apps-backup', exportedAt: '2026-12-01T00:00:00Z', items: { kb_a: 'A0', kb_ai_key: 'warui', saifu_a: 'S0' } }; await p.setInputFiles('#oneFile', { name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(f)) });
      await p.locator('#oneApps button', { hasText: '家計簿' }).click(); await wait(p, () => document.querySelector('#oneUndo')); ok('ファイルから、選んだものだけ', await p.evaluate(() => ['kb_a', 'saifu_a', 'kb_ai_key'].map(k => localStorage.getItem(k)).join()) === 'A0,S2,'); return p;
    }],
    ['シークレットの本は、合言葉なしでは出さない', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }); await p.evaluate(async ([i]) => { cache.apps['r/kakeibo.html'] = { ...cache.apps[i], id: 'r/kakeibo.html', title: 'ないしょ' }; state.folderOf['r/kakeibo.html'] = 's'; saveCache(); saveState(); localStorage.setItem('kb_a', '1'); localStorage.setItem('saifu_a', '1'); await takeSnap(); localStorage.setItem('kb_a', '2'); await putSnap({ id: 'before:家計簿', name: 'ないしょ', sample: 'kb_a', t: Date.now(), items: { kb_a: '1' } }); await openOne(); }, [id(5)]);
      ok('戻す前の状態に出ない', !(await p.locator('#editBody').innerText()).includes('ないしょ')); await p.locator('.one-list button', { hasText: 'の控え' }).click(); await wait(p, () => document.querySelector('#oneApps')); const t = await p.locator('#oneApps').innerText(); ok('一覧に出ない', !/ないしょ|家計簿/.test(t) && t.includes('さいふ'), t);
      await p.evaluate(() => closeSheet('editBg')); await p.fill('#q', 'ひみつ'); await p.evaluate(() => openOne()); await p.locator('.one-list button', { hasText: 'の控え' }).click(); await wait(p, () => document.querySelector('#oneApps')); ok('合言葉を入れている間は出る', (await p.locator('#oneApps').innerText()).includes('ないしょ')); return p;
    }],
  ],
  switch: [   // アプリからアプリへ・検索の改行
    ['🏠の長押しで、別の本へ移る', async (ctx, ok) => {
      const N = Date.now(), p = await open(ctx, { tab: 'all', state: { recent: [3, 5, 7, 4].map((n, i) => ({ id: id(n), t: N - 1000 * i })) } });
      await use(p, 0);
      const b = await p.locator('#homeBtn').boundingBox(); await p.mouse.move(b.x + 10, b.y + 10); await p.mouse.down();
      await wait(p, () => document.querySelector('#swBg.show')); await p.mouse.up();
      ok('長押しを離しても閉じない', await p.evaluate(() => !!current));
      const l = await p.evaluate(() => [...document.querySelectorAll('#swBox button[data-id]')].map(x => x.dataset.id));
      ok('最近の順で、今の本・シークレット・隠した本は出ない', l.join() === [3, 4, 1].map(id).join(), l);
      await p.click('#swBox button'); await wait(p, i => current && current.id === i && document.querySelector('#frameWrap iframe').contentDocument.title === '本3', id(3));
      ok('前のアプリが残らない', await p.evaluate(() => document.querySelectorAll('#frameWrap iframe').length === 1));
      ok('記録が付く', await p.evaluate(i => state.recent[0].id === i, id(3)));
      await p.click('#homeBtn'); await quiet(p);
      ok('短く押すと棚に戻る', await p.evaluate(() => !current) && await shown(p, 3));
      return p;
    }],
    ['棚の時計のボタンで、最近開いた4冊から開く', async (ctx, ok) => {
      const N = Date.now(), p = await open(ctx, { tab: 'all' }), ids = () => p.evaluate(() => [...document.querySelectorAll('#swBox button[data-id]')].map(x => x.dataset.id));
      await p.click('#recentBtn'); ok('まだ1冊も開いていない時は、その案内だけ', !(await ids()).length && (await p.locator('#swBox').innerText()).includes('まだありません'));
      await p.mouse.click(5, 600); ok('外を押すと閉じる', !(await p.locator('#swBg').isVisible()));
      await p.evaluate(l => { state.recent = l; }, [3, 5, 7, 4, 0, 2, 1].map((n, i) => ({ id: id(n), t: N - 1000 * i })));
      await p.click('#recentBtn'); const l = await ids();
      ok('最近の順に4冊。シークレット・隠した本は出ない', l.join() === [3, 4, 0, 2].map(id).join(), l);
      const b = await p.locator('#swBox').boundingBox(), v = await p.evaluate(() => innerWidth); ok('画面からはみ出さない', b.x >= 0 && b.x + b.width <= v, b);
      await p.locator('#swBox button').nth(1).click(); await wait(p, i => current && current.id === i && document.querySelector('#frameWrap iframe').contentDocument.title === '本4', id(4));
      ok('記録が付く', await p.evaluate(i => state.recent[0].id === i, id(4)));
      await p.evaluate(() => openSwitch()); const h = await p.locator('#swBox').boundingBox(); ok('🏠の長押しの位置は変わらない', h.x === 6 && h.y === 36, h); await p.evaluate(() => closeSwitch());
      await p.click('#homeBtn'); await quiet(p); ok('🏠で棚に戻る', await p.evaluate(() => !current) && await shown(p, 4));
      return p;
    }],
    ['最近の一覧から開いた本は、棚の見える所へ戻る', async (ctx, ok) => {
      const N = Date.now(), p = await open(ctx, { tab: 'all' }); await p.setViewportSize({ width: 390, height: 640 });
      await p.evaluate(t => {   // 棚を何段もの長さにする
        for (let i = 10; i < 90; i++) { const k = `r/b${i}.html`; cache.apps[k] = { ...cache.apps['r/a3.html'], id: k, path: `b${i}.html`, name: '長' + i, title: '長' + i, url: '/a3.html' }; }
        state.recent = ['r/b50.html', 'r/a3.html'].concat(Array.from({ length: 18 }, (_, i) => `r/b${i + 10}.html`)).map((id, i) => ({ id, t: t - i * 1000 })); saveCache(); saveState(); render();
      }, N);
      const at = k => p.evaluate(k => { const l = [...document.querySelectorAll(`#list .app[data-id="${k}"]`)], h = document.querySelector('.top').getBoundingClientRect().bottom, r = (l.find(bookSeen) || l[0]).getBoundingClientRect();
        return { seen: l.some(bookSeen), off: Math.abs((r.top + r.bottom) / 2 - (h + innerHeight) / 2), y: scrollY, tab: currentTab() }; }, k);
      const go = async k => { await p.click('#recentBtn'); await p.click(`#swBox button[data-id="${k}"]`); await wait(p, () => current); await p.click('#homeBtn'); const r = await at(k); await quiet(p); return r; };
      const far = await go('r/b50.html'); ok('画面の下にある本が、真ん中に来る', far.seen && far.off < 3 && far.y > 100, far);
      const still = await go('r/b50.html'); ok('見えている本なら、棚は動かない', still.y === far.y, [still, far]);
      await p.click('#tabs [data-tab="recent"]'); await p.evaluate(() => scrollTo(0, 1e5)); const y0 = await p.evaluate(() => scrollY);
      const top = await go('r/a3.html'); ok('「最近」では、いちばん上に載った本が見える', y0 > 50 && top.seen && top.tab === 'recent', [y0, top]);
      await p.click('#tabs [data-tab="fav"]'); const none = await go('r/b50.html'); ok('選んだ札にない本は、「すべて」の棚の真ん中へ戻る', none.seen && none.off < 3 && none.tab === 'all', none);
      await p.evaluate(() => { state.cat = false; setTab('rev'); }); const rev = await go('r/b50.html'); ok('「改訂」を見ている時も、猫がいなければ「すべて」の棚へ戻る', rev.seen && rev.tab === 'all', rev);
      await p.fill('#q', '本1'); const hit = await go('r/b50.html'); ok('検索中でも、棚へ戻る', hit.seen && hit.tab === 'all', hit);
      return p;
    }],
    ['途中の作業がある時は、確認してから移る', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }); let asked = 0; p.on('dialog', d => { asked++; d.dismiss(); });
      await use(p, 0); await p.evaluate(() => { const w = document.querySelector('#frameWrap iframe').contentWindow; w.addEventListener('beforeunload', e => e.preventDefault()); });
      await p.evaluate(i => switchTo(i), id(3));
      ok('断ると、そのまま残る', asked === 1 && await p.evaluate(i => current.id === i, id(0)));
      return p;
    }],
    ['棚の上のボタンで、本をすぐ開くようにできる', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }), on = () => p.getAttribute('#quickBtn', 'aria-pressed');
      ok('はじめは見開きを通す', await on() === 'false');
      await p.click('#quickBtn'); ok('押すと切り替わる', await on() === 'true');
      await p.reload({ waitUntil: 'domcontentloaded' }); await p.waitForSelector('#tabs .tab'); ok('開き直しても残る', await on() === 'true');
      await p.locator(book(3)).first().click(); await wait(p, () => current);
      ok('見開きを通さずに開く', await p.evaluate(i => current.id === i && !bookState && state.recent[0].id === i && document.getElementById('fbtns').classList.contains('show'), id(3)));
      await back(p); await quiet(p); await wait(p, () => 'none' in rec.at); const ms = await p.evaluate(() => rec.at.none); ok('🏠で棚に戻る動きも短い', await shown(p, 3) && ms < 1100, ms);
      await pull(p, 0); ok('改訂の本は見開きを通す', await p.evaluate(() => !current)); await p.click('#bookBar .main'); await quiet(p);
      await p.click('#quickBtn'); await pull(p, 4); ok('戻すと見開きを通す', await p.evaluate(() => !current)); await p.click('#bookBar .main'); await quiet(p);
      await p.setViewportSize({ width: 320, height: 640 }); const q = await p.locator('#q').boundingBox(), g = await p.locator('.bar button').last().boundingBox(); ok('狭い画面でも収まる', q.width > 80 && g.x + g.width <= 320, [q, g]);
      return p;
    }],
    ['検索の改行で、先頭の本を開く', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' });
      await p.fill('#q', 'ひみつ'); await p.press('#q', 'Enter'); await p.waitForTimeout(500);
      ok('合言葉の改行では開かない', await p.evaluate(() => !bookState && secretOpen()));
      await p.fill('#q', '本3'); await p.press('#q', 'Enter'); await wait(p, () => current);
      ok('見つかった本が、見開きを通さずに開く', await p.evaluate(i => current.id === i && !bookState, id(3)));
      return p;
    }],
  ],
  data: [   // 書き出し・読み込み・設定の復元
    ['photo-location の新しい記録と展示の写真も、書き出して戻せる', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }), said = []; p.on('dialog', d => { said.push(d.message()); d.accept(); });
      const put = () => p.evaluate(async () => {   // 写しは古いまま（savedAt 100）、本体だけ新しい（200）
        const j = (t, n) => JSON.stringify({ records: Array(n).fill({ id: 1 }), folders: [], savedAt: t });
        localStorage.setItem(LOC_KEY, j(100, 1)); localStorage.setItem(LOC_FLAG, 'idb');
        let db = await locDb(true); await photoRun(db, 'readwrite', s => { s.put({ json: j(200, 5), savedAt: 200, mirrorAt: 100 }, 'state'); }, LOC_STORE); db.close();
        db = await expoDb(true); await photoRun(db, 'readwrite', s => { s.put({ id: 'p1', title: '海', ratio: 1.5, t: 9, blob: new Blob([new Uint8Array([1, 2, 250])], { type: 'image/png' }) }); s.put({ id: 'p2', title: '空', ratio: 1, t: 9, blob: null }); }, EXPO_STORE); db.close();
        await new Promise(r => { const q = indexedDB.open('overlay_db', 4); q.onsuccess = () => { q.result.close(); r(); }; });
      });
      await put(); await p.evaluate(() => openFullBackup()); const text = await p.evaluate(() => document.getElementById('editBody').innerText);
      ok('本体が新しいことを出す', text.includes('photo-location の記録の本体') && text.includes('展示の写真 2枚'), text);
      ok('入らないものの名前を出す', text.includes('overlay：素材の画像'), text);
      const [d] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => exportAll())]), file = await d.path(), j = JSON.parse(fs.readFileSync(file, 'utf8'));
      ok('ファイルに本体と写真が入る', JSON.parse(j.records['photo-location'].json).records.length === 5 && j.exhibition.length === 2, Object.keys(j));
      ok('済んだ画面にも、入らないものを出す', await p.evaluate(() => document.getElementById('editBody').innerText.includes('overlay：素材の画像')));
      // 別の内容になった端末へ戻す
      await p.evaluate(async () => {
        localStorage.setItem(LOC_KEY, JSON.stringify({ records: [], folders: [], savedAt: 900 }));
        let db = await locDb(); await photoRun(db, 'readwrite', s => { s.put({ json: '{"records":[],"folders":[]}', savedAt: 900, mirrorAt: 900 }, 'state'); }, LOC_STORE); db.close();
        db = await expoDb(); await photoRun(db, 'readwrite', s => { s.clear(); }, EXPO_STORE); db.close(); await openFullBackup();
      });
      await Promise.all([p.waitForNavigation(), p.setInputFiles('#fullImport', file)]); await p.waitForFunction(() => typeof readLoc === 'function');
      const r = await p.evaluate(async () => {
        const l = await readLoc(), db = await expoDb(), e = await photoRun(db, 'readonly', s => s.getAll(), EXPO_STORE); db.close();
        const d = await locDb(), prev = await photoRun(d, 'readonly', s => s.get('previous'), LOC_STORE); d.close();
        return { n: JSON.parse(l.json).records.length, newer: l.newer, prev: prev.savedAt, e: e.length, title: e[0].title, type: e[0].blob.type, bytes: [...new Uint8Array(await e[0].blob.arrayBuffer())], none: e[1].blob };
      });
      ok('新しい方の記録が戻る', r.n === 5 && r.newer, r); ok('前の本体を1つ残す', r.prev === 900, r);
      ok('写真が同じ中身で戻る', r.e === 2 && r.title === '海' && r.type === 'image/png' && r.bytes.join() === '1,2,250' && r.none === null, r);
      return p;
    }],
    ['写しの方が新しい時は写しを使い、書き込めなくても本体で戻る', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }); p.on('dialog', d => d.accept());
      const got = await p.evaluate(async () => {
        const j = (t, n) => JSON.stringify({ records: Array(n).fill({ id: 1 }), folders: [], savedAt: t }), none = await readLoc();
        localStorage.setItem(LOC_KEY, j(300, 3));
        const db = await locDb(true); await photoRun(db, 'readwrite', s => { s.put({ json: j(200, 5), savedAt: 200, mirrorAt: 100 }, 'state'); }, LOC_STORE); db.close();
        const x = await readLoc(); return { none, n: JSON.parse(x.json).records.length, at: x.savedAt };
      });
      ok('使っていなければ、何も入れない', got.none === null, got); ok('写しを使う', got.n === 3 && got.at === 300, got);
      const f = { kind: 'hanecat-apps-backup', version: 1, items: { 'photo-location-v1': JSON.stringify({ records: [1], folders: [], savedAt: 5, pad: 'x'.repeat(6e6) }), 'kb_x': '1' }, records: { 'photo-location': { json: '{"records":[1,2],"folders":[]}', savedAt: 9, mirrorAt: 5 } } };
      await p.evaluate(() => openFullBackup());
      await Promise.all([p.waitForNavigation(), p.setInputFiles('#fullImport', { name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(f)) })]); await p.waitForFunction(() => typeof readLoc === 'function');
      const r = await p.evaluate(async () => ({ n: JSON.parse((await readLoc()).json).records.length, copy: localStorage.getItem(LOC_KEY), flag: localStorage.getItem(LOC_FLAG), kb: localStorage.getItem('kb_x') }));
      ok('大きすぎる写しは残さず、本体から読める', r.n === 2 && r.copy === null && r.flag === 'idb' && r.kb === '1', r);
      return p;
    }],
    ['設定のバックアップの名前は、朝9時より前でも今日の日付', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }); await (await ctx.newCDPSession(p)).send('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Tokyo' });
      const name = await p.evaluate(() => {   // 日本時間 2026-12-25 7:30
        const D = Date, click = HTMLAnchorElement.prototype.click; let n; window.Date = class extends D { constructor(...a) { a.length ? super(...a) : super('2026-12-24T22:30:00Z'); } };
        HTMLAnchorElement.prototype.click = function () { n = this.download; }; exportData(); window.Date = D; HTMLAnchorElement.prototype.click = click; return n;
      });
      ok('今日の日付になる', name === 'ランチャー_2026-12-25.json', name);
      return p;
    }],
    ['違うファイル・壊れたファイルでは、設定を変えない', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }), said = []; p.on('dialog', d => { said.push(d.message()); d.accept(); });
      const before = await p.evaluate(() => localStorage.getItem(APP_KEY));
      for (const [t, w] of [[{ kind: 'hanecat-apps-backup', items: {} }, '全アプリのデータ'], [{ a: 1 }, '設定のファイルではありません'], [{ order: [], favs: null }, '壊れています'], [[1], '設定のファイルではありません']]) {
        const n = said.length; await p.setInputFiles('#import-file', { name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(t)) }); await p.waitForTimeout(200);
        ok('断る理由を出す: ' + w, said.length === n + 1 && said[n].includes(w), said.slice(n));
      }
      ok('設定はそのまま', await p.evaluate(b => localStorage.getItem(APP_KEY) === b, before));
      return p;
    }],
    ['復元した後、元の設定に戻せる', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }); p.on('dialog', d => d.accept());
      await p.evaluate(() => openMenu()); ok('控えがない時は、戻すボタンを出さない', await p.evaluate(() => document.getElementById('undoBtn').style.display === 'none'));
      await Promise.all([p.waitForNavigation(), p.setInputFiles('#import-file', { name: 'a.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ order: [], favs: [id(3)], names: { [id(3)]: '新しい名' } })) })]);
      await p.waitForFunction(() => typeof cats !== 'undefined'); ok('復元される', await p.evaluate(i => state.favs.join() === i && state.names[i] === '新しい名', id(3)));
      await p.evaluate(() => { openMenu(); menuTab('data'); }); await Promise.all([p.waitForNavigation(), p.click('#undoBtn')]);
      await p.waitForFunction(() => typeof cats !== 'undefined'); ok('元に戻る', await p.evaluate(i => state.favs.join() === i && state.folders.length === 1, id(1)));
      return p;
    }],
    ['保存されている設定の一部が壊れていても、棚が出る', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' });
      await p.evaluate(() => { const s = loadState(); s.favs = null; s.recent = 5; localStorage.setItem(APP_KEY, JSON.stringify(s)); }); await p.reload(); await p.waitForFunction(() => typeof cats !== 'undefined');
      ok('棚が出て、ほかの設定は残る', (await titles(p)).includes('本3') && await p.evaluate(() => state.folders.length === 1));
      return p;
    }],
  ],
  offline: [   // 圏外
    ['圏外でも棚が開き、開けない本が薄くなる', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' });
      await p.evaluate(async () => { await navigator.serviceWorker.ready; const c = await caches.open('event-flow-shell-v2'); await c.put(location.origin + '/a3.html', new Response('<title>本3</title>', { headers: { 'Content-Type': 'text/html' } })); });
      await p.waitForFunction(async () => !!(await caches.match('/launcher.html'))); await p.reload();
      await ctx.setOffline(true); await p.goto(ctx.base + '/launcher.html?v=99', { waitUntil: 'domcontentloaded' });
      await wait(p, () => document.getElementById('offCss').textContent);
      const op = n => p.evaluate(s => getComputedStyle(document.querySelector(s)).opacity, book(n));
      ok('控えのある本はそのまま、ない本は薄い', (await op(3)) === '1' && (await op(4)) === '0.42', [await op(3), await op(4)]);
      ok('圏外と出る', await p.evaluate(() => document.getElementById('status').textContent.includes('圏外')));
      let asked = 0; p.on('dialog', d => { asked++; d.dismiss(); }); await p.click(book(4)); await p.waitForTimeout(200);
      ok('薄い本は、開く前に確認する', asked === 1 && await p.evaluate(() => !bookState));
      await ctx.setOffline(false); await wait(p, () => !document.getElementById('offCss').textContent);
      ok('電波が戻ると、元の濃さに戻る', (await op(4)) === '1');
      return p;
    }],
    ['圏外で開いた改訂の本は、改訂のまま残る', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'rev' }); p.on('dialog', d => d.accept());
      await ctx.setOffline(true); await wait(p, () => document.getElementById('offCss').textContent); await pull(p, 0);
      ok('読めない紙は挟まない', await p.evaluate(() => !document.querySelector('.slip')));
      await p.click('#bookBar .main'); await quiet(p); ok('改訂のまま、元の場所に収まる', (await tabs(p)).includes('改訂 3') && await shown(p, 0));
      await ctx.setOffline(false); await wait(p, () => !document.getElementById('offCss').textContent); await pull(p, 0); ok('電波が戻ってから開くと外れる', (await tabs(p)).includes('改訂 2'));
      return p;
    }],
    ['新しい版があれば、控えより先に出す', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' });
      await p.evaluate(async () => { await navigator.serviceWorker.ready; const c = await caches.open('launcher-shell-v1'); await c.put('/launcher.html', new Response('古い控え', { headers: { 'Content-Type': 'text/html' } })); });
      await p.reload(); ok('ネットの版が出る', await p.evaluate(() => typeof cats !== 'undefined'));
      await p.waitForFunction(async () => (await (await caches.match('/launcher.html')).text()).length > 1000); ok('控えも新しくなる', true);
      ok('ほかのアプリは受け持たない', await p.evaluate(async () => { const f = document.createElement('iframe'); f.src = '/a1.html'; document.body.append(f); await new Promise(r => { f.onload = r; }); return !f.contentWindow.navigator.serviceWorker.controller; }));
      return p;
    }],
  ],
  menu: [   // 設定の画面
    ['3つの見出しに分かれ、どれも1画面に収まる', async (ctx, ok) => {
      const p = await open(ctx, { tab: 'all' }); await p.evaluate(() => openMenu());
      for (const [m, n] of [['tidy', 7], ['shelf', 5], ['data', 4]]) {
        await p.click(`.mtabs [data-m="${m}"]`);
        const r = await p.evaluate(() => { const e = document.querySelector('#menuBg .sheet'); return { over: e.scrollHeight - e.clientHeight, n: [...document.querySelectorAll('.mgrp button')].filter(b => b.offsetParent).length }; });
        ok(m, r.over <= 0 && r.n >= n - 1 && r.n <= n, r);
      }
      return p;
    }],
  ],
};

(async () => {
  const srv = http.createServer((q, r) => {
    const u = q.url.split('?')[0];
    if (u === '/launcher.html') { r.setHeader('Content-Type', 'text/html; charset=utf-8'); return fs.createReadStream(TARGET).pipe(r); }
    if (u === '/launcher-sw.js') { r.setHeader('Content-Type', 'text/javascript'); return fs.createReadStream(path.join(__dirname, '../../launcher-sw.js')).pipe(r); }
    const m = u.match(/^\/a(\d)\.html$/);   // 仮のアプリ。題名はランチャーが読みに来るので、本ごとに変える
    if (m) { r.setHeader('Content-Type', 'text/html; charset=utf-8'); return r.end(`<!doctype html><title>本${m[1]}</title><p>app</p>`); }
    if (LIVE[u]) { const l = LIVE[u](q); r.setHeader('Content-Type', 'text/html; charset=utf-8'); r.setHeader('Last-Modified', new Date(l.at).toUTCString()); return r.end(l.body); }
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
