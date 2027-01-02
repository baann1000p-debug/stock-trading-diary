const { syncDashboard } = require('../sync-dashboard');
const env = {
  DIARY_ENABLED: 'true',
  DIARY_USER_ID: '2',
  DIARY_GITHUB_OWNER: 'me',
  DIARY_GITHUB_REPO: 'private',
  DIARY_GITHUB_TOKEN: 'dummy',
};
const reply = (data) => ({ ok: true, json: async () => data });

test('公開リポジトリの場合はDBを読まない', async () => {
  const read = jest.fn();
  await expect(syncDashboard(env, read, async () => reply({ private: false }))).rejects.toThrow(
    '非公開'
  );
  expect(read).not.toHaveBeenCalled();
});

test('必要な項目だけを同期し、取引未同期でもニュースと理由を安全に表示する', async () => {
  const meta = reply({ private: true, visibility: 'private', full_name: 'me/private' });
  const request = jest
    .fn()
    .mockResolvedValueOnce(meta)
    .mockResolvedValueOnce(reply({ sha: 'old' }))
    .mockResolvedValueOnce(reply({}));
  await syncDashboard(
    env,
    async () => ({
      created_at: '2026-04-02',
      news: [
        {
          newsTitle: '設備投資',
          recommendedStocks: [{ ticker: 'NEWS' }],
        },
      ],
      recommendedStocks: [{ ticker: 'DEMO', name: '架空', reason: '<img src=x>', memo: 'secret' }],
    }),
    request
  );
  const [url, opts] = request.mock.calls[2];
  expect(url).toMatch(/journal\/2\/dashboard.json$/);
  const body = JSON.parse(opts.body);
  expect(body.sha).toBe('old');
  const json = Buffer.from(body.content, 'base64').toString();
  expect(json).not.toContain('secret');
  expect(json).not.toContain('NEWS');
  document.body.innerHTML = require('node:fs').readFileSync(
    require.resolve('../docs/index.html'),
    'utf8'
  );
  global.fetch = jest
    .fn()
    .mockResolvedValueOnce(meta)
    .mockResolvedValueOnce({ status: 404 })
    .mockResolvedValueOnce({ ok: true, text: async () => json });
  require('../docs/app');
  await document.querySelector('#connect').onsubmit({ preventDefault() {} });
  expect(document.querySelector('#profit').textContent).toBe('—');
  expect(document.querySelector('#news').textContent).toBe('設備投資');
  expect(document.querySelector('#picks').textContent).toBe(
    'DEMO 架空推薦理由　<img src=x>'
  );
  expect(document.querySelector('#picks img')).toBeNull();
});

test.each([
  [{ recommendedStocks: [{ ticker: 'TOOL', side: 'SELL', reason: '下落' }] }, 'TOOL売り推薦理由　下落'],
  [{ macroNewsAnalysis: [{ recommendedStocks: [{ ticker: 'NEWS' }] }] }, '推薦銘柄は未同期です。'],
  [{ macroNewsAnalysis: [], recommendedStocks: [] }, '推薦銘柄はありません。'],
])('ニュースと独立して推薦銘柄を表示する %#', async (snapshot, expected) => {
  jest.resetModules();
  document.body.innerHTML = require('node:fs').readFileSync(require.resolve('../docs/index.html'), 'utf8');
  global.fetch = jest.fn()
    .mockResolvedValueOnce(reply({ private: true, visibility: 'private', full_name: 'me/private' }))
    .mockResolvedValueOnce({ status: 404 })
    .mockResolvedValueOnce({ ok: true, text: async () => JSON.stringify(snapshot) });
  require('../docs/app');
  await document.querySelector('#connect').onsubmit({ preventDefault() {} });
  expect(document.querySelector('#picks').textContent).toBe(expected);
});
