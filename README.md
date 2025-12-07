# hourei1-kimarizi
法令の第1条における「決まり字」を検索できるWebサイト

## 使い方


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

を行い、問題が無ければ開発を続けることが出来ます。`pnpm build:data`においては、時間がかかることが想定されます。RAMが潤沢な環境においては`pnpm build:data USE_PATRICIA_TRIE=true`を実行することによって、より高速な実行を行うことが可能です。