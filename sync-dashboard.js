'use strict';
const path = require('node:path');
const { createRequire } = require('node:module');

async function syncDashboard(env, read, request = fetch) {
  const {
    DIARY_GITHUB_OWNER: owner,
    DIARY_GITHUB_REPO: repo,
    DIARY_GITHUB_TOKEN: token,
    DIARY_USER_ID: id,
  } = env;
  if (
    env.DIARY_ENABLED !== 'true' ||
    !token ||
    !/^[1-9]\d*$/.test(id) ||
    ![owner, repo].every((v) => v && /^[a-z0-9_-][a-z0-9_.-]*$/i.test(v))
  )
    throw Error('日記の同期設定を確認してください');
  const base = 'https://api.github.com/repos/' + owner + '/' + repo;
  async function api(route, body) {
    const res = await request(base + route, {
      method: body ? 'PUT' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
      body: body && JSON.stringify(body),
    });
    if (route && !body && res.status === 404) return null;
    if (!res.ok) throw Error('GitHub HTTP ' + res.status);
    return res.json();
  }
  const meta = await api('');
  if (
    !meta.private ||
    meta.visibility !== 'private' ||
    meta.full_name.toLowerCase() !== (owner + '/' + repo).toLowerCase()
  )
    throw Error('指定した非公開リポジトリのみ同期できます');
  const route = '/contents/journal/' + id + '/dashboard.json';
  const previous = await api(route);
  const row = await read(Number(id));
  const snapshot = {
    created_at: row.created_at,
    macroNewsAnalysis: (row.news || []).map(({ newsTitle, newsSummary }) => ({
      newsTitle,
      newsSummary,
    })),
    recommendedStocks: row.recommendedStocks.map(({ ticker, name, reason, side, recommended_at }) => ({
      ticker,
      name,
      reason,
      side,
      recommended_at,
    })),
  };
  const content = Buffer.from(JSON.stringify(snapshot) + '\n').toString('base64');
  if (previous?.content?.replace(/\s/g, '') === content) return '変更なし';
  await api(route, { message: 'Update diary dashboard', content, sha: previous?.sha });
  return 'ニュース・推薦銘柄同期完了';
}

async function main() {
  const root = path.resolve(
    process.argv[2] || path.join(__dirname, '../stock-trading-support-tool')
  );
  const source = createRequire(path.join(root, 'package.json'));
  const env = source('dotenv').parse(require('node:fs').readFileSync(path.join(root, '.env')));
  if (!env.DB_HOST || !env.DB_DATABASE || !env.DB_USER) throw Error('DB設定を確認してください');
  const client = new (source('pg').Client)({
    host: env.DB_HOST,
    port: Number(env.DB_PORT || 5432),
    database: env.DB_DATABASE,
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    connectionTimeoutMillis: 5000,
  });
  try {
    console.log(
      await syncDashboard(env, async (userId) => {
        await client.connect();
        const result = await client.query(
          "SELECT created_at, macro_data->'macroNewsAnalysis' AS news FROM market_snapshots ORDER BY created_at DESC LIMIT 1"
        );
        const stocks = await client.query(
          `SELECT s.ticker, t.name, r.ai_recommendation_reason AS reason,
                 r.recommendation_type AS side, r.recommended_at
          FROM recommended_stocks r JOIN screened_stocks s ON s.id = r.screened_stock_id
          LEFT JOIN tickers t ON t.ticker = s.ticker
          WHERE (r.user_id IS NULL OR r.user_id = $1) AND r.is_custom IS NOT TRUE
          ORDER BY r.recommended_at DESC, r.id DESC`,
          [userId]
        );
        return { ...result.rows[0], recommendedStocks: stocks.rows };
      })
    );
  } finally {
    await client.end();
  }
}

if (require.main === module)
  main().catch((err) => {
    console.error('同期失敗', err.message);
    process.exitCode = 1;
  });
module.exports = { syncDashboard };
