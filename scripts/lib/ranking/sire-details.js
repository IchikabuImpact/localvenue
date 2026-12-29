/**
 * @file  scripts/lib/ranking/sire-details.js
 * @role  sire_master の jbis_id をもとに、JBIS から足りない情報を取って埋める。
 *          - 基本情報（名前・生年月日・父・母）: 1回取ればよい（--refresh-profile で取り直し）
 *          - 年ごとの AEI（sire_aei_yearly role=sire）: aeiMaxAgeDays 日より古ければ取り直す
 *          - BMS成績（sire_aei_yearly role=bms）: bms オプションのときだけ。期限は AEI と同じ
 *        fetch-sire-details.js（ID から埋める）と fetch-sire-master.js（出馬表の父名から ID を決める）の両方が使う。
 */

'use strict';

const throttle = require('../jbis-throttle');
const { fetchHtml } = require('./jbis-ranking');
const {
  buildHorseProfileUrl,
  buildSireRecordUrl,
  computeAeiMomentum,
  parseHorseProfile,
  parseSireAeiHistory,
  saveSireAeiHistory,
} = require('./sire-aei');

const DAY_MS = 86400000;

/**
 * jbis-throttle（10〜11分に1回、robots.txt の Crawl-delay: 600）を守って JBIS を取りに行く関数と、使った回数を返す。
 */
function createJbisFetcher({ fetch = fetchHtml, limiter = throttle } = {}) {
  const state = { count: 0 };
  async function fetchJbis(url) {
    state.count += 1;
    await limiter.waitForRateLimit();
    try {
      const html = await fetch(url);
      await limiter.logRequest(url, true);
      return html;
    } catch (e) {
      await limiter.logRequest(url, false).catch(() => {});
      throw e;
    }
  }
  return { fetchJbis, get count() { return state.count; } };
}

/**
 * その行で何を取りに行く必要があるか。
 */
function isStale(fetchedAt, maxAgeDays, now) {
  return !fetchedAt || (now - new Date(fetchedAt).getTime()) / DAY_MS > maxAgeDays;
}

function detailsNeeded(row, { aeiMaxAgeDays = 25, refreshProfile = false, sire = true, bms = false, now = Date.now() } = {}) {
  return {
    profile: refreshProfile || !row.profile_fetched_at,
    aei: sire && isStale(row.aei_fetched_at, aeiMaxAgeDays, now),
    bms: bms && isStale(row.bms_aei_fetched_at, aeiMaxAgeDays, now),
  };
}

/**
 * 足りない情報がある行を、出馬表に出てくる馬（form_name あり）→ 基本情報が無い → AEI が古い の順に返す。
 */
async function listSiresNeedingDetails(conn, { limit = 50, aeiMaxAgeDays = 25, refreshProfile = false, jbisIds = null, bms = false, bmsDays = 365 } = {}) {
  let where;
  let params;
  if (jbisIds && jbisIds.length) {
    where = `jbis_id IN (${jbisIds.map(() => '?').join(',')})`;
    params = [...jbisIds];
  } else if (bms) {
    // 直近 bmsDays 日の出馬表に母父として出てくる馬で、BMS成績か基本情報が足りないもの
    where = `form_name IN (
               SELECT broodmare_sire FROM racing_form
                WHERE broodmare_sire IS NOT NULL AND broodmare_sire <> ''
                  AND race_id >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL ? DAY), '%Y%m%d0000'))
             AND (? OR profile_fetched_at IS NULL OR bms_aei_fetched_at IS NULL
                  OR bms_aei_fetched_at < DATE_SUB(NOW(), INTERVAL ? DAY))`;
    params = [bmsDays, refreshProfile ? 1 : 0, aeiMaxAgeDays];
  } else {
    where = `(? OR profile_fetched_at IS NULL OR aei_fetched_at IS NULL
              OR aei_fetched_at < DATE_SUB(NOW(), INTERVAL ? DAY))`;
    params = [refreshProfile ? 1 : 0, aeiMaxAgeDays];
  }
  const [rows] = await conn.query(
    `SELECT * FROM sire_master
      WHERE ${where}
      ORDER BY (form_name IS NULL), (profile_fetched_at IS NOT NULL), aei_fetched_at, jbis_id
      LIMIT ?`,
    [...params, limit]
  );
  return rows;
}

/**
 * 1頭分の足りない情報を JBIS から取って保存する。
 * sire=false にすると種牡馬成績は取らない。bms=true で BMS成績も取る。
 * 戻り値: { profile, aei, bms: 取ったか, momentum / bmsMomentum: 地方平地AEIの勢い（取ったときだけ） }
 */
async function fetchSireDetails(conn, row, { fetchJbis, aeiMaxAgeDays = 25, refreshProfile = false, sire = true, bms = false, year = new Date().getFullYear() }) {
  const need = detailsNeeded(row, { aeiMaxAgeDays, refreshProfile, sire, bms });
  const result = { profile: false, aei: false, bms: false, momentum: null, bmsMomentum: null };

  if (need.profile) {
    const p = parseHorseProfile(await fetchJbis(buildHorseProfileUrl(row.jbis_id)));
    await conn.execute(
      `UPDATE sire_master
          SET sire_name = COALESCE(?, sire_name), sire_name_en = ?, birth_date = ?,
              father_name = ?, father_jbis_id = ?, mother_name = ?, mother_jbis_id = ?,
              profile_fetched_at = NOW()
        WHERE jbis_id = ?`,
      [p.name, p.nameEn, p.birthDate, p.fatherName, p.fatherJbisId, p.motherName, p.motherJbisId, row.jbis_id]
    );
    result.profile = true;
  }

  if (need.aei) {
    const history = parseSireAeiHistory(await fetchJbis(buildSireRecordUrl(row.jbis_id)));
    await saveSireAeiHistory(conn, row.jbis_id, history);
    await conn.execute('UPDATE sire_master SET aei_fetched_at = NOW() WHERE jbis_id = ?', [row.jbis_id]);
    result.aei = true;
    result.momentum = computeAeiMomentum(history, { year });
  }

  if (need.bms) {
    const history = parseSireAeiHistory(await fetchJbis(buildSireRecordUrl(row.jbis_id, 'bms')));
    await saveSireAeiHistory(conn, row.jbis_id, history, 'bms');
    await conn.execute('UPDATE sire_master SET bms_aei_fetched_at = NOW() WHERE jbis_id = ?', [row.jbis_id]);
    result.bms = true;
    result.bmsMomentum = computeAeiMomentum(history, { year });
  }

  return result;
}

function formatMomentum(m, label = '地方AEI') {
  if (!m) return '';
  const base = m.baseAvg === null ? '-' : m.baseAvg.toFixed(2);
  const ratio = m.ratio === null ? '-' : m.ratio.toFixed(2);
  return `${label} ${m.current ?? '-'} / 過去平均 ${base} = 勢い ${ratio}`;
}

module.exports = {
  createJbisFetcher,
  detailsNeeded,
  fetchSireDetails,
  formatMomentum,
  listSiresNeedingDetails,
};
