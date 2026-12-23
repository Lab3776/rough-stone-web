// ============================================================================
// Rough Stone - Versioned Save / Load / Export / Import System
// Explicitly probes localStorage and reports availability (never silently fails).
// ============================================================================

import { TUNING } from '../config/tuning.js';

export function checkStorageAvailability() {
  try {
    const probeKey = '__rough_stone_probe__';
    window.localStorage.setItem(probeKey, '1');
    const val = window.localStorage.getItem(probeKey);
    window.localStorage.removeItem(probeKey);
    if (val !== '1') {
      return { available: false, reason: 'localStorageの読み書き検証に失敗しました。' };
    }
    return { available: true, reason: 'localStorage利用可能' };
  } catch (err) {
    return {
      available: false,
      reason: `localStorage無効: ${err?.message || 'アクセス拒否'}`,
    };
  }
}

export function hasSavedGame() {
  const probe = checkStorageAvailability();
  if (!probe.available) return false;
  try {
    return Boolean(window.localStorage.getItem(TUNING.meta.saveKey));
  } catch {
    return false;
  }
}

export function serializeState(state) {
  const payload = {
    version: TUNING.meta.saveVersion,
    savedAt: new Date().toISOString(),
    state: {
      ...state,
      // Do not persist transient live battle animation objects across reload;
      // if saved mid-battle, restore cleanly to field screen right before battle.
      screen: state.screen === 'battle' ? 'field' : state.screen,
      activeBattle: null,
    },
  };
  return JSON.stringify(payload, null, 2);
}

export function parseSaveJson(jsonText) {
  let parsed;
  try {
    parsed = JSON.parse(jsonText);
  } catch (err) {
    return { ok: false, error: `JSON形式が不正です: ${err.message}` };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'セーブデータがオブジェクトではありません。' };
  }
  if (typeof parsed.version !== 'number') {
    return { ok: false, error: 'セーブデータのバージョン番号が欠落しています。' };
  }
  if (parsed.version > TUNING.meta.saveVersion) {
    return {
      ok: false,
      error: `未対応の新バージョン(v${parsed.version})です。現在対応: v${TUNING.meta.saveVersion}`,
    };
  }
  const st = parsed.state;
  if (!st || !st.factions || !st.bases || !st.generals || !st.squads || !st.protagonist) {
    return { ok: false, error: '必須のゲーム状態フィールドが不足しています。' };
  }
  return { ok: true, version: parsed.version, savedAt: parsed.savedAt || '', state: st };
}

export function saveToLocalStorage(state) {
  const probe = checkStorageAvailability();
  if (!probe.available) {
    return { ok: false, error: probe.reason };
  }
  try {
    const raw = serializeState(state);
    window.localStorage.setItem(TUNING.meta.saveKey, raw);
    return { ok: true, bytes: raw.length, savedAt: new Date().toISOString() };
  } catch (err) {
    return { ok: false, error: `保存失敗: ${err?.message || String(err)}` };
  }
}

export function loadFromLocalStorage() {
  const probe = checkStorageAvailability();
  if (!probe.available) {
    return { ok: false, error: probe.reason };
  }
  try {
    const raw = window.localStorage.getItem(TUNING.meta.saveKey);
    if (!raw) {
      return { ok: false, error: '保存データが見つかりません。' };
    }
    return parseSaveJson(raw);
  } catch (err) {
    return { ok: false, error: `読込失敗: ${err?.message || String(err)}` };
  }
}

export function clearLocalStorageSave() {
  const probe = checkStorageAvailability();
  if (!probe.available) return { ok: false, error: probe.reason };
  try {
    window.localStorage.removeItem(TUNING.meta.saveKey);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  }
}
