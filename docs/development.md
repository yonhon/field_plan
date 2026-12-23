# 開発の手順

処理を書くとき、直すときは [AGENTS.md](../AGENTS.md)（実装のきまり。英語）を、画面を作るとき、直すときは [design-rules.md](design-rules.md) を守ります。
それぞれのファイルが何をするかは、ファイルの先頭のコメントに書いています（`head -3 app/*.js` で一覧できる）。

## 画面の部分とファイル

ファイルの名前から場所が分かりにくいものです。ここにないものは、画面の名前のファイル（日程なら `schedule-view.js`、計算は `schedule.js`）にあります。
2 列目の `…` は、`app/` のファイル名か、リポジトリの直下からのパスで書きます。「`ファイル` の `名前`」と書いた名前は、そのファイルの中にあることを、`tests/head-comment.test.mjs` が確かめます。

| 画面の部分 | ファイル |
|---|---|
| 圃場図（描く、作図、区画と畝の編集、下絵、図形の保存と送り直し）、タブの切り替えと URL、ログイン | `app.js` |
| 台帳の「工程作業日数」のサブタブ | `schedule-view.js` の `renderTypes`（台帳の枠は `crops-view.js`） |
| 日程の画面の「区画と畝」の図 | `strip-view.js` |
| 「作業を入力する」の窓、最近の実績、管理作業の計画、完了と取りやめ | `log-view.js` |
| 「作業を入力する」の窓の「工程の計画」のタブ | `process-editor.js` |
| 「作業を入力する」の窓の「収量と単価」のタブ | `forecast-editor.js` |
| 作付の詳細と、日程の画面の「区画の作業の計画と実績」 | `planting-view.js` |
| 圃場の設定の窓の「気象」のタブ | `weather-view.js` |
| 「今日」のタブの「ニュース」 | `news-view.js` |
| 計測中の作業の、端末の通知欄 | `timer-notice.js`（帯は `today-view.js`） |
| ヘッダーの左上のロゴとメニュー | `user-menu.js` |
| 「圃場とプラン」の窓 | `field-plans.js` |
| 変更の履歴の画面 | `journal.js`（アプリの更新の一覧は `updates.json`） |
| スマホの元に戻す・やり直すの小さな窓 | `undo-pad.js`（印は `icons.js`、戻す仕組みは `history.js`） |
| ヘッダーの下に出るお知らせ | `toast.js` |
| お知らせの窓（文をコピーできる） | `dialog.js` |
| 日記の「Google フォト」 | `google-photos.js`、`google-photos.html`、`google-photos-callback.js`（中継は `supabase/functions/field-photos/`） |
| 農薬の使用基準と、農薬名の後ろの RAC コードのアイコン | `pesticide.js`、`rac.js`（`config.js` の `famic` で外せる） |
| 2 週間気温予報 | `weather.js`（読むのは `supabase/functions/field-weather/`） |

## テーブル

```
fields（圃場。active_plan_id で実際に使うプランを指す）
├─ backdrops（下絵の位置合わせ）
├─ work_logs（作業の記録。プランではなく圃場に付ける）
│  ├─ work_log_targets（対象の畝・区画と、つながる計画の作業）
│  └─ work_log_inputs（使った資材）
├─ work_sessions（作業時間の計測。始めた時刻と止めた時刻、計画の作業の ID か、つないだ記録）
└─ plans（プラン）
   └─ zones（区域。有効圃場、物置、井戸、通路など）
      └─ blocks（耕起対象区画。始まる日となくなる日を持つ）
         ├─ works（畝立ての前までの作業）
         └─ beds（畝。なくなる日を持つ）
            └─ plantings（作付）
               └─ works（畝立てから後の作業）

work_types（作業の種類と目安の日数。plannable が false の種類は記録だけに使う）、crops（品目の設定値）、fertilizers（肥料）、
dev_notes（開発日誌のメモ）は、すべての圃場で共通

weather_daily（アメダスの観測所ごとの日ごとの気温と降水量）、
famic_imports・famic_products・famic_uses（FAMIC の農薬登録情報。画面からは読むだけ）、
rac_imports・rac_codes（有効成分ごとの RAC コード。画面からは読むだけ）、
app_compat（この DB を使ってよい画面の版。画面からは読むだけ）も共通
```

圃場はいくつも持てます。外形、下絵、プランは圃場ごとです。
図形は、圃場の基準点を原点としたメートル座標の多角形で持ちます。
区画、畝、作付、作業はどれもプランの ID を持ち、プランごとにまとめて読み込みます。

農作業日記のテーブルは、`field` ではなく `diary` スキーマにあります（`sql/diary.sql` の前半。API には出さない）。

```
days（1 日 1 行の Markdown。正本）、day_history（保存する前の版）、sections（見出しごとの節。保存のたびに作り直す）、
photos（写真 1 枚 1 行）、drafts（保存していない書きかけ。端末ごと・日ごとに 1 行）、tag_words（タグの言葉の一覧）、messages（LINE のメッセージ）、access_log（diary-mcp への呼び出し）
```

## アプリの更新の一覧

アプリそのものに加えた変更は、`app/updates.json` に書きます。変更の履歴の画面に、「アプリ」の札と A の付いた番号で出ます（[変更の履歴](manual/history.md)の「アプリの更新」）。

| 項目 | 内容 |
|---|---|
| `no` | 通し番号。足すたびに 1 ずつ増やす |
| `date` | 公開した日 |
| `title` | 何ができるようになったか |
| `body` | 使う人に向けた説明 |
| `reason` | なぜ変えたか。きっかけになった困りごと |

push のたびに、できるようになったことごとに 1 件ずつ足します。
このファイルは公開されるので、圃場の場所、面積、実際の品目や時期は書きません。

## 最初の準備

一度だけ行います。

1. Supabase の SQL Editor で `sql/field.sql` を実行します（実行済み）。
2. Integrations > Data API > Settings（または Project Settings > Data API）の Exposed schemas に `field` を加えます。
3. Authentication > Users でログイン用の利用者を作ります。
4. その利用者の ID を登録します。

   ```sql
   insert into field.owners (user_id) values ('利用者の ID');
   ```

5. 2 週間気温予報の関数を配備します（配備済み）。

   ```
   bun x supabase functions deploy field-weather --remote=byhthaiwbutqstrqbwwc
   bun x supabase functions deploy field-photos --remote=byhthaiwbutqstrqbwwc
   ```

   日記の「Google フォト」は、Google Cloud の OAuth クライアント（Photos Picker API を有効にしたプロジェクト）を使います。クライアント ID は `app/config.js` の `googleClientId` に入れます（秘密の値ではありません）。クライアントの「承認済みの JavaScript 生成元」は `https://yonhon.github.io`、「承認済みのリダイレクト URI」は `https://yonhon.github.io/field_plan/google-photos.html` です。同意画面は「外部」「テスト」のままにし、写真を選ぶ Google アカウントをテストユーザーに入れます。クライアントを作るアカウントと、写真を選ぶアカウントは別でかまいません。

6. GitHub Actions が気象の値（毎日、`weather.yml`）、県のページのニュース（1 日 2 回、`news.yml`）と FAMIC の農薬登録情報（週に 1 回、`famic.yml`）を入れるために、取り込み係の利用者を作ります（作成済み）。Supabase Auth に利用者を作って `field.importers` に登録し、そのメールアドレスとパスワードを、GitHub のリポジトリの Settings > Secrets and variables > Actions に `FIELD_IMPORTER_EMAIL`、`FIELD_IMPORTER_PASSWORD` として置きます。取り込み係にできるのは、気象の値と FAMIC の入れ替え、ニュースを読むことと足すことだけです（確認した印は変えられません）。DB の接続文字列は GitHub に置きません。
7. 6 の取り込みを、Supabase から起動します（次の「取り込みを Supabase から起動する」）。

## 取り込みを Supabase から起動する

GitHub Actions の定時起動（`schedule`）は、数時間遅れたり、起動されなかったりします（2026-11-30 から、ニュースが 1 日 1 回に減りました）。そこで、気象、ニュース、農薬の登録情報の取り込みは、Supabase の `pg_cron` から GitHub の API を呼び、手で動かすのと同じ経路（`workflow_dispatch`）で起動します（`sql/schedule_dispatch.sql`）。時刻は、気象が毎日 3:17、ニュースが 7:07 と 16:07、農薬の登録情報が月曜 5:41 です（日本時間）。

- 各 workflow の定時起動は、30 分後に保険として残します。`pg_cron` からの起動が止まっても、遅れて入ります。
- どれも 2 回動いても害がありません。ニュースは同じ記事を足さず、気象は同じ日の値を書き直し、農薬の登録情報は ZIP が同じなら取り込みません。
- `field.sql` とは分けてあります。`field.sql` は空の DB で最後まで流れるようにしてありますが、これは本番の Vault の token と `pg_net` が要るためです。

初めに一度だけ、次をします。

1. GitHub で Fine-grained token を作ります（Settings → Developer settings → Personal access tokens → Fine-grained tokens）。
   - 名前は `supabase-dispatch-field_plan`、Repository access は `field_plan` だけ、Permissions は Actions: Read and write だけです。
   - 期限を付け、期限の日をパスワード管理アプリに控えます。
2. Supabase の SQL Editor で、token を Vault に入れます。`github_pat_xxx` を作った token に置き換えます。この SQL は保存しません。

   ```sql
   select vault.create_secret('github_pat_xxx', 'github_field_plan_dispatch_token');
   ```

3. SQL Editor で `sql/schedule_dispatch.sql` を流します。

確かめ方:

```sql
select jobname, schedule, active from cron.job where jobname like 'field-%-dispatch';
-- GitHub からの返事（ほかのリポジトリの起動もここに書く。204 なら成功。401 は token の誤りか期限切れ、404 は権限不足）
select status_code, content, error_msg, created from net._http_response order by created desc limit 10;
```

token の期限が切れると、`pg_cron` からの起動は止まり、保険の定時起動だけになります。期限の前に新しい token を作り、Vault の値を入れ替えます（1 月と 7 月の定期の確かめの Issue でも確かめます）。

```sql
select vault.update_secret(
  (select id from vault.secrets where name = 'github_field_plan_dispatch_token'),
  'github_pat_新しいtoken'
);
```

## 手元で動かす

```
python -m http.server 8765 --directory app
```

`http://localhost:8765/` を開きます。`http://localhost:8765/?local=1` にすると、ログインも DB も使わず、そのブラウザーの中だけに保存します。`http://localhost:8765/?local=1&strict=1` にすると、さらに保存を遅らせ、親のない行を DB と同じように断ります。保存の順序の誤りを見つけるのに使います。

## テスト

テストは次のとおりです。

```
node --test "tests/*.test.mjs"
```

このテストは、`main` に push したときにも GitHub の上で動きます（`.github/workflows/deploy_app.yml`）。通らなければ、アプリは公開されません。

日記のタグ付けのスクリプト（`scripts/tags_apply.py`）のテストは Python です。本物の日記も DB も使いません。`scripts/` の Python か `tests/test_*.py` が変わった push のときに、GitHub の上でも動きます（`.github/workflows/test_scripts.yml`）。

```
python -m unittest discover -s tests -p "test_*.py"
```

`tests/head-comment.test.mjs` は、Git にあるコードのファイル（`.js`、`.mjs`、`.ts`、`.py`、`.sql`。`app/vendor/` は除く）が、1 行目に何をするファイルかのコメントを持つことを確かめます。ファイルやフォルダーを足しても、自動で対象に入ります。ファイルごとの役目は、この文書や README に表で書かず、ファイルの先頭に書きます。あわせて、上の「画面の部分とファイル」の表が、あるファイルと名前を指していることも確かめます。

`tests/doc-links.test.mjs` は、文書の参照が、あるファイルと、ある見出しを指していることを確かめます。対象は Git にある文書、コード、設定のファイルで、確かめる形は次の 3 つです。過去の記録（`docs/e2e-runs.md`、`docs/mutation-runs.md`、`docs/perf-runs.md`、`app/updates.json`）は、そのときの名前のまま残すので見ません。

- `[文](file.md)`: リンクの先のファイルがある
- `[文](file.md)の「見出し」`: そのファイルに、その見出しがある
- `docs/x.md の「見出し」`、`` `docs/x.md`, section "見出し" ``: 文やコメントで書いた参照（リポジトリの直下からのパス）

見出しの名前を変えたり、節をほかのファイルへ移したりしたら、このテストで参照の直し漏れを見つけます。

主な操作を Chrome で通して動かすテストは、次のとおりです。`?local=1&strict=1` で動かすので、ログインも DB も使いません。Chrome は、いつもの場所か、環境変数 `CHROME_PATH` の場所から探します。見つからなければ、テストを飛ばします。

```
node --test "tests/e2e/*.test.mjs"
```

## Mutation testing

計算のテストが、計算の誤りに本当に気づくかは、Mutation testing（[mizchi/mutator](https://github.com/mizchi/mutator)）で確かめます。計算のコードを 1 か所ずつ書き換え（`<` を `<=` に、`+` を `-` にする、など）、そのたびに、その所を通るテストだけを Vitest で動かして、テストが失敗するかを見ます。失敗しなかった書き換えは、テストが確かめていない所です。Survived はテストが通るが気づかないもの、NoCoverage はどのテストも通らないものです。

mutator と Vitest は `mutation/` にだけ入れます（リポジトリの直下には package.json と node_modules を置かない）。計算のテストは `tests/test-api.mjs` から `test` を読むので、`node --test` でも Vitest でも動きます。初めに一度、入れます。

```
npm --prefix mutation ci
```

回し方は次のとおりです。対象は `mutation/mutator.config.json` の `include`（計算のテストが行の 9 割以上を通るファイル）です。結果は `mutation/report/index.html` を開いて見ます（Survived は `mutation/report/mutation.json` にもある）。`push` のたびには動かしません。

```
node mutation/run.mjs --since HEAD
node mutation/run.mjs app/geometry.js
node mutation/run.mjs
node mutation/run.mjs accept <key> --reason "理由"
```

- ふだんは `--since HEAD` で、コミットしていない変更の所だけを回します。数秒から数十秒です。計算のファイルを直したら、コミットの前に回します。
- ファイルを指定すれば、そのファイルの全体を回します（geometry.js は 40 秒ほど）。何も指定しなければ全体で、9 分ほどです（2026-12-04）。
- 前回の結果は `.mutator/` に残り、変えていない関数は回し直しません（Git の対象外）。
- どう書き換えても結果が変わらない変異（Kill できないもの）は、`accept` で理由を付けて `mutator.accepted.json`（リポジトリの直下）に記録し、コミットします。次から Survived に出なくなります。記録した変異がなくなった（コードを変えた）ときは、mutator が `stale` として挙げ、「remove from mutator.accepted.json」と出すので、記録から消します。mutator 0.5.1 までは、ファイルを指定して回すと、指定しなかったファイルの記録も誤って `stale` に挙がっていました（mizchi/mutator#48。0.5.2 で直った）。版を 0.5.1 以前に戻したときは、全体か `--since` で回したときに挙がったものだけを消します。
- 農薬の使用回数、使用基準、量、指摘にかかわる関数（`app/logs.js` と `app/pesticide.js`）には、前の行に `// mutator-critical` を付けています。この関数の中に、気づかない変異（Survived、NoCoverage）が 1 つでもあると、`accept` で記録したもの以外は、mutator が終了コード 2 で終わります。テストを足すか、等価なら理由を付けて記録するまで、コミットしません。農薬にかかわる関数を足したら、`// mutator-critical` も付けます。
- 結果は `docs/mutation-runs.md` に残します。`node mutation/summary.mjs` で、ファイルごとの表を出せます。

mutator の版は `mutation/package.json` で決めています。版を上げたら、全体を回し、`docs/mutation-runs.md` の前の記録と比べます。大きく変わったら、StrykerJS でも確かめ、mutator の不具合らしければ版を戻します（package.json と package-lock.json を戻す）。

StrykerJS（`stryker.config.json`、`scripts/mutation.mjs`）は、mutator の結果が正しいかを確かめる検算のために残しています。ふだんは使いません。`npx` で動かすので、入れる必要はありません。

```
node scripts/mutation.mjs app/geometry.js app/logs.js
node mutation/run.mjs app/geometry.js app/logs.js
node mutation/summary.mjs --compare
```

StrykerJS は、書き換え 1 つにつき、そのファイルを直接・間接に読み込むテストファイルを全部動かすので、mutator より 2〜5 倍遅くなります。`lib/ の写しは、app/ の部品と同じ内容` のテストは飛ばします（Stryker は `app/` のファイルそのものを書き換えるため）。比べ方と前回の結果は `docs/mutation-runs.md` にあります。

## jev-lint

コミットの前に、変更が実装のきまり（`AGENTS.md`）に沿っているかを、[jev-lint](https://github.com/mizchi/jev-lint) で確かめます。jev-lint は、差分と `AGENTS.md` を TypeSafe の判定用のモデル（Jev）に送り、きまりを破っていないか、コミットのメッセージが差分と合っているかを判定します。差分で判定できるきまり（「JS の部品を足したら `FILES` と `parts` に足す」「HTML に入れる文字は `escapeHtml` を通す」など）が対象で、「テストを動かす」のような作業の手順は判定しません。`AGENTS.md` を英語で書いているのは、このためです。使う決まりは `.jev-lint.yaml` で選んでいます。

```
git add <変えたファイル>
npx -y jev-lint@0.10.0 commits --staged
```

TypeSafe の API キーを、環境変数 `TYPESAFE_API_KEY` に入れておきます（設定ファイルには書かない）。1 回の判定は数秒、0.001 ドル前後です（2026-11-22）。判定の結果は `.jev-lint/` に残ります（Git の対象外）。指摘が出たら確かめ、当たっていれば直します。外れることもあるので、指摘だけを理由に直さなくてよい。

## 外のライブラリーの版を上げる

supabase-js（DB とログインのライブラリー）は、版を決めたファイルを `app/vendor/` に置いています。版を上げるときは、npm のパッケージ `@supabase/supabase-js` のその版から `dist/umd/supabase.js` を取り、`app/vendor/supabase-js-<版>.js` として置き、古いファイルを消して、`app/index.html` と `app/sw.js` の `FILES` のファイル名を直します。`LICENSE` が変わっていれば、`app/vendor/supabase-js.LICENSE.txt` も置き換えます。そのあと、ログインして、読み込みと保存ができることを確かめます。

## GitHub Actions の版を上げる

workflow で使う Actions（`actions/checkout`、`actions/setup-node` など）の版は、Dependabot が週に 1 回確かめ、古くなっていれば、まとめて上げる PR を 1 つ開きます（`.github/dependabot.yml`）。

- 対象は GitHub Actions だけです。`mutation/` の npm（mutator）は対象にしません。mutator は、上の「Mutation testing」の手順で上げます（上げたら全体を流して `docs/mutation-runs.md` に足す）。
- リポジトリの設定の「Dependabot security updates」は、切ったままにします。入れると、`mutation/` にも PR が来ます。

PR の上では、何も動きません。`deploy_app.yml` と `deploy_mcp.yml` は、自分のファイルが変わった main への push で動き、テストが通らなければ公開しないので、マージしてから確かめます。時刻で動く workflow は push では動かないので、マージのあとに次のことをします。

1. `deploy_app.yml` と `deploy_mcp.yml` が通ったことを、Actions の画面で確かめます。
2. 気象、ニュース、農薬の登録情報の取り込みを、手で 1 回ずつ動かし、通ることを確かめます。

   ```
   gh workflow run weather.yml
   gh workflow run news.yml
   gh workflow run famic.yml
   ```

3. `perf-check.yml` は、手で動かすと Issue を開いてしまうので動かしません。使っているのは `actions/checkout` だけなので、ほかの workflow で checkout が動けば足りるとし、それ以外は次に動く 1 月か 7 月の 1 日に確かめます。

## field.sql を空の DB で確かめる

`sql/field.sql` か `sql/diary.sql` を直したら、手元の空の DB で、最後まで流れることを確かめます。スクリプトは `field.sql` のあとに、同じフォルダーの `diary.sql` も流します。Docker と psycopg が要ります。Supabase が持っているもの（`auth`、`cron`、`storage`、役割）は、スクリプトが代わりを作ります。

```
docker run -d --rm --name fp-empty -e POSTGRES_PASSWORD=local -p 127.0.0.1:55432:5432 postgres:17-alpine
python scripts/check_field_sql.py sql/field.sql --times 2 --whole
docker stop fp-empty
```

文ごとに 2 回流して失敗した文を出し、そのあと、SQL Editor と同じようにファイル全体を 1 回で流します。どれも失敗が 0 なら通っています。`--dump <ファイル>` を付けると、できた定義（列、制約、索引、方針、関数、許可）を書き出すので、直す前と後を比べられます。流したあとに、`app/store.js` の `NOT_NULL`（strict のローカルの保存がまねる not null の列）が DB と同じかを突き合わせます（Node が要ります）。`field.copy_plan()` も試します（中身が ID を除いて元と同じになる、途中で失敗したら何も残らない、他人はコピーできない、など）。続けて、操作を戻す `field.undo_op()` も試します。親子の行の追加と削除、外部キーの連鎖（CASCADE、SET NULL）、同じ行の複数回の変更、戻す・やり直すの繰り返し、あとで変わった行や操作に入っていない行まで変わるときに戻さないこと、操作のあとに表の列が変わったら戻さないこと、途中で失敗したら何も変わらないこと、などです。最後に、日記の関数を試します。本人のほかは読み書きできないこと、ほかの画面が先に保存していたら止まること、手で直したタグと Claude のタグの合わせ方、見出しの名前を変えたときのタグの引き継ぎ（`app/diary.js` の `renamedHeadings` と `pickLabels` と同じ決まり）、使われなくなった写真の片付け、区画で絞ったときに中の作付の節も出ること、などです。

`sql/` か道具が変わった push のときは、GitHub Actions（`.github/workflows/check_sql.yml`）も、同じ引数で空の Postgres に流します。どこかで失敗すると、道具は失敗で終わり、ワークフローが落ちます。本番の DB には SQL Editor で手で流すので、CI が気づくのは push のあとです。本番に流す前は、手元で確かめます。

本番に流したら、下の「Supabase の Advisors」も動かします。

## 本物の DB で通しテストを流す

ふだんの通しテストは、ブラウザーの中のローカルの保存（`?local=1&strict=1`）で動きます。ローカルの保存（strict）は、外部キー、保存の順番、not null（`app/store.js` の `NOT_NULL`。画面が直接書く表）はまねていますが、check などのほかの制約、RLS、トリガー、DB の関数、PostgREST と supabase-js の振る舞いはまねていません。2026-12-09 に、作付に作業を足して保存すると `cancel_note` の not null で断られる不具合が、実際に使っていて見つかりました（ローカルの保存では通っていた）。これらを使う前に見つけるため、手元の Supabase（本物の DB）でも通しテストを流せるようにしています。本番の DB にはつなぎません。

Docker と bun が要ります。Docker のデータは D ドライブ（Docker Desktop の設定）にあります。

```
bun x supabase start
FIELD_PLAN_E2E_DB=local-supabase node --test --test-concurrency=1 tests/e2e/process-editor.test.mjs tests/e2e/schedule-save.test.mjs tests/e2e/strip.test.mjs tests/e2e/log-dialog.test.mjs tests/e2e/planting-detail.test.mjs tests/e2e/edit-undo.test.mjs tests/e2e/undo-pad.test.mjs tests/e2e/field-plans.test.mjs tests/e2e/reload.test.mjs tests/e2e/crops.test.mjs
bun x supabase stop
```

- **1 ファイルずつ流します**（`--test-concurrency=1`）。どのファイルも同じ DB を空にしてテストのデータを入れるので、並べて流すと互いの中身を消します。10 ファイルで 110 秒ほどかかります（2026-12-09）。
- **手元の Supabase**: 設定は `supabase/config.toml` です。ほかのプロジェクトの手元の Supabase と同時に動かせるよう、ポートを 553xx にし（API 55321、DB 55322）、テストに要らない部品（studio、realtime、メール、Edge Functions、ログ、pooler）は動かしません。初めての `start` で、`supabase/local/extensions.sql`（本番でダッシュボードから入れている拡張）、`sql/field.sql`、`sql/diary.sql` の順に流します。
- **SQL を直したら**、`bun x supabase db reset` で作り直します（DB の中身はすべて消えます）。`stop` と `start` では作り直しません。
- **テストの土台**（`tests/e2e/browser.mjs`、`tests/e2e/db.mjs`）: 環境変数 `FIELD_PLAN_E2E_DB=local-supabase` のときだけ、`loadApp` が DB の field と diary の表を空にしてテストのデータを入れ、試しのユーザー（`e2e@example.test`。初めに作り、`field.owners` に入れる）でログインして開きます。表の出し入れは DB のコンテナの psql で行います（本番と同じく、service_role は field の表を使えません）。画面に配る `config.js` は手元の Supabase を指すものに差し替え、`app/config.js` は変えません。
- **テストの書き方**: 両方の保存先で動くテストは、次のように書きます。
  - 保存された中身は `page.saved()` で読み、保存を待つときは `page.waitSaved((data) => …)` を使います。ブラウザーの保存（`localStorage` の `field_plan_local`）を直接読まないでください。
  - テストのデータの ID は、`ID.w2` のように、名前から決まる uuid にします（本物の DB の ID の列は uuid）。画面に出た ID を名前に戻すときは `idName` を使います。
  - `openBrowser({ uuidIds: true })` で開くと、`loadApp` に渡したデータの `id` と `…_id` の値のうち、uuid でないものを `ID` の uuid に替えます。名前から ID を組み立てる種（`` `bed${seq}` ``）は、そのまま書けます。
  - ほかの端末の変更を試すときは、本物の DB では `changeInDb(sql)` か `insertInDb(table, rows)`（`tests/e2e/db.mjs`）で DB を直接変え、ローカルの保存ではこれまでどおり `localStorage` を書き換えます（`DB_MODE` で分けます）。
  - 本物の DB の通しテストでも、`app/clock.js` の時計はテストの時計に替わるので、`page.advance(ms)` が使えます。
  - ローカルの保存の試験の設定（`field_plan_local_test`）で保存を遅らせたり失敗させたりするテストや、ローカルの保存が数える読んだ回数を見るテストは、本物の DB では流せないので `{ skip: LOCAL_ONLY }` を付けます。
  - 本物の DB に入れられないテストのデータ（日記、市況、ニュース、気象など）を渡すと、`loadApp` が止まります（`tests/e2e/db.mjs` の `TABLES`）。農薬の使用基準（`famic`）は入れられます。
- **流せるファイル**: 上のコマンドの 10 ファイルです（保存の流れを通すもの）。ほかのファイルは、まだローカルの保存でだけ流します。
- **いつ流すか**: `AGENTS.md` の「Checks」に書いてあります（SQL、`load_field`、保存の流れを直したときと、1 月と 7 月の確かめ）。

## detour-test で流す

`tests/detour/` は、UI の試しの道具 [detour-test](https://github.com/yonhon/detour-test) に渡す、field_plan の部品です（2026-12-16 から）。目的の文を TypeSafe の判定用のモデル（Jev）に渡して画面を操作させ、迷い方を数える（分かりにくさを見る）ことと、操作の途中に寄り道を混ぜたり、でたらめに押し続けたりして、壊れないかを見ることができます。道具の使い方の全体は detour-test の README にあります。

- **部品**: `app.mjs`（アプリの開き方。`app/` を小さなサーバーで配り、ローカルの保存 `?local=1&strict=1` で開く）、`goals.mjs`（目的と、届いたかの判定）、`seed.mjs`（始めのデータ）、`faults.mjs`（わざと入れる壊れ）、`store.mjs`（データの読み書き）。
- **データ**: 始めのデータは作り物です（圃場 1、畝 2 本、作付 2、品目 2、農薬 1 剤）。本物の DB にはつなぎません。環境変数 `DETOUR_FIELD_PLAN_DB=local-supabase` のときだけ、手元の Supabase（`bun x supabase start`）につなぎます。
- **入れ方**: リポジトリの一番上には `package.json` を置かないので、`mutation/` と同じく、`tests/detour/` で入れます（`npm install --prefix tests/detour`）。道具と、記録・スクリーンショット（`tests/detour/runs/`）はコミットしません。

コマンドは、リポジトリの一番上で打ちます。

```sh
npx --prefix tests/detour detour verify goals  --app tests/detour/app.mjs --jobs 4 [--goals g5,g6]
npx --prefix tests/detour detour verify faults --app tests/detour/app.mjs
TYPESAFE_API_KEY="$(cat ~/.config/typesafe/api-key)" npx --prefix tests/detour detour scenario --app tests/detour/app.mjs --runs 3 --jobs 4 [--no-look-around]
TYPESAFE_API_KEY="$(cat ~/.config/typesafe/api-key)" npx --prefix tests/detour detour chaos --app tests/detour/app.mjs --runs 3 --jobs 4
npx --prefix tests/detour detour fuzz --app tests/detour/app.mjs --minutes 10 [--seed 1]
```

- `verify goals`: 目的ごとに、最初の画面と、惜しい手順（日が違う、保存しないなど）で判定が false、届く手順で true になるかを確かめます。Jev は呼びません。目的か判定を直したら流します。
- `verify faults`: `faults.mjs` の壊れ（例外、読み直すとデータが違う、元に戻すが違う、キャンセルでデータが変わる、保存の失敗の知らせ）を 1 つずつ入れ、道具の確かめが見つけるかを見ます。
- `scenario`・`chaos`: Jev を呼ぶので、キーが要ります。キーは jev-lint と同じものを、そのときだけ環境変数で渡します（`docs/decisions.md` の「テスト」）。送るのは、作り物のデータの画面のアクセシビリティツリーと文字だけです。結果は [Jev の比べの記録](jev-runs.md)に足します。
- `--jobs 4`: 4 回ずつ同時に流します（0.4.0 から）。手元の Supabase につなぐとき（`DETOUR_FIELD_PLAN_DB=local-supabase`）は、回どうしが DB を書き換え合うので付けません。
- `fuzz`: Jev は呼びません。目的を持たずに、でたらめに押し続けて壊れを探します。

目的は 14 個です。g1〜g3 は作業の記録（除草、防除、収穫の終わり）、g4 は畝を足す、g5〜g8 は工程の計画（作付を足す、消す、並べ直す、品目を選び直して作業を作り直す）、g9〜g10 は工程の計画と記録をまたぐもの（記録のある作付を消す、作付を足してその作付に記録を入れる）です。g1s〜g4s は g1〜g4 と同じ目的を、目的の操作がある画面から始める版です（場所を探す迷いと、窓の中の迷いを分けて読む）。2026-12 までの、操作を乱数で選ぶテスト（`tests/random/`。2026-12-16 に detour-test に置き換えて消した）の場面を写しました。

### 通しテストの fuzz

ふだんの通しテスト（`node --test "tests/e2e/*.test.mjs"`）では、`tests/e2e/fuzz.test.mjs` が fuzz を 20 秒ほど流します（画面が落ち着くのを待たない区切りを 6 秒、待つ区切りを 12 秒）。Jev は呼びません。`npm install --prefix tests/detour` をしていなければ、流さずに飛ばします。

- **種は流すたびに選びます。** 決まった種で流すと、毎回同じ並びしか通らず、少し前の直しで入った不具合に当たりません。種と、同じ種で流し直すコマンドを出します。
- **落ちたら、出力のコマンドで同じ種を流し直します。** また落ちれば不具合です。Issue を探し、開いている Issue と同じ形なら、その番号を `docs/e2e-runs.md` に書きます。なければ `--shrink 20` を付けて縮め、Issue にします。同じ種で落ちなければ、時期の揺れとして `docs/e2e-runs.md` に書きます。そのあと、通しテストを通るまで流し直します。
- **2026-12-16 には、既知の不具合で 4 回に 1 回ほど落ちていました**（#15・#17 の開始日か終了日の片方だけの作業、#16・#19 の入力の窓の確かめが重なって戻る、#20 の速く押すと元に戻すが断る）。2026-12-17 に直しました。いま落ちたら、上の手順で新しい不具合か時期の揺れかを確かめます。

### 変更に合わせて流すもの

変更ごとには Jev（`scenario`・`chaos`）を流しません（2026-12-20 から。`docs/decisions.md` の「テスト」）。Jev は、月に 1 度の確かめでまとめて流します（下の「月に 1 度の Jev の確かめ」）。変更ごとに流すのは、Jev を呼ばない次のものです。目的の欄は、その画面を通る目的で、基準の記録の `replay` を `--goals` で絞るときに使います。

| 変えたもの | 流すもの | 通る目的 |
|---|---|---|
| 元に戻す、日程の畝の図の編集と保存 | `fuzz --minutes 10`（種を 2〜3 本） | g4, g4s |
| 入力の窓の工程の計画（作付を足す・消す・並べ直す・品目を選ぶ） | `fuzz --minutes 10` | g5, g6, g7, g8 |
| 作業の記録の入力・直し・削除、農薬の使用回数 | `fuzz --minutes 10` | g1, g2, g3 |
| 工程の計画と記録の両方に関わる所（記録のある作付を消す・並べ直す、記録がどの作付のものか） | `fuzz --minutes 10` | g9, g10 |
| 目的の通る画面の、選び方や知らせ方（書き添え、確かめの窓、ボタン、一覧の名前） | 基準の記録の `replay`（Jev を呼ばない。記録の手がどこから合わなくなるかを見る） | その画面を通る目的 |
| 1 月と 7 月の定期の確かめ | `fuzz --minutes 10` を種 3 本 | |

例外は、`docs/ui-brushup.md` の手順で、目的に届くように画面を直すときです。直す目的だけを `scenario --runs 3` で流し、[Jev の比べの記録](jev-runs.md)の基準と比べます。

fuzz と chaos の壊れの指摘は、アプリの不具合か道具の誤りかを確かめます。道具の誤り（アダプターの判定、`failureText` の拾いすぎなど）なら `tests/detour/` を直し、`verify goals` と `verify faults` を流します（2026-12-16 に、「変更の履歴」の文に引かれた「保存に失敗しました」を拾っていたので、知らせの文頭だけに合わせた）。chaos は Jev を呼ぶので、キーを渡して流します。

### 月に 1 度の Jev の確かめ

毎月 1 日に、Actions が Issue を開きます（`.github/workflows/jev-check.yml`、本文は `.github/jev-check.md`）。変更ごとには流さない Jev を、ここで腰を据えて流します。

1. 前の回からの `app/updates.json` を見て、新しい機能や直した画面を通る目的を 1〜3 個、`tests/detour/goals.mjs` に足し、`verify goals` で確かめます。目的の文は、利用者が頼む言い方で書きます（`docs/ui-brushup.md` の「0. 前提をそろえる」）。
2. 全目的を、`scenario`（見回しあり・なし）と `chaos` で 3 回ずつ流します。`--jobs 4` で合わせて 10 分前後、0.4 ドル前後です（通常の値段）。
3. 届かなかった回を 1 つずつ、道具の誤り、アプリの決まりどおり、Jev の読み取りの限り、画面の作りの問題、アプリのバグに分けます（`docs/ui-brushup.md` の「3. 原因を切り分ける」）。バグなら Issue を探すか、作ります。
4. 結果を [Jev の比べの記録](jev-runs.md)に足し、前の基準と比べます。目的を足したので、この回の 3 つを新しい基準にします。

## Supabase の Advisors

Supabase の Advisors（splinter）で、DB の安全と速さの指摘を見ます。`sql/field.sql` か `sql/diary.sql` を本番に流したあとと、半年に 1 度の確かめ（`.github/perf-check.md`）のときに動かします。DB は読むだけです。

```
bun x supabase db advisors --remote=byhthaiwbutqstrqbwwc --level info --output-format json | node scripts/advisors.mjs
```

DB はほかのプロジェクトと共有しているので、ほかのスキーマへの指摘も混ざります。`scripts/advisors.mjs` は、`field` の分と、Auth などプロジェクト全体の指摘だけを出し、ほかのスキーマの分は数だけを出します。今あってよい指摘（方針を置かない表、中で持ち主・取り込み係かを確かめる security definer の関数、持ち主と取り込み係の方針が重なる表）も、数だけを出します。「読む指摘」に出たものを読みます。

- **`field.sql` の最後の確かめは、Advisors の代わりにしません。** あちらは流すたびに必ず止まり、Advisors は時々動かすだけです。RLS のない表、`(select …)` で包んでいない `is_owner()`、`search_path` を決めていない関数は、あちらが止めます。
- **security definer の関数を足したら**、最初に `field.is_owner()` か `field.is_importer()` を確かめていることを見てから、`scripts/advisors.mjs` の `GUARDED_FUNCTIONS` に足します。足すまでは「読む指摘」に出ます。
- **使われていない索引（`unused_index`）は読みません。** 行が少ないうちは、ほとんど意味がありません。

## 使われていない写真を探す

日記の写真のうち、どの日の本文にも、どの端末の書きかけにも出てこない写真を一覧にします。読むだけで、何も消しません。半年に 1 度の確かめ（`.github/perf-check.md`）のときと、写真がたまっていないか気になったときに動かします。

```
python scripts/diary_unused_photos.py
```

環境変数 `SUPABASE_DB_URL` が要ります。置き場（`diary-photos`）にあって一覧（`diary.photos`）にないファイルと、一覧にあって置き場にないファイルも出します。前の版にだけ出てくる写真には、そう添えます。

- **消すのは、一覧を見て確かめてから、手で行います。** 一覧の行を消してから、置き場のファイルを消します（2026-12-05 に 5 枚消したときの手順。消す前に、写真を隔離の外の、エクスプローラーから見える場所に控えます）。
- 開いていない日まで自動で片付ける処理は作りません。条件にバグがあって必要な写真を消しても、気づけないためです（`docs/decisions.md` の「農作業日記と写真」）。

## CodeQL

GitHub の CodeQL（code scanning の default setup）が、push のたびと週に 1 回、JS／TS（`app/`、`scripts/`、`supabase/functions/`）、Python（`scripts/`）、workflow を調べます。設定はリポジトリの Settings の「Code security」にあり、ファイルはありません。指摘は Security タブの「Code scanning」に出ます。

- **指摘は読んで、直すか、理由を付けて dismiss します。** 当たらないものは「False positive」、`tests/` の中のものは「Used in tests」、当たるが直さないものは「Won't fix」にし、理由を英語で 1 行書きます。dismiss したものは、同じ所にまた出ても開きません。
- **`tests/` を外す設定はしません。** 外すには default setup をやめて、workflow のファイルを置くことになります。テストの指摘は「Used in tests」で dismiss します。
- 2026-12-01 に有効にしました。最初の 19 件（`app/draw.js` の XSS、タグを外す正規表現、Edge Function のエラー文、`tests/` の中）は、どれも当たらないか直さないもので、dismiss しました。
