# レースID変換サーバー（公開サーバー用）

`scripts/convert-server.js` は、レースID・URL の変換（出馬表APIの `/convert` と同じ結果）だけを返す小さなHTTPサーバーです。

- DB を使いません。`npm install` も不要で、Node 本体だけで動きます。
- 既定では `127.0.0.1:8133` だけで待ち受けます。外からは nginx の中継経由で呼びます。
- 公開サーバーの `git pull` だけの運用はそのままです。コードを更新したら、サービスを再起動すると反映されます。

## 窓口

| パス | 内容 |
| --- | --- |
| `/convert?q=...`（`/api/convert` でも可） | 変換結果の JSON。`format=text` でテキスト |
| `/`（`/api`） | 使い方 |
| `/healthz` | 死活確認（`ok`） |

`q` には、当サイトのレースID（12桁）、楽天の RACEID（18桁）、当サイト・楽天・keiba.go.jp のURL のどれかを入れます。

## 環境変数

| 名前 | 既定 | 内容 |
| --- | --- | --- |
| `CONVERT_HOST` | `127.0.0.1` | 待ち受けアドレス |
| `CONVERT_PORT` | `8133` | ポート |
| `SITE_URL` | なし | 当サイトのトップURL。無ければ `config/api.config.js` → `config/config.js` の `siteUrl` |
| `CONVERT_RATE_PER_MIN` | `60` | 1つのIPから1分間に受け付ける回数（`0` で無制限）。超えると 429 |
| `CONVERT_TRUST_PROXY` | なし | `1` にすると、127.0.0.1 から来た要求は `X-Forwarded-For` の最後の値を相手のIPとして数える（Apache・nginx の中継時） |

## systemd の例

実際のパス・ユーザー名・ドメインは各環境で置き換えてください。

```ini
# /etc/systemd/system/localvenue-convert.service
[Unit]
Description=localvenue race id converter
After=network.target

[Service]
User=<実行ユーザー>
WorkingDirectory=/path/to/localvenue
Environment=SITE_URL=https://example.com
ExecStart=/usr/bin/node scripts/convert-server.js
Restart=on-failure
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now localvenue-convert
curl "http://127.0.0.1:8133/convert?q=202612181121&format=text"
```

## nginx の例

```nginx
# http { } の中（1か所だけ）
limit_req_zone $binary_remote_addr zone=convert:10m rate=30r/m;

# server { } の中
location = /api/convert {
    limit_req zone=convert burst=10 nodelay;
    limit_req_status 429;
    limit_except GET HEAD { deny all; }
    proxy_pass http://127.0.0.1:8133;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
}
```

SELinux が有効な環境では、nginx から中継するために `sudo setsebool -P httpd_can_network_connect 1` が必要なことがあります。

## コード更新時

```bash
git pull
sudo systemctl restart localvenue-convert
```
