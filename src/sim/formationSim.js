// ============================================================================
// Rough Stone - Squad Formation Logic (Pure Logic)
// 5-general slots, troop type swap, cost cap validation, rank/king scope checks.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { TROOP_TYPES } from '../data/worldData.js';
import { getProtagonistRankInfo, getSquadCostCap, getSquadCurrentCost } from '../core/state.js';

export function getEditableSquadIds(state) {
  if (state.mode === 'king') {
    return Object.values(state.squads)
      .filter((s) => s.factionId === state.playerFactionId)
      .map((s) => s.id);
  }
  const protag = state.generals[state.protagonist.generalId];
  return protag?.squadId ? [protag.squadId] : [];
}

export function canEditGeneralInSquad(state, squad, generalId, slotIndex) {
  if (state.mode === 'king') {
    return squad.factionId === state.playerFactionId;
  }
  const protagId = state.protagonist.generalId;
  const protag = state.generals[protagId];
  if (!protag || protag.squadId !== squad.id) return false;

  const rank = getProtagonistRankInfo(state);
  if (rank.canManageFaction) return true;
  if (generalId === protagId) return true;
  // Rank 1 (小隊長) can edit up to 3 generals; Rank 2 (部隊長) up to 5
  return slotIndex < rank.maxControllableGenerals;
}

export function canModifySquadRoster(state, squad) {
  if (state.mode === 'king') return squad.factionId === state.playerFactionId;
  const protag = state.generals[state.protagonist.generalId];
  if (!protag || protag.squadId !== squad.id) return false;
  return getProtagonistRankInfo(state).maxControllableGenerals > 1;
}

export function tryChangeGeneralTroop(state, squadId, generalId, newTroopId) {
  const squad = state.squads[squadId];
  const gen = state.generals[generalId];
  const newTroop = TROOP_TYPES[newTroopId];
  if (!squad || !gen || !newTroop) {
    return { ok: false, error: '対象の部隊・武将・兵種が見つかりません。' };
  }
  const slotIdx = squad.generalIds.indexOf(generalId);
  if (slotIdx === -1) return { ok: false, error: '武将はこの部隊に所属していません。' };
  if (!canEditGeneralInSquad(state, squad, generalId, slotIdx)) {
    return { ok: false, error: '現在の階級ではこの武将の兵種を変更できません。' };
  }

  const oldTroop = TROOP_TYPES[gen.troopType] || TROOP_TYPES.spear;
  const cap = getSquadCostCap(state, squad);
  const currentCost = getSquadCurrentCost(state, squad);
  const projectedCost = currentCost - oldTroop.cost + newTroop.cost;

  if (projectedCost > cap) {
    return {
      ok: false,
      error: `コスト上限超過のため変更できません（必要 ${projectedCost} / 上限 ${cap}）`,
    };
  }

  // Adjust soldier count proportionally / cap at newTroop.maxCount (e.g. dragon <= 2)
  const ratio = oldTroop.maxCount > 0 ? gen.soldiers / oldTroop.maxCount : 1;
  gen.troopType = newTroopId;
  gen.soldiers = Math.max(1, Math.min(newTroop.maxCount, Math.round(ratio * newTroop.maxCount)));

  return {
    ok: true,
    cost: projectedCost,
    cap,
    matchedPreferred: gen.troopType === gen.preferredTroop,
  };
}

export function tryRemoveGeneralFromSquad(state, squadId, generalId) {
  const squad = state.squads[squadId];
  const gen = state.generals[generalId];
  if (!squad || !gen) return { ok: false, error: '対象が見つかりません。' };
  if (!canModifySquadRoster(state, squad)) {
    return { ok: false, error: '現在の階級では武将の出し入れができません。' };
  }
  if (state.mode === 'protagonist' && generalId === state.protagonist.generalId) {
    return { ok: false, error: '主人公自身は自分の部隊から外せません。' };
  }
  if (squad.generalIds.length <= 1) {
    return { ok: false, error: '部隊には最低1名の武将が必要です。' };
  }
  squad.generalIds = squad.generalIds.filter((id) => id !== generalId);
  gen.squadId = null;
  return { ok: true };
}

export function tryAddGeneralToSquad(state, squadId, generalId) {
  const squad = state.squads[squadId];
  const gen = state.generals[generalId];
  if (!squad || !gen) return { ok: false, error: '対象が見つかりません。' };
  if (!canModifySquadRoster(state, squad)) {
    return { ok: false, error: '現在の階級では武将を追加できません。' };
  }
  if (gen.factionId !== squad.factionId || gen.status !== 'alive') {
    return { ok: false, error: '自勢力の健在な待機武将のみ追加できます。' };
  }
  if (squad.generalIds.length >= TUNING.battle.maxGeneralsPerSquad) {
    return { ok: false, error: `部隊は最大${TUNING.battle.maxGeneralsPerSquad}名までです。` };
  }
  const rank = getProtagonistRankInfo(state);
  if (state.mode === 'protagonist' && squad.generalIds.length >= rank.maxControllableGenerals) {
    return { ok: false, error: `現在の階級(${rank.name})ではこれ以上配下を増やせません。` };
  }

  const tr = TROOP_TYPES[gen.troopType] || TROOP_TYPES.spear;
  const currentCost = getSquadCurrentCost(state, squad);
  // Adding a general can also raise cap if they have high leadership/charm
  squad.generalIds.push(generalId);
  const newCap = getSquadCostCap(state, squad);
  const newCost = currentCost + tr.cost;
  if (newCost > newCap) {
    squad.generalIds.pop();
    return {
      ok: false,
      error: `コスト上限超過のため追加できません（必要 ${newCost} / 上限 ${newCap}）`,
    };
  }
  gen.squadId = squad.id;
  return { ok: true, cost: newCost, cap: newCap };
}
