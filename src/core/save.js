// ============================================================================
// Rough Stone - Versioned Save / Load / Export / Import System
// Explicitly probes localStorage and reports availability (never silently fails).
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { GENERALS_TEMPLATE } from '../data/worldData.js';
import { syncGeneralDerivedStats } from './stats.js';
import { ensureVisionState, updateFieldVisionMemory } from '../sim/visionSim.js';
import { ensureIntelState } from '../sim/intelSim.js';

const TEMPLATE_BY_ID = Object.fromEntries(GENERALS_TEMPLATE.map((g) => [g.id, g]));

export function migrateSaveState(st, fromVersion) {
  let migrated = false;
  if (fromVersion < 2) {
    migrated = true;
    for (const [gid, g] of Object.entries(st.generals || {})) {
      const tmpl = TEMPLATE_BY_ID[gid];
      // Migrate v1 (hp/atk/def) -> v2 (5 core stats: might/leadership/intelligence/charm/vitality + growthRates)
      const lvlDiff = Math.max(0, (g.level || 1) - (tmpl?.level || 1));
      if (typeof g.might !== 'number') {
        g.might = tmpl ? tmpl.might + lvlDiff * 2 : Math.max(20, Math.round(((g.atk || 24) - 6) / 0.46));
      }
      if (typeof g.vitality !== 'number') {
        g.vitality = tmpl ? tmpl.vitality + lvlDiff * 2 : Math.max(20, Math.round(((g.maxHp || g.hp || 240) - 115) / 3.6));
      }
      if (typeof g.leadership !== 'number') g.leadership = tmpl?.leadership ?? 50;
      if (typeof g.intelligence !== 'number') g.intelligence = tmpl?.intelligence ?? 50;
      if (typeof g.charm !== 'number') g.charm = tmpl?.charm ?? 50;
      if (typeof g.aggression !== 'number') g.aggression = tmpl?.aggression ?? 50;
      if (typeof g.loyalty !== 'number') g.loyalty = tmpl?.loyalty ?? 65;
      if (!g.growthRates || typeof g.growthRates !== 'object') {
        g.growthRates = tmpl
          ? { ...tmpl.growthRates }
          : { might: 50, leadership: 50, intelligence: 50, charm: 50, vitality: 50 };
      }
      if (typeof g.unspentStatPoints !== 'number') {
        g.unspentStatPoints = 0;
      }
      if (!Array.isArray(g.equipment)) {
        g.equipment = [];
      }
      syncGeneralDerivedStats(g, { keepHpRatio: true });
    }
    st.version = TUNING.meta.saveVersion;
    if (Array.isArray(st.eventLog)) {
      st.eventLog.unshift({
        day: st.day || 1,
        text: '【セーブ移行】v1データをv2形式（5能力＋成長率）へ自動移行しました。',
        kind: 'info',
      });
    }
  }
  // Ensure RS-0002 equipment & dual-role fields exist on any v2 save as well
  if (st.protagonist && !Array.isArray(st.protagonist.equipmentBag)) {
    st.protagonist.equipmentBag = [];
  }
  for (const [gid, g] of Object.entries(st.generals || {})) {
    const tmpl = TEMPLATE_BY_ID[gid];
    if (!Array.isArray(g.equipment)) g.equipment = [];
    if (!g.primaryRole) g.primaryRole = tmpl?.primaryRole || 'fighter';
    if (!g.secondaryRole) g.secondaryRole = tmpl?.secondaryRole || 'tank';
  }
  // RS-0005: Ensure vision memory & intel queue exist on migrated/older saves
  ensureVisionState(st);
  ensureIntelState(st);
  updateFieldVisionMemory(st);
  return { state: st, migrated };
}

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
  const { state: migratedState, migrated } = migrateSaveState(st, parsed.version);
  return {
    ok: true,
    version: TUNING.meta.saveVersion,
    fromVersion: parsed.version,
    migrated,
    savedAt: parsed.savedAt || '',
    state: migratedState,
  };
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
