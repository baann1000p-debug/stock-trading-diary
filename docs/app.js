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
    if (response.status === 404 && path.endsWith('.md') && !body) return null;
    if (response.status === 404 && raw)
      throw Error('取引データが見つかりません。ユーザーIDと初回同期の完了を確認してください。');
    if (!response.ok) {
      if ([409, 422].includes(response.status))
        throw Error('保存できません。メモをコピーし、再接続して最新版を確認してください。');
      throw Error(
        'GitHub HTTP ' + response.status + '。リポジトリ名、権限、同期状況を確認してください。'
      );
    }
    return raw ? response.text() : response.json();
  }

  function renderList() {
    const list = $('#list');
    list.replaceChildren();
    for (const e of entries) {
      const name = e.ticker + ' ' + (e.name || '');
      if (
        !name.toLowerCase().includes($('#search').value.trim().toLowerCase()) ||
        ($('#state').value && state(e) !== $('#state').value)
      )
        continue;
      const item = document.createElement('button');
      item.textContent =
        name + '\n' + (e.entry_date || date(e.sales[0]?.sold_at)) + '   ·   ' + state(e);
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
    const facts = $('#facts');
    facts.replaceChildren();
    const total = entry.sales.reduce((n, s) => n + Number(s.quantity), Number(entry.remaining));
    const pnl = entry.sales.some((s) => s.realized_pnl == null)
      ? null
      : entry.sales.reduce((n, s) => n + Number(s.realized_pnl), 0);
    for (const [label, value] of Object.entries({
      建日: entry.entry_date || '—',
      建値: number(entry.entry_price),
      合計数量: number(total),
      保有数量: number(entry.remaining),
      直近終値: number(entry.close_price),
      確定損益: number(pnl),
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
      ...entry.sales.map((s) => {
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
    $('#analysis').textContent =
      [
        entry.score != null ? 'スコア ' + entry.score : '',
        entry.reason,
        entry.analysis,
        ...(entry.reasons || []),
      ]
        .filter(Boolean)
        .join('\n') || '記録なし';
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

  async function showDiary(records) {
    const latest = (e) => e.sales.at(-1)?.sold_at || e.entry_date || '';
    entries = records.sort((a, b) => latest(b).localeCompare(latest(a)));
    renderList();
    $('#connect').hidden = true;
    $('#workspace').hidden = $('#logout').hidden = false;
    status.textContent = demo
      ? 'サンプル表示中。メモはこのページを閉じると消えます。'
      : entries.length + '件の取引';
    if (entries.length) await openEntry(entries[0]);
  }

  $('#demo').onclick = () => {
    if (busy) return;
    demo = true;
    $('#token').value = '';
    samples.set(
      'example-1',
      '購入理由\n出来高と高値の更新を確認した。\n\n次に確認すること\n決算前に保有方針を見直す。'
    );
    return showDiary([
      {
        id: 'example-1',
        ticker: 'DEMO1',
        name: '青葉工業（架空）',
        side: 'BUY',
        entry_date: '2026-04-08',
        entry_price: 1240,
        close_price: 1268,
        remaining: 100,
        reason: '直近の高値を更新',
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
            sold_at: '2026-04-03',
            entry_price: 810,
            quantity: 100,
            sell_price: 853,
            realized_pnl: 4300,
          },
        ],
      },
    ]);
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
      const data = JSON.parse(await api(folder + '/trades.json', null, true));
      if (data.version !== 1 || !Array.isArray(data.entries)) throw Error('未対応の形式です');
      busy = false;
      await showDiary(data.entries);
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
