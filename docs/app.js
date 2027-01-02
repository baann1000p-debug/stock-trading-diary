'use strict';
(() => {
  const $ = (selector) => document.querySelector(selector);
  if (/^#[1-9]\d*$/.test(location.hash)) $('#uid').value = location.hash.slice(1);
  const status = $('#status'),
    note = $('#note'),
    message = $('#message');
  let base,
    token,
    folder,
    entries,
    current,
    sha,
    saved = '',
    busy = false;
  const dirty = () => note.value !== saved;
  const mayLeave = () => !dirty() || confirm('保存していないメモを破棄しますか？');
  const state = (entry) => (Number(entry.remaining) > 0 ? '保有中' : '決済済');
  const date = (value) =>
    value ? new Date(value).toLocaleDateString('ja-JP', { timeZone: 'Asia/Tokyo' }) : '日付不明';
  const number = (value) => (value == null ? '—' : Number(value).toLocaleString('ja-JP'));
  const notePath = () => folder + '/notes/' + current.id + '.md';
  let demo = false;
  const samples = new Map();

  async function checkPrivate() {
    const repo = await api('');
    if (repo.private !== true || repo.visibility !== 'private')
      throw Error('取引データを保存している非公開リポジトリを指定してください。');
  }

  async function api(path, body, raw = false) {
    const response = await fetch(base + path, {
      method: body ? 'PUT' : 'GET',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(25000),
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (response.status === 404 && !body && (raw || path.endsWith('.md'))) return null;
    if (!response.ok) {
      if ([409, 422].includes(response.status))
        throw Error('保存できません。メモをコピーし、再接続して最新版を確認してください。');
      throw Error(
        'GitHub HTTP ' + response.status + '。リポジトリ名、権限、同期状況を確認してください。'
      );
    }
    return raw ? response.text() : response.json();
  }

  let filter = null;
  function periodSales(entry, period = filter) {
    return period
      ? entry.sales.filter((sale) => periodLabel(sale.sold_at, period.unit) === period.label)
      : entry.sales;
  }

  function visibleEntries(period) {
    const query = $('#search').value.trim().toLowerCase();
    const status = $('#state').value;
    return entries.filter((e) =>
      (e.ticker + ' ' + (e.name || '')).toLowerCase().includes(query) &&
      (!status || state(e) === status) &&
      (!period || periodSales(e, period).length > 0)
    );
  }

  function renderList() {
    const list = $('#list');
    list.replaceChildren();
    const matches = visibleEntries(filter);
    $('article').hidden = !matches.includes(current);
    for (const e of matches) {
      const name = e.ticker + ' ' + (e.name || '');
      const item = document.createElement('button');
      item.textContent =
        name + '\n' + (filter ? '決済 ' + date(periodSales(e).at(-1).sold_at)
          : e.entry_date || date(e.sales[0]?.sold_at)) + '   ·   ' + state(e);
      item.setAttribute('aria-current', String(current === e));
      item.onclick = () => openEntry(e);
      list.append(item);
    }
    if (!list.childElementCount) list.textContent = '該当する取引はありません';
  }

  async function openEntry(entry) {
    if (busy || current === entry || !mayLeave()) return;
    busy = true;
    current = entry;
    renderList();
    $('article').hidden = false;
    $('#title').textContent = entry.name || entry.ticker;
    $('#meta').textContent = [
      entry.ticker,
      entry.industry,
      entry.side === 'SELL' ? '売建' : entry.side === 'BUY' ? '買建' : '',
      state(entry),
    ]
      .filter(Boolean)
      .join('  /  ');
    renderFacts(entry);
    await loadNote(entry);
  }

  function renderFacts(entry) {
    const sales = periodSales(entry);
    const facts = $('#facts');
    facts.replaceChildren();
    const total = entry.sales.reduce((n, s) => n + Number(s.quantity), Number(entry.remaining));
    const pnl = totalProfit(sales);
    for (const [label, value] of Object.entries({
      建日: entry.entry_date || '—',
      建値: number(entry.entry_price),
      合計数量: number(total),
      保有数量: number(entry.remaining),
      直近終値: number(entry.close_price),
      [filter ? '期間損益' : '確定損益']: number(pnl),
    })) {
      const box = document.createElement('div'),
        dt = document.createElement('dt'),
        dd = document.createElement('dd');
      dt.textContent = label;
      dd.textContent = value;
      box.append(dt, dd);
      facts.append(box);
    }
    $('#sales').replaceChildren(
      ...sales.map((s) => {
        const line = document.createElement('p');
        line.textContent =
          date(s.sold_at) +
          '　' +
          number(s.quantity) +
          '株　' +
          number(s.entry_price) +
          ' → ' +
          number(s.sell_price) +
          '　損益 ' +
          number(s.realized_pnl);
        return line;
      })
    );
  }

  async function loadNote(entry) {
    note.value = saved = '';
    note.disabled = $('#save').disabled = true;
    message.textContent = '読み込み中…';
    try {
      if (!/^[a-zA-Z0-9-]+$/.test(entry.id)) throw Error('日記IDを確認してください');
      const file = demo ? null : await api(notePath());
      if (file && (file.encoding !== 'base64' || !file.sha)) throw Error('メモを読み込めません');
      sha = file?.sha;
      note.value = file
        ? new TextDecoder().decode(Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0)))
        : samples.get(entry.id) || '';
      saved = note.value;
      note.disabled = $('#save').disabled = false;
      message.textContent = '';
    } catch (err) {
      message.textContent = err.message;
    } finally {
      busy = false;
    }
  }

  function selectMenu(selected) {
    for (const button of document.querySelectorAll('#menu button')) {
      const active = button === selected;
      button.setAttribute('aria-current', String(active));
      for (const id of button.getAttribute('aria-controls').split(' ')) {
        document.getElementById(id).hidden = !active;
      }
    }
  }
  for (const button of document.querySelectorAll('#menu button')) {
    button.onclick = () => selectMenu(button);
  }

  function renderNews(snapshot) {
    const news = $('#news');
    const picks = $('#picks');
    news.replaceChildren();
    picks.replaceChildren();
    for (const label of document.querySelectorAll('.as-of')) {
      label.textContent = snapshot?.created_at ? '分析日 ' + date(snapshot.created_at) : '';
    }
    const topics = snapshot?.macroNewsAnalysis;
    if (!Array.isArray(topics) || !topics.length) {
      news.textContent = snapshot ? 'マクロニュースはありません。' : 'マクロニュースは未同期です。';
    }
    function add(parent, tag, text) {
      const element = document.createElement(tag);
      element.textContent = text;
      parent.append(element);
      return element;
    }
    for (const topic of Array.isArray(topics) ? topics : []) {
      if (!topic) continue;
      const card = add(news, 'section', '');
      card.className = 'card';
      add(card, 'h2', topic.newsTitle || '見出しなし');
      if (topic.newsSummary) add(card, 'p', topic.newsSummary);
    }
    const stocks = snapshot?.recommendedStocks;
    const filters = $('#pick-filters');
    filters.hidden = !Array.isArray(stocks) || !stocks.length;
    if (filters.hidden) {
      picks.textContent = Array.isArray(stocks) ? '推薦銘柄はありません。' : '推薦銘柄は未同期です。';
      return;
    }
    const [sideGroup, periodGroup] = filters.children;
    const selected = (group) => group.querySelector('[aria-pressed="true"]').value;
    function renderPicks() {
      picks.replaceChildren();
      const side = selected(sideGroup);
      const todayOnly = selected(periodGroup) === 'today';
      const today = date(new Date());
      for (const stock of stocks) {
        if (!stock || (side !== 'all' && stock.side !== side)) continue;
        if (todayOnly && date(stock.recommended_at) !== today) continue;
        renderPick(stock);
      }
      if (!picks.childElementCount) picks.textContent = '条件に合う推薦銘柄はありません。';
    }
    for (const button of filters.querySelectorAll('button')) {
      button.onclick = () => {
        for (const option of button.parentElement.children) {
          option.setAttribute('aria-pressed', String(option === button));
        }
        renderPicks();
      };
    }
    renderPicks();

    function renderPick(stock) {
      const pick = add(picks, 'section', '');
      pick.className = 'card';
      add(pick, 'h2', [stock.ticker, stock.name].filter(Boolean).join(' '));
      const side = stock.side === 'SELL' ? '売り' : stock.side === 'BUY' ? '買い' : '';
      const info = [side, stock.recommended_at && '推薦日 ' + date(stock.recommended_at)];
      if (info.some(Boolean)) add(pick, 'small', info.filter(Boolean).join(' · '));
      add(pick, 'p', '推薦理由　' + (stock.reason || '記録なし'));
      const ticker = String(stock.ticker ?? '').trim().toUpperCase();
      const code = ticker.match(/^([0-9][0-9A-Z][0-9][0-9A-Z])(?:\.([TNSF]))?$/);
      if (code) {
        const symbol = code[1] + '.' + (code[2] || 'T');
        const chart = add(pick, 'a', 'チャートを開く ↗');
        chart.className = 'chart-link';
        chart.href = 'https://finance.yahoo.co.jp/quote/' + symbol + '/chart';
        chart.target = '_blank';
        chart.rel = 'noopener noreferrer';
        chart.setAttribute('aria-label', symbol + ' のチャートをYahoo!ファイナンスで開く（別タブ）');
        add(pick, 'small', 'Yahoo!ファイナンス');
      }
    }
  }

  function totalProfit(sales) {
    return sales.some((s) => s.realized_pnl == null || !Number.isFinite(Number(s.realized_pnl)))
      ? null
      : sales.reduce((sum, s) => sum + Number(s.realized_pnl), 0);
  }

  const tokyoDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' });
  function periodLabel(value, unit) {
    const sold = new Date(value);
    if (!value || isNaN(sold.getTime())) return '日付不明';
    const day = tokyoDay.format(sold);
    if (unit === 'day') return day;
    if (unit === 'month') return day.slice(0, 7);
    // 日本時間の日付を基準に、端末のタイムゾーンに依存せず月曜と日曜を求める。
    const monday = new Date(day);
    monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
    const sunday = new Date(monday);
    sunday.setUTCDate(monday.getUTCDate() + 6);
    return monday.toISOString().slice(0, 10) + ' ～ ' + sunday.toISOString().slice(0, 10);
  }

  function previousPeriod(label, unit) {
    const start = new Date(unit === 'month' ? label + '-01' : label.slice(0, 10));
    if (unit === 'month') start.setUTCMonth(start.getUTCMonth() - 1);
    else start.setUTCDate(start.getUTCDate() - (unit === 'week' ? 7 : 1));
    return periodLabel(start, unit);
  }

  function selectPeriod(period, selected) {
    if (busy) return;
    const matches = visibleEntries(period);
    const next = matches.includes(current) ? current : matches[0];
    if (next !== current && !mayLeave()) return;
    filter = period;
    $('#trade-period').textContent = filter
      ? '決済期間　' + filter.label + '（メモは建玉ごとに共通）'
      : 'すべての期間';
    for (const button of document.querySelectorAll('#periods button')) {
      button.setAttribute('aria-pressed', String(button === selected));
    }
    if (next !== current) {
      current = undefined;
      saved = note.value = '';
      $('article').hidden = true;
      if (next) return openEntry(next);
    } else if (current) {
      renderFacts(current);
    }
    renderList();
    return true;
  }

  function markPeriod() {
    for (const button of document.querySelectorAll('#history-rows button')) {
      const active = button.textContent === filter?.label;
      button.setAttribute('aria-pressed', String(active));
      button.closest('tr').classList.toggle('selected', active);
    }
  }

  function showHistory(sales, selected) {
    const all = selected.dataset.period === 'all';
    const unit = all ? 'day' : selected.dataset.period;
    const comparison = $('#periods [data-period="' + unit + '"]');
    const groups = new Map();
    for (const sale of sales) {
      const label = periodLabel(sale.sold_at, unit);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label).push(sale);
    }
    const labels = [...groups.keys()].sort();
    const latest = labels.filter((label) => label !== '日付不明').at(-1) || '日付不明';
    const selection = selectPeriod(all ? null : { unit, label: latest }, selected);
    if (!selection) return;
    $('#comparison').textContent = comparison.textContent;
    const rows = $('#history-rows');
    rows.replaceChildren();
    $('#history-scroll').hidden = !sales.length;
    $('#history-scroll').scrollTop = 0;
    $('#period-info').textContent = sales.length
      ? '日本時間の決済日で集計。' +
        (unit === 'week' ? '週は月曜から日曜まで。' : '') +
        comparison.textContent + 'は直前の期間損益との差額です。決済のない期間は0円として比較し、表では省略します。期間を選ぶと取引一覧を絞り込めます。'
      : '決済履歴はありません。';
    let cumulative = groups.has('日付不明') ? null : 0;
    const profits = new Map();
    for (const label of labels) {
      const group = groups.get(label);
      const profit = totalProfit(group);
      let change = null;
      if (label !== '日付不明') {
        const previous = previousPeriod(label, unit);
        const baseline = profits.has(previous) ? profits.get(previous) : 0;
        if (profits.size && profit != null && baseline != null) change = profit - baseline;
        profits.set(label, profit);
      }
      cumulative = cumulative == null || profit == null ? null : cumulative + profit;
      const row = rows.insertRow(0);
      const button = document.createElement('button');
      button.textContent = label;
      button.onclick = () => {
        if (selectPeriod({ unit, label }, comparison)) markPeriod();
      };
      row.insertCell().append(button);
      row.insertCell().textContent = group.length + '回';
      for (const amount of [profit, change, cumulative]) {
        const cell = row.insertCell();
        const sign = cell.cellIndex === 3 && amount > 0 ? '+' : '';
        cell.textContent = amount == null ? '—' : sign + number(amount) + '円';
        if (amount < 0) cell.className = 'loss';
      }
    }
    markPeriod();
    return selection;
  }

  async function showDiary(records, snapshot) {
    const latest = (e) => e.sales.at(-1)?.sold_at || e.entry_date || '';
    entries = records.sort((a, b) => latest(b).localeCompare(latest(a)));
    const sales = entries.flatMap((e) => e.sales);
    $('#holdings').textContent = entries.filter((e) => state(e) === '保有中').length + '件';
    $('#sold').textContent = sales.length + '回';
    const profit = totalProfit(sales);
    $('#profit').textContent = profit == null ? '—' : number(profit) + '円';
    for (const button of document.querySelectorAll('#periods button')) {
      button.disabled = !sales.length && button.dataset.period !== 'all';
      button.onclick = () => showHistory(sales, button);
    }
    const initialSelection = showHistory(sales, $('#periods button'));
    renderNews(snapshot);
    $('#menu').hidden = false;
    selectMenu($('#menu button'));
    $('#connect').hidden = true;
    $('#logout').hidden = false;
    status.textContent = demo
      ? 'サンプル表示中。メモはこのページを閉じると消えます。'
      : entries.length + '件の取引';
    await initialSelection;
  }

  $('#demo').onclick = () => {
    if (busy) return;
    demo = true;
    $('#token').value = '';
    samples.set(
      'example-1',
      '購入理由\n出来高と高値の更新を確認した。\n\n次に確認すること\n決算前に保有方針を見直す。'
    );
    return showDiary(
      [
        {
          id: 'example-1',
          ticker: 'DEMO1',
          name: '青葉工業（架空）',
          side: 'BUY',
          entry_date: '2026-04-08',
          entry_price: 1240,
          close_price: 1268,
          remaining: 100,
          sales: [],
        },
        {
          id: 'example-2',
          ticker: 'DEMO2',
          name: 'みなと電機（架空）',
          side: 'BUY',
          entry_date: '2026-03-18',
          entry_price: 810,
          remaining: 0,
          sales: [
            {
              sold_at: '2026-03-27',
              entry_price: 810,
              quantity: 100,
              sell_price: 802,
              realized_pnl: -800,
            },
            {
              sold_at: '2026-03-31',
              entry_price: 810,
              quantity: 100,
              sell_price: 818,
              realized_pnl: 800,
            },
            {
              sold_at: '2026-04-03',
              entry_price: 810,
              quantity: 100,
              sell_price: 853,
              realized_pnl: 4300,
            },
          ],
        },
      ],
      {
        created_at: '2026-04-08',
        macroNewsAnalysis: [
          {
            newsTitle: '国内の設備投資計画が拡大（架空）',
            newsSummary: '製造業で工場の自動化に向けた投資計画が相次いでいます。',
          },
        ],
        recommendedStocks: [
          {
            ticker: 'DEMO1',
            side: 'BUY',
            recommended_at: new Date().toISOString(),
            name: '青葉工業（架空）',
            reason: '自動組立ラインの新設で、同社の搬送装置の受注増が見込まれます。',
          },
          {
            ticker: 'DEMO2',
            side: 'SELL',
            recommended_at: new Date(Date.now() - 86400000).toISOString(),
            name: 'みなと電機（架空）',
            reason: '設備更新の延期に伴い、制御センサーの受注減が見込まれます。',
          },
        ],
      }
    );
  };

  $('#connect').onsubmit = async (event) => {
    event.preventDefault();
    if (busy) return;
    busy = true;
    status.textContent = '接続中…';
    base = 'https://api.github.com/repos/' + $('#repo').value.trim();
    folder = '/contents/journal/' + $('#uid').value;
    token = $('#token').value.trim();
    $('#token').value = '';
    try {
      await checkPrivate();
      const [raw, snapshot] = await Promise.all([
        api(folder + '/trades.json', null, true),
        api(folder + '/dashboard.json', null, true)
          .then(JSON.parse)
          .catch(() => undefined),
      ]);
      const dashboardError = snapshot !== null &&
        !Array.isArray(snapshot?.macroNewsAnalysis) && !Array.isArray(snapshot?.recommendedStocks);
      if (raw === null && (!snapshot || dashboardError))
        throw Error('データが見つかりません。ユーザーIDと初回同期の完了を確認してください。');
      const data = raw === null ? { version: 1, entries: [] } : JSON.parse(raw);
      if (data.version !== 1 || !Array.isArray(data.entries)) throw Error('未対応の形式です');
      busy = false;
      await showDiary(data.entries, dashboardError ? null : snapshot);
      if (raw === null) {
        $('#profit-history').hidden = true;
        status.textContent = '取引は未同期です。';
        for (const field of document.querySelectorAll('#dashboard dd')) field.textContent = '—';
      }
      if (dashboardError) {
        $('#news').textContent = 'マクロニュースを読み込めませんでした。';
        $('#picks').textContent = '推薦銘柄を読み込めませんでした。';
      }
    } catch (err) {
      token = '';
      status.textContent = err.message;
      return;
    } finally {
      busy = false;
    }
  };

  $('#editor').onsubmit = async (event) => {
    event.preventDefault();
    if (busy || note.disabled || !dirty()) return;
    busy = note.disabled = $('#save').disabled = true;
    message.textContent = '保存中…';
    try {
      if (demo) {
        saved = note.value;
        samples.set(current.id, saved);
        message.textContent = 'このページ内でのみ保存しました';
        return;
      }
      await checkPrivate();
      const bytes = new TextEncoder().encode(note.value);
      if (bytes.length > 900000) throw Error('メモは900KB以下にしてください');
      const content = btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
      const result = await api(notePath(), { message: 'Update journal note', content, sha });
      sha = result.content.sha;
      saved = note.value;
      message.textContent = '保存しました';
    } catch (err) {
      message.textContent = err.message;
    } finally {
      busy = note.disabled = $('#save').disabled = false;
    }
  };
  $('#search').oninput = $('#state').onchange = renderList;
  note.oninput = () => {
    message.textContent = dirty() ? '未保存' : '';
  };
  window.addEventListener('beforeunload', (event) => {
    if (dirty()) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
  $('#logout').onclick = () => {
    if (!mayLeave()) return;
    token = saved = note.value = '';
    location.reload();
  };
})();
