# JRA-VAN の成績を race_entries に入れる

12月1日に Data Lab. を契約したあと、この手順の順に進めれば、過去レースを今の Supabase に追加できます。検索は `race_entries` を読みます。

データベースに残すのは、重賞（G1・G2・G3・J.G1・J.G2・J.G3）が直近10年、それ以外の平場・特別が直近5年です。画面の初期値「標準（平場5年・重賞10年）」と同じ境界です。直近3年・直近1年は全クラスをその年数に縮め、全期間は登録済みの行をすべて集計します。出走表のスコアは、画面の期間にかかわらず平場5年・重賞10年です。

公式のレコード名は次のとおりです。

| レコード | 中身 |
| --- | --- |
| RA | レース詳細（競馬場、距離、回り、クラス、頭数、馬場、前半3F） |
| SE | 馬毎レース情報（馬名、騎手、調教師、馬体重、着順、単勝オッズ、上がり3F、脚質） |
| HR | 払戻（単勝払戻、複勝払戻） |
| UM | 競走馬マスタ（父、母父、生産牧場、馬主） |

前走着順、距離の延長・短縮、間隔、乗り替わりは、同じ馬の出走を日付順に並べてスクリプトが計算します。クッション値は JV-Data にないので、CSV に列があるときだけ入ります。

## 1. Python を入れる

まだなら [python.org](https://www.python.org/downloads/windows/) から Python 3.11 以上を入れます。インストール画面で **Add python.exe to PATH** にチェックを入れてください。

PowerShell で確認します。

```powershell
py --version
```

`py` が使えないときは `python --version` でもかまいません。以降のコマンドは、動いたほうに読み替えてください。

CSV と模擬データは、Python の標準機能だけで動きます。追加の `pip install` は不要です。

JV-Link をスクリプトから直接呼ぶときだけ、次を一度実行します。

```powershell
py -m pip install pywin32
```

## 2. 秘密キーを .env.local に足す

プロジェクトのフォルダにある `.env.local` を開きます。すでに入っている URL と公開キーはそのまま残します。

Supabase の同じプロジェクトで、左の歯車 **Project Settings** → **API Keys** を開きます。

- **Secret key**（`sb_secret_` で始まるもの）が見える場合は、それをコピーします。
- 古い画面で **service_role** と書かれた鍵が見える場合は、それをコピーします。

公開キー（Publishable / anon）は画面を読む専用です。登録には使えません。

`.env.local` の末尾に、コピーした鍵を1行で足します。

```env
SUPABASE_SERVICE_ROLE_KEY=ここに秘密キーを貼る
```

このファイルは Git に含まれません。鍵をチャットや手順書には書かないでください。Vercel の環境変数にも入れません。登録は、この PC の `.env.local` だけで行います。

## 3. 契約前に模擬10走で試す

秘密キーを保存してから、プロジェクトのフォルダで実行します。

```powershell
cd C:\Users\user\keiba-app
py scripts\import_jravan.py --test
```

成功すると `JVTEST01` から `JVTEST10` の10走が追加されます。http://localhost:3000 を再読み込みすると、登録数が150に10を足した数になります。中身は「翠蹄テスト」など、本物と区別できる名前です。

登録せず中身だけ見るときは、次です。

```powershell
py scripts\import_jravan.py --test --dry-run
```

テスト行が不要になったら、Supabase の **SQL Editor** に次を貼って Run します。初期の150走は残ります。

```sql
delete from public.race_entries where id like 'JVTEST%';
```

## 4. 12月1日の当日チェック

この順に進めます。秘密キーは取り込みを実行する PC の `.env.local` だけに置き、Vercel には入れません。

1. `.env.local` に秘密キーを1行追加します。まだ無ければ、手順 2 の `SUPABASE_SERVICE_ROLE_KEY` です。
2. Windows で JV-Link を直接呼ぶ準備として、次を一度実行します。

```powershell
py -m pip install pywin32
```

3. JV-Link をインストールし、Data Lab. の利用キーを JV-Link の画面で保存してから、本番の過去成績を取り込みます。

```powershell
cd C:\Users\user\keiba-app
py scripts\import_jravan.py --jvlink --setup
```

4. 取り込みが終わったら、初期デモの150走だけを削除します。対象は `R001` から `R150` だけです。本番の id は `20241201-05-11-03` のような形なので、このコマンドには入りません。

```powershell
py scripts\import_jravan.py --delete-demo
```

削除前に SQL Editor で件数だけ見るときは、次です。150 なら初期デモが残っています。

```sql
select count(*) from public.race_entries
where id ~ '^R(00[1-9]|0[1-9][0-9]|1[0-4][0-9]|150)$';
```

同じ条件の削除を SQL で行うときも、消えるのはその150件だけです。

```sql
delete from public.race_entries
where id ~ '^R(00[1-9]|0[1-9][0-9]|1[0-4][0-9]|150)$';
```

## 5. 12月1日以降の本番

先に JV-Link をインストールし、Data Lab. の利用キーを JV-Link の画面で保存しておきます。セットアップを一度完了させてから、スクリプトを使います。初回のまとめて取り込みは、上の当日チェック 3 のコマンドです。

### 5-A. JV-Link から直接入れる

`--from` を付けないと、読み始める日は実行日の10年前です。重賞は10年残し、それ以外は5年より古い行を登録しません。10年より古い `--from` は10年前に戻されます。

まず1日だけ試します。日付は欲しい開催日に変えます。

```powershell
py scripts\import_jravan.py --jvlink --from 20241201 --to 20241201
```

初めて過去分をまとめて取るときは `--setup` を付けます。ダウンロードに時間がかかります。`--from` は空のままで、重賞は10年、それ以外は5年を取ります。

```powershell
py scripts\import_jravan.py --jvlink --setup
```

同じ出走は `日付-競馬場コード-レース番号-馬番` の id で上書きされます。やり直しても二重にはなりません。

登録が終わると、重賞は10年より前、それ以外は5年より前の行を `race_entries` から削除します。毎週の更新でも同じコマンドで足ります。直近の開催だけ取りたいときは `--from` をその日にしてください。削除されるのは指定した開始日より前ではなく、重賞10年・それ以外5年の境界より前です。

```powershell
py scripts\import_jravan.py --jvlink --from 20261118
```

`--dry-run` と `--test` では削除しません。

血統が「不明」のままのときは、競走馬マスタ（UM）がその期間の差分に入っていません。`--setup` で DIFF も取るか、下の固定長ファイルに UM を含めて再実行してください。再実行で同じ id が上書きされます。

### 5-B. 固定長ファイルから入れる

JV-Link が保存した RA / SE / HR / UM のファイル、またはそれを一つのフォルダに置いたものを指定します。文字コードは Shift_JIS です。

```powershell
py scripts\import_jravan.py --jv C:\jvdata\2024
```

ファイルの中でも、重賞は10年より前、それ以外は5年より前を登録しません。登録後はデータベース側も同じ境界で削除します。クラスが「重賞」の行を G1・G2・G3・J.G1・J.G2・J.G3 として扱います。

### 5-C. CSV から入れる

1行が1頭の出走になっている CSV も読めます。文字コードは UTF-8（Excel 向けの BOM 付きも可）または Shift_JIS です。先頭行は列名にします。

使える列名の例: 日付、レース名、馬名、競馬場、馬場、距離、回り、内外、コース、開催日目、クラス、頭数、父、母父、生産者、性別、馬齢、馬体重、増減、前走着順、騎手、調教師、所属、馬主、枠番、脚質、人気、馬場状態、クッション値、前半3F、上がり3F、ペース、着順、単勝オッズ、単勝払戻、複勝払戻、血統登録番号。

```powershell
py scripts\import_jravan.py --csv C:\jvdata\entries.csv
```

前走着順や間隔の列が空でも、血統登録番号（なければ馬名）が同じ行を日付順に見て埋めます。重賞は10年、それ以外は5年より前を登録せず、登録後にデータベースの古い行も同じ境界で削除します。CSV のクラス「重賞」は G1・G2・G3・J.G1・J.G2・J.G3 として10年保持します。

## 6. 登録のあと

開発サーバーが止まっていれば、次で起動します。

```powershell
npx next dev --port 3000
```

ブラウザで http://localhost:3000 を再読み込みします。右上の登録数が増えていれば、検索と集計はその行を含みます。

「デモデータ表示中（JRA-VAN連携待機）」は、残っている出走が初期デモ `R001`〜`R150` とテスト用 `JVTEST*` だけのときに出ます。`20241201-05-11-03` のような本番の id が1件でも入ると、「JRA-VAN実データ稼働中」に切り替わります。初期デモを消す前でも、本番の行が入っていれば切り替わります。登録数が1000件未満でも同じです。

組み立てた内容をファイルでも残すときは `--dump` を足します。登録せず中身だけ見るときは `--dry-run` も付けます。

```powershell
py scripts\import_jravan.py --test --dry-run --dump C:\Users\user\keiba-app\scripts\jravan-preview.csv
```
