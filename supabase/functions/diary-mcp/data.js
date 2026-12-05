// 記録（日記の節と LINE のメッセージ）を DB から読む。件数が少ない（年に千件ほど）ので全件を読み、短時間だけ覚えておく。
const CACHE_MS = 60_000;

export function createDataSource({ query, now = () => Date.now() }) {
  let cache = null;
  return {
    async getRecords() {
      if (cache && now() - cache.at < CACHE_MS) {
        return cache.rows;
      }
      const rows = [...(await query())];
      cache = { at: now(), rows };
      return rows;
    },
  };
}
