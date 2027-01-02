const fs = require('node:fs');
const path = require('node:path');
const { TextEncoder, TextDecoder } = require('node:util');
Object.assign(global, { TextEncoder, TextDecoder });
beforeEach(() => {
  jest.resetModules();
  document.body.innerHTML = fs.readFileSync(path.resolve(__dirname, '../docs/index.html'), 'utf8');
  global.fetch = jest.fn();
  require('../docs/app');
});
test('サンプルの閲覧と保存はGitHubへ送信しない', async () => {
  await document.getElementById('demo').onclick();
  expect(document.querySelector('#profit').textContent).toBe('4,300円');
  expect(document.querySelector('#holdings').textContent).toBe('1件');
  expect(document.querySelector('#sold').textContent).toBe('3回');
  expect(document.querySelectorAll('#picks h2')).toHaveLength(2);
  const note = document.getElementById('note');
  expect(note.value).toContain('購入理由');
  note.value = 'サンプル';
  await document.getElementById('editor').onsubmit({ preventDefault() {} });
  expect(fetch).not.toHaveBeenCalled();
});
const historyRows = () =>
  Array.from(document.querySelectorAll('#history-rows tr'), (row) =>
    Array.from(row.cells, (cell) => cell.textContent)
  );

afterEach(() => jest.useRealTimers());

test('前日の決済だけを銘柄と売買区分別に合算し、決済がなければ過去に遡らない', async () => {
  jest.useFakeTimers({ now: new Date('2027-01-01T15:00:00Z') });
  const entries = [
    { id: 'r-1', ticker: '1234', name: '青葉', side: 'BUY', sales: [
      { sold_at: '2026-12-31T14:59:59Z', realized_pnl: 500 },
      { sold_at: '2026-12-31T15:00:00Z', realized_pnl: 100 },
      { sold_at: '2027-01-01T15:00:00Z', realized_pnl: 600 },
    ] },
    { id: 'r-2', ticker: '1234', name: '青葉', side: 'BUY',
      sales: [{ sold_at: '2027-01-01T14:59:59Z', realized_pnl: '200' }] },
    { id: 'r-3', ticker: '1234', name: '青葉', side: 'SELL',
      sales: [{ sold_at: '2027-01-01T02:00:00Z', realized_pnl: -100 }] },
    { id: 'r-4', ticker: '5678', side: 'SELL',
      sales: [{ sold_at: '2026-12-31T02:00:00Z', realized_pnl: 400 }] },
  ];
  fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ private: true, visibility: 'private' }) })
    .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({ version: 1, entries }) })
    .mockResolvedValue({ status: 404 });
  await document.querySelector('#connect').onsubmit({ preventDefault() {} });
  expect(Array.from(document.querySelectorAll('#profit-history th'), (th) => th.textContent))
    .toEqual(['銘柄', '売買区分', '確定損益']);
  const day = document.querySelector('[data-period="day"]');
  day.click();
  expect(historyRows()).toEqual([['1234 青葉', '買い', '300円'], ['1234 青葉', '売り', '-100円']]);
  expect(document.querySelector('#period-info').textContent).toContain('2027-01-01');
  document.querySelector('[data-period="month"]').click();
  expect(historyRows()).toEqual([['1234 青葉', '買い', '500円'], ['5678', '売り', '400円']]);
  jest.setSystemTime(new Date('2027-01-05T00:00:00Z'));
  day.click();
  expect(historyRows()).toEqual([]);
  expect(document.querySelector('#period-info').textContent).toContain('決済はありません');
  expect(document.querySelector('#list').childElementCount).toBe(0);
});

test('期間選択で分割決済の明細と損益を絞り、すべてで保有中も表示する', async () => {
  jest.useFakeTimers({ now: new Date('2026-04-04T00:00:00Z') });
  const $ = (selector) => document.querySelector(selector);
  await $('#demo').onclick();
  expect($('#list').childElementCount).toBe(2);
  $('[data-period="day"]').click();
  expect($('#list').childElementCount).toBe(1);
  expect($('#title').textContent).toContain('みなと電機');
  expect($('#sales').childElementCount).toBe(1);
  expect($('#sales').textContent).toContain('2026/4/3');
  expect(historyRows()).toEqual([['DEMO2 みなと電機（架空）', '買い', '4,300円']]);
  $('#note').value = '分割決済のメモ';
  jest.setSystemTime(new Date('2026-04-06T00:00:00Z'));
  $('[data-period="week"]').click();
  expect($('#sales').childElementCount).toBe(2);
  expect($('#facts').textContent).toContain('期間損益5,100');
  expect(historyRows()).toEqual([['DEMO2 みなと電機（架空）', '買い', '5,100円']]);
  $('[data-period="month"]').click();
  expect(historyRows()).toEqual([['DEMO2 みなと電機（架空）', '買い', '0円']]);
  expect($('#trade-period').textContent).toContain('2026-03');
  expect($('#sales').childElementCount).toBe(2);
  expect($('#sales').textContent).not.toContain('2026/4/3');
  expect($('#facts').textContent).toContain('期間損益0');
  $('[data-period="all"]').click();
  expect($('#list').childElementCount).toBe(2);
  expect($('#sales').childElementCount).toBe(3);
  expect($('#note').value).toBe('分割決済のメモ');
});

test('未保存メモの破棄を取り消すと選択期間も変わらない', async () => {
  await document.querySelector('#demo').onclick();
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(false);
  document.querySelector('#note').value = '編集中';
  document.querySelector('[data-period="week"]').click();
  expect(document.querySelector('[data-period="all"]').getAttribute('aria-pressed')).toBe('true');
  expect(document.querySelector('#list').childElementCount).toBe(2);
  expect(document.querySelector('#note').value).toBe('編集中');
  confirm.mockRestore();
});

test('日本時間の月曜午前0時で週を分け、損益不明をゼロ扱いしない', async () => {
  jest.useFakeTimers({ now: new Date('2026-05-31T15:00:00Z') });
  const sales = [
    { sold_at: '2026-05-31T14:59:59Z', realized_pnl: '100' },
    { sold_at: '2026-05-31T15:00:00Z', realized_pnl: null },
    { sold_at: '2026-06-01T01:00:00Z', realized_pnl: '50' },
  ];
  const entries = [{ id: 'r-2', ticker: '1234', remaining: 0, sales }];
  fetch
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ private: true, visibility: 'private' }),
    })
    .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({ version: 1, entries }) })
    .mockResolvedValue({ status: 404 });
  await document.querySelector('#connect').onsubmit({ preventDefault() {} });
  expect(historyRows()).toEqual([['1234', '不明', '—']]);
  document.querySelector('[data-period="week"]').click();
  expect(historyRows()).toEqual([['1234', '不明', '100円']]);
});
test('メニューごとに表示を切り替え、未保存のメモを保持する', async () => {
  await document.querySelector('#demo').onclick();
  expect(document.querySelector('#workspace details')).toBeNull();
  const [overview, news, picks] = document.querySelectorAll('#menu button');
  const visible = () =>
    Array.from(document.querySelectorAll('main > section:not([hidden])'), (el) => el.id);
  expect(visible()).toEqual(['dashboard', 'workspace']);
  document.querySelector('#note').value = '編集中';
  news.click();
  expect(visible()).toEqual(['news-panel']);
  expect(document.querySelector('#news').textContent).not.toContain('DEMO1');
  picks.click();
  expect(visible()).toEqual(['picks-panel']);
  expect(document.querySelector('#picks').textContent).toContain('推薦理由');
  overview.click();
  expect(visible()).toEqual(['dashboard', 'workspace']);
  expect(document.querySelector('#note').value).toBe('編集中');
  expect(fetch).not.toHaveBeenCalled();
});
test('公開リポジトリにはアクセスを続けない', async () => {
  fetch.mockResolvedValue({
    ok: true,
    json: async () => ({ private: false, visibility: 'public' }),
  });
  await document.getElementById('connect').onsubmit({ preventDefault() {} });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(document.getElementById('status').textContent).toContain('非公開');
});
test('日記の接続・日本語メモの保存・競合時の保持・絞り込み', async () => {
  const get = (id) => document.getElementById(id);
  const reply = (data, status = 200) => ({
    status,
    ok: status < 300,
    json: async () => data,
    text: async () => JSON.stringify(data),
  });
  const data = {
    version: 1,
    entries: [{ id: 'r-1', ticker: '1234', name: '<img src=x>', remaining: 10, sales: [] }],
  };
  global.fetch = jest
    .fn()
    .mockResolvedValueOnce(reply({ private: true, visibility: 'private' }))
    .mockResolvedValueOnce(reply(data))
    .mockResolvedValueOnce(reply(null, 404))
    .mockResolvedValueOnce(reply(null, 404))
    .mockResolvedValueOnce(reply({ private: true, visibility: 'private' }))
    .mockResolvedValueOnce(reply({ content: { sha: 'new' } }))
    .mockResolvedValueOnce(reply({ private: true, visibility: 'private' }))
    .mockResolvedValueOnce(reply(null, 409));
  get('repo').value = 'me/private';
  get('uid').value = '3';
  get('token').value = 'dummy';
  const event = { preventDefault: jest.fn() };
  await get('connect').onsubmit(event);
  expect(get('news').textContent).toContain('未同期');
  expect(get('token').value).toBe('');
  expect(get('title').textContent).toBe('<img src=x>');
  expect(get('title').children).toHaveLength(0);
  get('note').value = '購入理由';
  await get('editor').onsubmit(event);
  const [url, opts] = fetch.mock.calls[5];
  expect(url).toMatch(/journal\/3\/notes\/r-1.md$/);
  expect(Buffer.from(JSON.parse(opts.body).content, 'base64').toString()).toBe('購入理由');
  get('note').value = '未保存のメモ';
  await get('editor').onsubmit(event);
  expect(JSON.parse(fetch.mock.calls[7][1].body).sha).toBe('new');
  expect(get('note').value).toBe('未保存のメモ');
  expect(get('message').textContent).toMatch(/最新版/);
  get('state').value = '決済済';
  get('state').onchange();
  expect(get('list').childElementCount).toBe(0);
});

test('推薦銘柄の売買区分と日本時間の本日を組み合わせて切り替える', async () => {
  jest.useFakeTimers({ now: new Date('2027-01-01T15:30:00Z') });
  try {
    const recommendedStocks = [
      { ticker: 'A', side: 'BUY', recommended_at: '2027-01-01T15:00:00Z' },
      { ticker: 'B', side: 'SELL', recommended_at: '2027-01-01T14:59:59Z' },
      { ticker: 'C', side: 'BUY' },
    ];
    fetch.mockResolvedValueOnce({
      ok: true,
      json: async () => ({ private: true, visibility: 'private', full_name: 'me/private' }),
    }).mockResolvedValueOnce({ status: 404 })
      .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({ recommendedStocks }) });
    await document.querySelector('#connect').onsubmit({ preventDefault() {} });
    document.querySelector('[aria-controls="picks-panel"]').click();
    const [both, buy, sell, today, all] = document.querySelectorAll('#pick-filters button');
    const tickers = () => Array.from(document.querySelectorAll('#picks h2'), (el) => el.textContent);
    expect(tickers()).toEqual(['A', 'B', 'C']);
    buy.click();
    expect(tickers()).toEqual(['A', 'C']);
    today.click();
    expect(tickers()).toEqual(['A']);
    sell.click();
    expect(today.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('#picks').textContent).toContain('条件に合う推薦銘柄はありません');
    all.click();
    expect(tickers()).toEqual(['B']);
    both.click();
    expect(tickers()).toEqual(['A', 'B', 'C']);
    expect(fetch).toHaveBeenCalledTimes(3);
  } finally {
    jest.useRealTimers();
  }
});

test('国内株のチャートを別タブで開くリンクを売買区分に合わせて表示する', async () => {
  const recommendedStocks = [
    { ticker: '7203.T', side: 'BUY' },
    { ticker: '130a', side: 'SELL' },
    { ticker: '../invalid', side: 'BUY' },
  ];
  fetch.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ private: true, visibility: 'private', full_name: 'me/private' }),
  }).mockResolvedValueOnce({ status: 404 })
    .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify({ recommendedStocks }) });
  await document.querySelector('#connect').onsubmit({ preventDefault() {} });
  document.querySelector('[aria-controls="picks-panel"]').click();
  expect(document.querySelectorAll('#picks a')).toHaveLength(2);
  const link = document.querySelector('#picks a');
  expect(link.href).toBe('https://finance.yahoo.co.jp/quote/7203.T/chart');
  expect(link.target).toBe('_blank');
  expect(link.rel).toBe('noopener noreferrer');
  document.querySelector('#pick-filters [value="SELL"]').click();
  expect(document.querySelector('#picks a').href).toBe('https://finance.yahoo.co.jp/quote/130A.T/chart');
  expect(fetch).toHaveBeenCalledTimes(3);
});
