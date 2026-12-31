const fs = require('node:fs');
const path = require('node:path');
const { TextEncoder, TextDecoder } = require('node:util');
Object.assign(global, { TextEncoder, TextDecoder });
beforeEach(() => {
  jest.resetModules();
  document.body.innerHTML = fs.readFileSync(
    path.resolve(__dirname, '../docs/index.html'),
    'utf8'
  );
  global.fetch = jest.fn();
  require('../docs/app');
});
test('サンプルの閲覧と保存はGitHubへ送信しない', async () => {
  await document.getElementById('demo').onclick();
  const note = document.getElementById('note');
  expect(note.value).toContain('購入理由');
  note.value = 'サンプル';
  await document.getElementById('editor').onsubmit({ preventDefault() {} });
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
    .mockResolvedValueOnce(reply({ private: true, visibility: 'private' }))
    .mockResolvedValueOnce(reply({ content: { sha: 'new' } }))
    .mockResolvedValueOnce(reply({ private: true, visibility: 'private' }))
    .mockResolvedValueOnce(reply(null, 409));
  get('repo').value = 'me/private';
  get('uid').value = '3';
  get('token').value = 'dummy';
  const event = { preventDefault: jest.fn() };
  await get('connect').onsubmit(event);
  expect(get('token').value).toBe('');
  expect(get('title').textContent).toBe('<img src=x>');
  expect(get('title').children).toHaveLength(0);
  get('note').value = '購入理由';
  await get('editor').onsubmit(event);
  const [url, opts] = fetch.mock.calls[4];
  expect(url).toMatch(/journal\/3\/notes\/r-1.md$/);
  expect(Buffer.from(JSON.parse(opts.body).content, 'base64').toString()).toBe('購入理由');
  get('note').value = '未保存のメモ';
  await get('editor').onsubmit(event);
  expect(JSON.parse(fetch.mock.calls[6][1].body).sha).toBe('new');
  expect(get('note').value).toBe('未保存のメモ');
  expect(get('message').textContent).toMatch(/最新版/);
  get('state').value = '決済済';
  get('state').onchange();
  expect(get('list').childElementCount).toBe(0);
});
