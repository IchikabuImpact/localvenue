// config/api.config.js の見本。コピーして接続情報を入れる（config/api.config.js は git 管理外）。
// 出馬表API（scripts/api-server.js）専用。予想・結果のバッチが使う config/config.js とは別にしてある。
// 本番DBに負荷をかけないよう、開発用DB（毎晩本番から同期）を読む想定。
module.exports = {
  host: '0.0.0.0', // LAN 内から呼べるようにする。外に公開しないこと
  port: 8132,
  mysql: {
    host: 'localhost',
    // 調べもの用の窓口（/upsets /trends /horse）もあるので、SELECT だけを許したユーザーを推奨
    //   CREATE USER 'localvenue_ro'@'localhost' IDENTIFIED BY '...' WITH MAX_USER_CONNECTIONS 4;
    //   GRANT SELECT ON localvenue_dev.* TO 'localvenue_ro'@'localhost';
    user: 'localvenue_ro',
    password: 'YOUR_PASSWORD',
    database: 'localvenue_dev',
    // 同じPCの MySQL には Unix ソケットでつなぐ（mysql2 3.2x は TCP の caching_sha2_password で
    // RSA 公開鍵の取得を既定で拒むため、TLS なしの TCP では認証に失敗することがある）
    socketPath: '/var/run/mysqld/mysqld.sock',
    port: 3306,
  },
};
