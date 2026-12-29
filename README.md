# hourei1-kimarizi
![GitHub License](https://img.shields.io/github/license/oageo/hourei1-kimarizi)
![GitHub commit activity](https://img.shields.io/github/commit-activity/y/oageo/hourei1-kimarizi)

法令の第1条における「決まり字」を検索できるWebサイト

## 使い方
[こちらから](https://h1k.osumiakari.jp)使用することが可能です。

サイト上部の検索ボックスにおいて任意のテキストを入力すると、そこから始まるテキストが表示されます。それぞれの法令に関して第1条（第1項）は全て表示されており、「決まり字」となる点まで太字となっています。第1条が他の法令と同文であるなど、最後まで区別できない場合は、全文を「決まり字」として扱います。

なお、第1条が存在しないものについては対象としておりませんので、ご注意ください。

ただし、未施行がいくつかある法令に関しては上手く判定できておりません。それらに関してはご容赦ください。

## 免責事項等
このWebサイトにおける情報の正確性や合法性等について、一切の保証は致しません。また、毎月28日に情報の更新を行うような設定を行っていますが、様々な理由によって遅延等が発生する可能性がありますので、ご注意ください。

## 開発者向け
このWebサイトは、GitHub Actions・pnpm・Cloudflare Pagesを使用する前提で書かれています。

初めに

```bash
pnpm i
pnpm download:laws
pnpm build:data
pnpm dev
```

を行い、問題が無ければ開発を続けることが出来ます。

`pnpm download:laws`においては、展開すると3GBを超える法令データがダウンロードされます。ディスク容量にご注意ください。

`pnpm build:data`においては、時間がかかることが想定されます。決まり字の計算にはパトリシア木を使用しています。検証などのためにソートベースの方式を使いたい場合は、`USE_PATRICIA_TRIE=false pnpm build:data`（PowerShellでは`$env:USE_PATRICIA_TRIE='false'; pnpm build:data`）を実行してください。結果は同じですが、パトリシア木よりも時間がかかります。

## 作者
oageo（Osumi Akari）

* Website: https://www.osumiakari.jp/about/
* Fediverse: [@oageo@c.osumiakari.jp](https://c.osumiakari.jp/@oageo)
* Bluesky: [@osumiakari.jp](https://bsky.app/profile/osumiakari.jp)