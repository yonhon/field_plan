半年に 1 度の、画面の速さ、計算のテストの効き目、DB の指摘（Advisors）、本物の DB での通しテスト、画面の迷い（Jev）、CodeQL の指摘と、使われていないコードの確かめです。

画面の速さの確かめです（`docs/performance.md`）。

- [ ] main を最新にし、ほかの重い処理を止める
- [ ] `node scripts/perf/run.mjs --record` で測る（いまの量と 1 年後の量）。前回と大きく違えば測り直す
- [ ] `docs/perf-runs.md` の前回の記録と比べ、「レビューに進む目安」（`docs/performance.md`）に当たるかを確かめ、気づいたことを最後の欄に書く
- [ ] iPhone（Safari）で、起動とタブの切り替え（日程、圃場図、台帳、履歴）を試し、もたつきを感じるかを、この Issue に書く
- [ ] Android の Chrome で、しばらく使っていなかったあとの起動のネットワークの記録を取り、`docs/perf-runs.md` の「実機の起動」の表に足す（取り方は `docs/performance.md` の「実機の起動のログ」）
- [ ] 本番のデータの件数が、前のレビューのときの 2 倍ほどになっていないかを確かめる（件数は、この Issue に書かない）
- [ ] 目安に当たったら、本物のデータでレビューし、直す候補を `performance` のラベルの Issue にする

計算のテストの効き目の確かめです（Mutation testing。docs/development.md の「Mutation testing」）。

- [ ] `node mutation/run.mjs` で全体を回し（9 分ほど）、`node mutation/summary.mjs` の表を `docs/mutation-runs.md` に足す
- [ ] `docs/mutation-runs.md` の前の記録より点数が下がったファイルは、`mutation/report/index.html` で Survived と NoCoverage を見て、直した所に当たるものにテストを足す
- [ ] StrykerJS で検算する: `node scripts/mutation.mjs app/geometry.js app/logs.js` と `node mutation/run.mjs app/geometry.js app/logs.js` を回し、`node mutation/summary.mjs --compare` の表を `docs/mutation-runs.md` の「StrykerJS との検算」に足す。どちらかだけで気づかない行が多ければ、どちらかの不具合を疑う
- [ ] 前回から増えた計算のファイルで、テストが行の 9 割以上を通るものは、`mutation/mutator.config.json` の `include` に足す

DB の指摘の確かめです（docs/development.md の「Supabase の Advisors」）。

- [ ] `bun x supabase db advisors --remote=byhthaiwbutqstrqbwwc --level info --output-format json | node scripts/advisors.mjs` を動かし、「読む指摘」を見る。直すものは Issue にし、今あってよいものは理由を確かめて `scripts/advisors.mjs` に足す

本物の DB での通しテストです（docs/development.md の「本物の DB で通しテストを流す」）。

- [ ] `bun x supabase start`（SQL が前回から変わっていれば `bun x supabase db reset` も）のあと、`FIELD_PLAN_E2E_DB=local-supabase` で流せるファイルを流し、結果を `docs/e2e-runs.md` に足す。終えたら `bun x supabase stop`

画面の迷いの確かめです（Jev。`docs/ui-brushup.md`）。

- [ ] `TYPESAFE_API_KEY="$(cat ~/.config/typesafe/api-key)" node tests/random/mixed-compare.mjs --seed 1 --seeds 6 --drivers 決まり,Jev` で流す（要約。費用は 0.02 ドルほど）。キーは流すときだけ渡す
- [ ] 届いた本数と「Jev の近づかない手の内訳」を `docs/jev-runs.md` に足し、前回の要約の行と比べる。届かない種や近づかない手が目に見えて増えていれば、`docs/ui-brushup.md` の「2. 迷った所を数える」から進める

操作を乱数で選んで流すテストの、種を多めに流す確かめです（docs/development.md の「操作を乱数で選んで流す」の「種を多めに流す」）。

- [ ] `mixed-goal.mjs` を種 1〜20 で流し、`mixed-compare.mjs --seed 1 --seeds 20 --drivers 決まり,でたらめ` を流す（Jev は呼ばない）。落ちた種と「見つかった」は、アプリの不具合か道具の誤りかを確かめ、不具合なら縮めて Issue にする

日記の写真の確かめです（docs/development.md の「使われていない写真を探す」）。

- [ ] `python scripts/diary_unused_photos.py` を動かす。使われていない写真や、一覧にないファイルがたまっていれば、一覧を見て確かめてから消す。多ければ、片付けから漏れる原因を探して Issue にする

Supabase から workflow を起動する token の確かめです（docs/development.md の「取り込みを Supabase から起動する」）。

- [ ] GitHub の Fine-grained tokens で、`supabase-dispatch-` で始まる token（field_plan、agri_db、shared_db_backup、farmers_sales_data_platform の 4 つ）の期限が、次の確かめ（半年後）より先かを見る。近ければ作り直し、それぞれの Vault の値を入れ替える
- [ ] 各リポジトリの Actions で、取り込みとバックアップの最近の実行が `workflow_dispatch` で始まっているかを見る。`schedule`（保険）ばかりなら、Supabase からの起動が止まっている

CodeQL の指摘の確かめです（docs/development.md の「CodeQL」）。

- [ ] Security タブの「Code scanning」に開いた指摘がないかを見る。あれば、直すか、理由を付けて dismiss する

使われていないコードの確かめです。

- [ ] エージェントに、`app/` の使われていない export と関数を探させる。どこから使われるかは、`app/index.html` の script、`app/sw.js` の `FILES`、field-mcp に写す部品（`scripts/sync-mcp-lib.mjs` の `SHARED`）、`tests/`、`scripts/` の 5 か所を見る。field-mcp だけが使う export を、使われていないとしない

- [ ] 記録をコミットし、この Issue を閉じる
