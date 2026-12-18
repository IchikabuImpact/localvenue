/**
 * race-id-converter.js
 * レースID・URL の相互変換。ブラウザ（tools/race-id.html）と Node（出馬表API・MCP）の両方で同じものを使う。
 *
 * 受け付ける入力（どれか1つ）:
 *   - 当サイトのレースID 12桁  YYYYMMDD + レース番号2桁 + 会場コード2桁（例: 202612181121）
 *   - 楽天競馬の RACEID 18桁   YYYYMMDD + 楽天の会場8桁 + レース番号2桁（例: 202612182135100507）
 *   - 上のどちらかを含む URL（当サイト・楽天の出馬表/結果）
 *   - 地方競馬情報サイト（keiba.go.jp）の URL（k_raceDate / k_raceNo / k_babaCode）
 *
 * 楽天の会場8桁のうち、後ろ4桁は開催ごとに変わる。ここでは結果バッチと同じ固定値を使う
 * （楽天は後ろ4桁が違っても同じレースを表示する前提。scripts/lib/result/rakuten-race-code.js と同じ表）。
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RaceIdConverter = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VENUES = {
    '03': { name: '帯広ばんえい', rakuten: '03041503' },
    '10': { name: '盛岡', rakuten: '10060902' },
    '11': { name: '水沢', rakuten: '11060605' },
    '18': { name: '浦和', rakuten: '18131203' },
    '19': { name: '船橋', rakuten: '19140801' },
    '20': { name: '大井', rakuten: '20151205' },
    '21': { name: '川崎', rakuten: '21350805' },
    '22': { name: '金沢', rakuten: '22181501' },
    '23': { name: '笠松', rakuten: '23201204' },
    '24': { name: '名古屋', rakuten: '24332203' },
    '27': { name: '園田', rakuten: '27261706' },
    '28': { name: '姫路', rakuten: '28260102' },
    '31': { name: '高知', rakuten: '31291106' },
    '32': { name: '佐賀', rakuten: '32302205' },
    '36': { name: '門別', rakuten: '36011504' },
  };

  function pad2(n) { return String(n).padStart(2, '0'); }

  function isValidDate(ymd) {
    if (!/^\d{8}$/.test(ymd)) return false;
    var y = +ymd.slice(0, 4), m = +ymd.slice(4, 6), d = +ymd.slice(6, 8);
    var dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  /** 部品（日付・レース番号・会場コード）から結果を作る。おかしければ { ok:false, error } */
  function fromParts(ymd, raceNo, babaCode, source, extra) {
    var bb = pad2(babaCode);
    var rr = pad2(raceNo);
    if (!isValidDate(ymd)) return { ok: false, error: '日付が正しくありません: ' + ymd };
    if (!(+rr >= 1 && +rr <= 12)) return { ok: false, error: 'レース番号は1〜12です: ' + +rr };
    var venue = VENUES[bb];
    if (!venue) return { ok: false, error: '知らない会場コードです: ' + bb };
    var out = {
      ok: true,
      source: source,
      race_id: ymd + rr + bb,
      date: ymd.slice(0, 4) + '-' + ymd.slice(4, 6) + '-' + ymd.slice(6, 8),
      race_no: +rr,
      baba_code: +bb,
      venue: venue.name,
      rakuten_race_id: (extra && extra.rakutenRaceId) || (ymd + venue.rakuten + rr),
    };
    return out;
  }

  /**
   * 入力を読み取る。URL・12桁・18桁のどれでもよい。
   * @returns {{ok:true, source, race_id, date, race_no, baba_code, venue, rakuten_race_id} | {ok:false, error}}
   */
  function parse(input) {
    var s = String(input == null ? '' : input).trim();
    if (!s) return { ok: false, error: 'レースIDかURLを入れてください' };

    // keiba.go.jp: k_raceDate=2026%2F12%2F18&k_raceNo=11&k_babaCode=21
    if (/keiba\.go\.jp/i.test(s) || /k_babaCode=/i.test(s)) {
      var q = s.indexOf('?') >= 0 ? s.slice(s.indexOf('?') + 1) : s;
      var params = {};
      q.split('&').forEach(function (kv) {
        var i = kv.indexOf('=');
        if (i < 0) return;
        try { params[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' ')); } catch (e) { /* 壊れた値は無視 */ }
      });
      var dm = /^(\d{4})\D(\d{1,2})\D(\d{1,2})$/.exec(params.k_raceDate || '');
      if (!dm || !params.k_raceNo || !params.k_babaCode) {
        return { ok: false, error: '地方競馬情報サイトのURLから日付・レース番号・会場が読み取れません（出馬表 DebaTable のURLを入れてください）' };
      }
      return fromParts(dm[1] + pad2(dm[2]) + pad2(dm[3]), params.k_raceNo, params.k_babaCode, 'keiba.go.jp');
    }

    // 楽天: RACEID/18桁
    var rk = /(?:RACEID\/)?(\d{18})(?!\d)/.exec(s);
    if (rk && (/rakuten/i.test(s) || /^\d{18}$/.test(s))) {
      var id = rk[1];
      return fromParts(id.slice(0, 8), id.slice(16, 18), id.slice(8, 10), 'rakuten', { rakutenRaceId: id });
    }

    // 当サイト: 12桁（URL の /202612181121.html でもよい）
    var own = /(?:^|\D)(\d{12})(?:\.html)?(?:$|[^\d])/.exec(s);
    if (own) {
      var rid = own[1];
      return fromParts(rid.slice(0, 8), rid.slice(8, 10), rid.slice(10, 12), 'kenchanbaken');
    }

    return { ok: false, error: '読み取れませんでした。12桁のレースID、楽天の18桁 RACEID、またはURLを入れてください' };
  }

  /** 読み取った結果から各サイトのURLを作る。siteUrl は当サイトのトップ（例: https://example.com） */
  function buildUrls(r, siteUrl) {
    var ymd = r.race_id.slice(0, 8);
    var base = String(siteUrl || '').replace(/\/+$/, '');
    return {
      kenchanbaken: base ? base + '/' + r.race_id + '.html' : '/' + r.race_id + '.html',
      rakuten_race_card: 'https://keiba.rakuten.co.jp/race_card/list/RACEID/' + r.rakuten_race_id,
      rakuten_result: 'https://keiba.rakuten.co.jp/race_performance/list/RACEID/' + r.rakuten_race_id,
      keiba_go_jp_race_card: 'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/DebaTable?k_raceDate=' +
        ymd.slice(0, 4) + '%2F' + ymd.slice(4, 6) + '%2F' + ymd.slice(6, 8) +
        '&k_raceNo=' + r.race_no + '&k_babaCode=' + r.baba_code,
    };
  }

  /** parse と buildUrls をまとめて行う */
  function convert(input, siteUrl) {
    var r = parse(input);
    if (!r.ok) return r;
    r.urls = buildUrls(r, siteUrl);
    return r;
  }

  return { VENUES: VENUES, parse: parse, buildUrls: buildUrls, convert: convert };
}));
