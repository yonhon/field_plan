# 日記の MCP サーバー（Claude.ai から日記と LINE を読む）

農作業日記と、農業大学校の LINE グループのメッセージを、Claude.ai のコネクタから読むためのサーバーです。読むだけで、書き換えはできません。
2026-12 に、非公開のリポジトリ `inoo_farm` から移しました。LINE の取り込みは、2027-03-31 に受け取る分で終わるので、`inoo_farm` に残しています。

| 機能 | 内容 |
|---|---|
| `list_topics` | 日記と LINE それぞれの期間と件数、タグごとの件数、写真のタグごとの枚数、LINE の送信者 |
| `search_diary` | 作物、作業の種類、場所、症状・病害虫、生育段階、話題、対象（作付か区画の ID。計画の MCP が返す `planting_id` か `block_id`）、キーワード、期間で検索。日記か LINE か、LINE の送信者でも絞れる。タグが推定か、本人が直したものかも返す |
| `get_day` | 指定した日の日記と、その日の LINE（前日に届いたその日の指示を含む） |
| `list_days` | 日ごとの日記の見出しと、LINE のメッセージ数 |
| `search_photos` | 写真のタグ（作物、症状・病害虫、生育段階、写っているもの、使い道）と期間で写真を探す。写真そのものは返さず、`get_photos` に渡す id と何枚目かを返す |
| `get_photos` | 日記の節の写真（短辺 1080 ピクセル）と、その写真を開くリンク（60 分で無効）。分かるものは、撮影日時と元のファイル名も返す（もっと大きい写真を Google フォトで探すため） |

日記のタグの付け方は [日記のタグ](diary-tags.md) にあります。
対象（作付と区画）は、計画の MCP と ID でやりとりします（[MCP サーバー](mcp.md)の「日記と計画の MCP のあいだは ID でやりとりする」）。

## 日記を守る仕組み

日記には、ほかの方の氏名や連絡先と、先生や同級生が書いた文章が入ります。Supabase のプロジェクトは `agri_db` と共用で、そちらの公開キー（anon キー）は公開リポジトリに入っています。そのキーで日記が読めないよう、次のようにしています。

- **専用のスキーマ**: 日記は `diary` スキーマに置きます。Supabase の API は公開対象のスキーマしか見せないので、公開キーでは日記のテーブルに届きません。
- **RLS**: `diary` のテーブルは RLS を有効にし、許可（policy）を 1 つも作っていません。
- **画面からの読み書き**: 日記の画面は、`sql/diary.sql` の後半にある `field` スキーマの関数だけを通して読み書きします。関数は、`field.owners` に登録した本人でなければ止まります。
- **写真の置き場**: 写真は Supabase ストレージの非公開の置き場（`diary-photos`）にあり、本人だけが読み書きできます。公開キーでは一覧も取り出しもできません。
- **合言葉**: このサーバーは、URL の合言葉が一致した呼び出しにだけ応答します。
- **リポジトリ**: 本物の日記、写真、LINE は、リポジトリに入れません。テストは作った日記だけを使います。タグを付けるときに取り出した日記は、リポジトリの外に置きます（`scripts/tags_export.py` は、リポジトリの中には書き出しません）。

`diary` スキーマを Supabase の API 設定（Exposed schemas）に足さないでください。`diary-photos` を公開（Public）に変えないでください。

`get_photos` が返すリンクは、合言葉なしで写真 1 枚を開けます。60 分で無効になりますが、その間は、リンクを知っている人なら誰でも開けます。

## コネクタ URL の作り方

コネクタの URL は、関数の URL の末尾に「合言葉」を付けたものです。合言葉が違う呼び出しには、サーバーは何も返しません。

```
https://byhthaiwbutqstrqbwwc.supabase.co/functions/v1/diary-mcp/<合言葉>
```

合言葉を作って Supabase に登録し、URL を表示します。PowerShell で、このリポジトリのフォルダーから実行します。

```powershell
$t = python -c "import secrets; print(secrets.token_urlsafe(32))"
bun x supabase secrets set "DIARY_MCP_TOKEN=$t" --remote=byhthaiwbutqstrqbwwc
"https://byhthaiwbutqstrqbwwc.supabase.co/functions/v1/diary-mcp/$t"
```

3 行目が表示した URL を控えます。合言葉はあとから取り出せないので、控え忘れたら作り直してください。
Claude.ai への登録のしかたは、[MCP サーバー](mcp.md)の「Claude.ai に登録する」と同じです。

## URL の扱い

**URL そのものが鍵です。** 人に見せたり、公開の場所や会話に貼ったりしないでください。
漏れた疑いがあるときは、「コネクタ URL の作り方」をもう一度実行します。合言葉が入れ替わり、古い URL は使えなくなります。Claude.ai のコネクタは、新しい URL で登録し直します。

呼び出しは `diary.access_log` に残ります。合言葉、検索語、本文は残しません。合言葉が違う呼び出しも残るので、心当たりのない呼び出しがないかを、Supabase の SQL Editor で確かめられます。

```sql
select at, method, status, authorized, rpc_method, tool, user_agent
from diary.access_log
order by at desc
limit 50;
```

`authorized` が `false` の行が、合言葉の違う呼び出しです。

## サーバーを配備する

ふだんは手で配備しません。`supabase/functions/diary-mcp/` か、field-mcp と共通の部分（`supabase/functions/_shared/`）が変わった push のときに、GitHub Actions（`.github/workflows/deploy_diary_mcp.yml`）がテストしてから配備し、違う合言葉で呼んでサーバーが起動して断ることを確かめます。合言葉は変わらないので、コネクタの登録はそのまま使えます。field-mcp と違い、`app/` の部品は使わないので、写しは要りません。

手元から配備するときは、次のとおりです。

```powershell
node --test tests/diary-mcp.test.mjs
bun x supabase functions deploy diary-mcp --remote=byhthaiwbutqstrqbwwc --no-verify-jwt
```

日記の画面で保存した内容が Claude.ai に届くのは、最長で 1 分ほどあとです（サーバーが記録を 1 分覚えておくため）。
