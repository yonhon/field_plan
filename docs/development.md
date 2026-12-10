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

## 操作を乱数で選んで流す

通しテストは、人が決めた手順を流します。`tests/random/` には、次の操作を乱数で選んで続けるテストがあります（2026-12-09 に試しで作った）。日程の画面の畝の図で 2 つ、入力の窓の工程の計画で 1 つ、作業の実績で 1 つ、工程の計画と実績を混ぜたものが 1 つです。人が思いつかない順番で起きる不具合を探すためのものです。共通の部品は `tests/random/tools.mjs` です。

- **`strip.mjs`（でたらめに続ける）**: 今の画面でできる操作から選びます。畝を足す（品目あり・なし、1〜2 本）、畝を消す、畝幅を変える、元に戻す、やり直す、読み直す、です。
- **`strip-goal.mjs`（目的に向かう）**: 種から目的の配置（畝 3〜5 本。左から順の幅と、作付のあり・なし）を決め、7 割は目的へ近づく操作、3 割は寄り道（違う幅の畝を足す、消す、違う幅にする、元に戻す、やり直す、読み直す）を選びます。近づく操作には、畝に作付を足す（工程の計画の窓）も入ります。目的に届いたら、読み直しても同じかを見て、次の目的に替えて続けます（既定は 5 つ）。
- **`planting-goal.mjs`（作付の中身の目的に向かう）**: 入力の窓の工程の計画で、種から目的の作付（畝 2 本のそれぞれに作付 0〜2 つ。時期の順に、品目と定植日。作業はその品目のひな形どおり）を決めて向かいます。近づく操作は、作付を足す（品目、定植・播種を基準にした日）、作付を削除する、定植日で並べ直す、で、1 手は窓を開いて 1 つ直して保存します。寄り道は、違う品目に選び直して保存する、選び直してからキャンセルする、違う日に並べ直す、元に戻す、やり直す、読み直す、です。品目が違う作付は、品目を選び直して書き添えの「作業を作り直す」を押します（2026-12-10 から。`docs/decisions.md` の「作付」）。品目だけ選び直して保存した作付（寄り道で起きる）は、作り直すボタンが出ないので、削除して足し直します。見本は `planting-model.mjs` で、作付ごとの品目、定植日、作業の種類の並び、定植日から数えた各作業の日を見ます。作業の種類の並び（マルチの有無）はアプリのひな形を読み込まずに書いてあります。品目を選び直したときは、「作業は前の品目のまま」の書き添えが出ることも確かめます。既定は目的 4 つです。
- **`record-goal.mjs`（作業の実績の目的に向かう。2026-12-10）**: 今日のタブの「最近の実績」と入力の窓で、種から目的の実績の組（除草・防除・収穫の記録 0〜4 件。日と、対象の作付か区画。同じ日の同じ作業は 1 件）を決めて向かいます。防除は、試しの農薬 1 剤を使います。収穫は畝で選び、6 割は収穫の計画の実績にし、そのうち半分は「この日で終わり」にします（同じ畝の計画を終わらせる記録は 1 件まで）。近づく操作は、実績を入れる、日や対象を直す、消す、です。寄り道は、目的にない実績を入れる、違う日や対象に直す、消す、元に戻す、やり直す、読み直す、です。見本は `record-model.mjs` で、記録ごとの種類、日、対象（作付か区画）、計画につないだ作付と「この日で終わり」、農薬を使っているかを見ます。使用回数は、アプリの計算を写さず、「その作付か区画を対象にした防除の記録の件数」として数えます（区画の記録は、その日に区画にある畝の作付の記録。試しでは、11 月はどちらの畝にも作付がある）。計画につなげるのは、まだ終わっていない計画だけです（アプリの決まり。`log-view.js` の `candidateWorks`）。そのため、計画を終わらせる記録は最後に入れ、終わった計画につなぎたい記録があれば、終わらせた記録を先に消して入れ直します。対象を畝と区画のあいだで替えるときと、計画とのつながりを替えるときも、消して入れ直します。確かめは 4 つです。DB の記録が見本どおりか。防除を保存する前に窓に出る「本剤 n 回目」が、対象の作付の（直している記録を除いた）回数のうち多いほうに 1 を足した数か（区画で選んだときは両方の作付）。保存したあと、作付の詳細の「農薬の使用回数」の表の回数が、DB の防除の記録の件数と合うか。同じ画面を「計画と実績」の表示にして、収穫の計画の行に出る実績の件数と「作業中」の印が、DB の計画につながった収穫の記録と合うか。既定は目的 6 つです。
  - 試し: 使用回数を数えるときに作付を見分けない不具合（別の畝の防除まで数える）は、目的 4 つでは種 10 本中 5 本、6 つでは 9 本で見つかりました（片方の畝だけの防除と、もう片方を含む防除がそろったときに出るため）。窓の「何回目か」を、畝を 2 本選んだときだけ 1 少なく出す不具合は、目的 4 つで 8 本で見つかりました。どちらも縮めると 1〜2 手でした。区画と計画のつながりを足したあと（目的 6 つ、種 10 本）は、作付の詳細の使用回数で区画の防除を作付に分けない不具合が 6 本、計画につなぐとき 1 本目の畝しかつながない不具合が 6 本、「作業中」の印を完了と取り違える不具合が 10 本で見つかり、どれも縮めると 1 手でした。

どれも、操作のたびに次を確かめます。

- 画面に出ている畝と、DB の畝が同じ
- 元に戻すと、DB の畝・作付・作業の行が操作の前とまったく同じに戻り、やり直すと操作の後に戻る
- 失敗の知らせ、思わない窓、例外が出ない

`strip-goal.mjs` は、さらに操作ごとに結果を見込み、DB と比べます。見込みは粗い見本（畝ごとの左端と幅の cm、作付のあり・なし）で立てます。畝を足すと右端の畝の右に隙間をあけて並ぶ、幅を変えるとその畝の幅が変わり右の畝は同じだけずれる、消すとその畝だけがなくなる、などです。上の 3 つは、操作が誤った結果を出しても、画面と DB が同じ誤りでそろい、元に戻すで正しく戻れば通ってしまいます。見込みと目的は、その誤りを見つけます。2026-12-09 に、幅を変えても右の畝をずらさない、足す畝の隙間が 10 cm 狭い、という不具合をわざと入れて確かめたところ、`strip.mjs` は種 3 本とも通り、`strip-goal.mjs` は種 3 本とも最初に当たった操作で見つけました。見本にアプリの計算（区画に入るか、位置の求め方）を写すと同じ誤りを二重に持つだけなので、見本は cm の数と並びに留めます。`planting-goal.mjs` も同じく、「定植・播種を基準に並べ直しても、最初の作業をその日に始めてしまう」「作付を足すと、マルチの有無が逆のひな形を使う」という不具合をわざと入れると、種 3 本とも最初に当たった操作で見つけました。作業の日の細かい並び（ひな形の日数）は写さず、定植日と、定植日から数えた日が並べ直しで変わらないことだけを見ます。

```
node tests/random/strip.mjs --seed 1 --steps 40
node tests/random/strip-goal.mjs --seed 1
FIELD_PLAN_E2E_DB=local-supabase node tests/random/strip-goal.mjs --seed 1
node tests/random/planting-goal.mjs --seed 1
node tests/random/record-goal.mjs --seed 1
node tests/random/mixed-goal.mjs --seed 1
```

- **種**（`--seed`）が同じなら、同じ操作を同じ順に選びます。省くと、時刻から決めて最初に出します。落ちたら、操作の並びと、同じ並びで流し直すコマンドを出します。`--verbose` を付けると、操作ごとの畝と、保存の状態の文字を出します。`strip-goal.mjs` と `planting-goal.mjs` は、`--goals`（目的の数）と `--steps`（1 つの目的に届くまでの上限）も渡せます。
- **`mixed-goal.mjs`（工程の計画と実績を混ぜる。2026-12-10）**: 目的は、畝ごとの作付（`planting-goal.mjs` と同じ）と、作付ごとの記録 0〜2 件（除草・防除・収穫。日は定植日から数えた日。収穫は計画につなぐか）です。作付の操作（入力の窓の工程の計画）と記録の操作（今日のタブの実績と入力の窓）を混ぜ、毎回、作付の詳細も開くので、日程・今日・作付の詳細の画面をまたいで動きます。近づく手は、先に作付、あとで記録をそろえます。並べ直すと記録の日はそのままなので、記録も直すことになります。見本は `mixed-model.mjs` で、作付は `planting-model.mjs` の見本をそのまま使い、記録は対象の作付の ID で持ちます。画面をまたぐ決まりも入れてあります。
  - 作付を消すと、その作付だけを対象にした記録は消える（確かめの窓が件数を出す）。並べ直しても、品目を選び直しても、記録は変わらない。計画につないだ記録のある作付は作り直せない。
  - 作付が切り替わる日は、記録があれば最初の記録の日（`docs/decisions.md` の「作付」）。そのため、記録は人と同じく日の順に入れる。切り替わりより前の日の記録は、管理作業なら「畝にいない作付」から選び、収穫などでは選べないので、後の記録を先に消す。
  - 確かめは、これまでの版のものを合わせたもの（DB の作付と記録、品目を選び直したときの書き添え、防除の「本剤 n 回目」、作付の詳細の使用回数と収穫の計画の行、元に戻す、画面と DB の畝、例外）に、記録のある作付を消すときの確かめの窓の件数を足したものです。既定は目的 4 つです。
  - 作る途中で、記録のある作付を工程の計画で消すと、何も知らせずに記録が作付から外れていたこと（2026-12-10 に直した。同じ畝に入れ直すと、農薬の使用回数が 0 から数え直しになっていた）が見つかりました。試しに元の動きに戻すと、種 10 本中 8 本で見つかり、縮めると 3 手（作付を足す、実績を入れる、作付を消す）でした。確かめの窓を出さない不具合も、8 本で見つかり 3 手に縮みました。
  - 道具の誤りも先に見つかりました。元に戻すは、操作をした画面が今の画面と違うと、先にその画面へ移り、その前に「保存しました」を出します。道具はそれを戻した結果と取り違えていたので、結果の文（「元に戻しました」など）を待つようにしました。防除の記録の日を直して、対象の作付が「いまの作付」と「畝にいない作付」のあいだで移ると、農薬の作物名の当てはめが外れ、選び直すまで保存できません（データは損なわない）。道具は、作物名の選びが出ていれば選びます。
- **縮める**（`--shrink`、2026-12-10）: 3 つの版とも、落ちたら、流した操作の並びの一部を外して最初から流し直し、同じ種類の失敗（見込みと違う、元に戻すが前の写しと違う、例外、など。そのときの操作の種類も見る）が出れば外したままにします。外せなくなったら、操作を単純な形（1 本目の畝、1 作目、1 本だけ足す、品目なし）にも替えてみます。後ろにある同じ指し方の操作も一緒に替えます。縮めた並びは、操作の名前と、流し直せるファイル（一時フォルダーの `field-plan-<版>-<種>.json`）で出し、`--replay <ファイル>` で流せます。本物の DB でだけ出る失敗は、ローカルの保存で縮めたあと、その並びを `FIELD_PLAN_E2E_DB=local-supabase` で流し直して確かめます。目的に届かない失敗は縮めません。
  - 記録では、画面が作った行（足した畝や作付）を、ID ではなく位置（左から何本目、何作目）で指します。途中を外すと ID が替わるためです。流し直したときに今はできない操作（消えた畝、戻すもののない元に戻す、後に始まる作付より前に足す）は飛ばします。
  - 試し: 直した不具合をわざと戻すと、同じ畝幅を入れ直す件は 28 手と 13 手の並びが、どちらも手で書いたテストと同じ 3 手（同じ幅を 2 回入れて、元に戻す）まで縮みました（流し直し 28〜64 回、30 秒〜2 分あまり）。見本と比べる版は、たいてい最初に当たった操作で見つけるので、1〜2 手になりました（右の畝をずらさない、隙間が狭い、マルチの有無が逆は 1 手。並べ直しの基準は、作付を足して並べ直す 2 手。流し直し 1〜15 回、2〜13 秒）。
- **かかる時間**（2026-12-09）: `strip.mjs` は 40 回で、ローカルの保存（strict）は 8 秒ほど、本物の DB は 17 秒ほど。`strip-goal.mjs` は目的 5 つ（30〜50 回）で、ローカルの保存は 7〜14 秒、本物の DB は 17〜30 秒です。`planting-goal.mjs` は目的 4 つ（4〜62 回）で、ローカルの保存は 2〜11 秒、本物の DB は 14〜36 秒です。`record-goal.mjs` は目的 6 つ（25〜57 回）で、ローカルの保存は 8〜19 秒、本物の DB は 18〜35 秒です。`mixed-goal.mjs` は目的 4 つ（16〜71 回）で、ローカルの保存は 4〜24 秒、本物の DB は 22〜51 秒です。ふだんの通しテスト（`node --test "tests/e2e/*.test.mjs"`）には、`tests/e2e/random.test.mjs` が `mixed-goal.mjs` の種 10（作付の削除・作り直し・並べ直し、防除、計画につなぐ収穫、元に戻すを通る。11 秒ほど）と `strip-goal.mjs` の種 1（7 秒ほど）を流します（2026-12-10。入れたあとの通しテスト全体は 50 秒ほど）。ほかの版と、種を替えて流すのは手で行います。本物の DB で流す通しテストの一覧には入れていません（本物の DB では、乱数の版を手で流します）。
- **見本の決まり**: 試しの区画（`tests/e2e/strip-tools.mjs` の `seed`）は畝が南北に長いので、左右は x で測ります。最後の 1 本は消しません（畝がなくなると、次の畝の向きが区画の長い辺に沿う向きに変わり、見本が変わる）。作付を外す操作は図にないので、作付が要らない畝は畝ごと消します。`planting-goal.mjs` は、1 作目の定植日を 3 月、2 作目を 8 月の窓から選びます（前の作付が続いているうちに次を足すと、取りやめを確かめる窓が出る）。後に始まる作付があると、それより前には足せないので、違う作付を見つけたら、後ろの作付から削除します。
- **落ちたら**: まず、テストの道具の誤りでないかを確かめます。試しでは、保存が始まる前に次の操作へ進む、端の畝が隠れて押せない、といった道具の誤りが先に見つかりました。道具は人と同じ操作をします（たとえば、選ばれている値をもう一度選ばない。選ぶと窓を描き直す）。アプリの不具合なら、`--shrink` を付けて同じ種で流し直し、縮めた並びを見て、短い手順の通しテストを `tests/e2e/` に足してから直します（2026-12-09 の、同じ畝幅を入れ直すと元に戻すが空振りする件は `edit-undo.test.mjs`）。
- **操作や性質を足すとき**: 操作は `tools.mjs` の `perform` に足します。確かめの窓や知らせが新しく出る操作は、`settle` で扱いを決めます（思わない窓は失敗にします）。設計どおりの振る舞いを不具合と見ないよう、性質は画面の作りに合わせます（重なった畝は同じ列にまとめて並べるので、`strip.mjs` では畝の並びを比べない、など）。

### Jev に次の手を選ばせて比べる

`tests/random/strip-compare.mjs` は、同じ目的の配置を 3 つの選び方で解かせて比べる試しです（2026-12-09）。決まりの手（`bed-model.mjs` の `toward`）、Jev（候補ごとの確率を尋ね、いちばん高い手を選ぶ）、でたらめ（候補から等しく選ぶ）です。候補は、今の画面でできる操作を、利用者に見える言葉で並べます。寄り道はしません。操作のたびの確かめは `strip-goal.mjs` と同じです。

```
TYPESAFE_API_KEY="$(cat ~/.config/typesafe/api-key)" node tests/random/strip-compare.mjs --seed 1 --seeds 10 --record "$TMP/jev-answers.json"
node tests/random/strip-compare.mjs --seed 1 --seeds 10 --replay "$TMP/jev-answers.json"
```

- **外のサービスを呼びます**（`docs/decisions.md` の「テスト」）。キーは jev-lint と同じものを、そのときだけ環境変数で渡し、出力や記録に書きません。送るのは試しのデータの画面の要約だけです。Jev を呼ぶ部品は `tests/random/jev.mjs` です（npm の部品は使わない）。
- **流し直し**: Jev の答えは種で決まらないので、`--record` で答えを残し、`--replay` で同じ答えのまま流し直します（Jev は呼ばない）。候補が記録と違えば止まります。記録はリポジトリの外に置きます。
- **出るもの**: 種ごとの手数（決まり、Jev、でたらめ）、Jev が目的に近づく手（見込みで、目的との違いが減る手）を選んだ割合、決まりの手と同じ手を選んだ割合、近づく手に付けた確率の合計。Jev が近づかない手を選んだ所と、どの手の確率も 0.4 未満だった所は「見直し候補」として出します。画面の作りのせいか、Jev の読み違いかは、人が見て判断します。
- **2026-12-09 の結果**（種 1〜11、ローカルの保存）: 決まりの手は 2〜7 手、Jev は 2〜9 手で、すべて届きました。でたらめは 25 手でどれも届きませんでした。Jev は 58 手のうち 54 手で近づく手を選び、決まりの手と同じ手は 40 手でした（近づく別の手を選ぶことが多い）。近づかない手は 4 回で、どれも同じ形でした。残りが右端に 1 本足すだけのときに、合っている右端の畝の幅を、目的の最後の畝の幅に変えます（今の並びと目的を右端でそろえて読んだ）。画面の作りの問題ではなく、Jev の読み違いです。費用は 58 回で入力 11 万トークン、0.005 ドルほど、Jev の待ちは 1 回 0.3〜0.4 秒でした。

`tests/random/planting-compare.mjs` は、その工程の計画の版です（2026-12-10）。流し方と出るものは同じです（`--seed --seeds --steps --record --replay`）。

- **最初の作付と目的**: どちらも種から決めます（`planting-model.mjs` の `newTarget`）。最初の作付は、比べる前に決まりの手で作っておき、読み直して元に戻すの履歴を消します。
- **候補**: 畝ごとに、作付を足す（品目 2 つ × 目的にある日と、時期ごとに目的にない日 1 つ）、削除する、並べ直す（同じ日の候補）、品目を選び直して保存する、と、元に戻す・やり直す・読み直す、です。アプリが断る操作（後に始まる作付より前に足すなど）は入れません。品目を選び直す手は、名前だけ替わり作業は前の品目のままなので、目的には近づきません。選んだときは、保存の前に窓に出た書き添えを、次の 1 手を尋ねるときだけ Jev にも見せます。
- **近づく手**: 決まりの手で目的に届くまでの手数が減る手です（作付を時期の順に突き合わせるので、違いの数ではなく手数で測る）。作付が同じまま 5 手続いたら、行き詰まりとして打ち切ります。
- **2026-12-10 の結果**（種 1〜8、ローカルの保存。記録した答えで本物の DB でも同じ結果）: 決まりの手は 2〜6 手で、すべて届きました。でたらめは 25 手でどれも届きませんでした。Jev は 6 本で届き（決まりの手より 0〜1 手多い）、種 1 と 2 は行き詰まりました。Jev は 8 本のうち 4 本で、品目の違う作付を、削除せずに品目を選び直して直そうとしました。2 本は書き添えのあとで削除に戻りましたが、残る 2 本は、品目の名前が目的と同じになったところで届いたと見て、読み直しを繰り返しました。作業の並び（マルチ張りがあるか）は画面の要約に入れてありますが、見ていません。保存して窓を開き直すと書き添えはもう出ないので、人でも、品目と作業が食い違ったまま気づかないことがありえます（画面の作りの見直し候補）。費用は 45 回で入力 9.5 万トークン、0.004 ドルほどでした。
- **窓の文字で渡す（`--view screen`、2026-12-10）**: 既定（`summary`）では、今の作付を DB から作った要約（品目、定植日、作業の種類の並び）で渡します。`--view screen` では、Jev に尋ねる前に畝ごとに工程の計画の窓を開き、見えている文字（作付の見出し、選ばれている品目、作業カードの種類と日付、書き添え、ボタンの名前）を読んで、要約の代わりに渡します（`tools.mjs` の `readProcessDialog`。閉じた欄の中は読まない。何も変えずに閉じる）。目的と候補の文は両方で同じです。`--drivers Jev` で Jev だけを流せます。同じ作付に 5 回戻ったときも、行き詰まりとして打ち切ります。
- **要約と窓の文字の比べ**（種 1〜8、ローカルの保存、Jev だけ。作り直すボタンを付ける前）: 要約では 7 本が届き、行き詰まったのは種 2 だけでした（40 回、0.004 ドル）。窓の文字では 4 本が届き、種 1・2・4・5 は届きませんでした（84 回、入力 26 万トークン、0.011 ドル）。品目を選び直す手は、どちらでも 4 本で選びました。窓の文字では、そのあと作業の違いに気づかないまま、読み直しを繰り返すか、合っている作付の日を 2 つの日のあいだで行き来させました。種 5 では、品目の違う作付を正しく削除したあと、1 作目がなくなったので「元に戻す」を押して戻し、削除と元に戻すを繰り返しました。作業の違いは、窓ではカードの「マルチ張り」の 1 枚があるかないかでしか分からず、要約より気づきにくいことが、Jev の結果にも出ました。
- **作り直すボタンを付けたあと**（2026-12-10、同じ種 1〜8、Jev だけ）: 候補に「品目を選び直し、書き添えの『作業を作り直す』を押して保存する」を足すと、要約でも窓の文字でも 8 本すべてが届きました（2〜6 手。決まりの手と同じか、1 手少ないか多い）。品目だけを選び直す手は、どちらでも 1 回も選びませんでした。ただし、候補の文がボタンの名前まで書いているので、人がボタンに気づくかまでは測れていません。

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
