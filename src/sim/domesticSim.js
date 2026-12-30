// ============================================================================
// Rough Stone - Domestic Affairs & Economy Logic (Pure Logic)
// Strict separation of Personal Gold/Items vs Faction Treasury.
// Handles periodic base income, troop replenishment, item purchase/distribution,
// and wandering general recruitment with rank/king scope rules.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { TROOP_TYPES, ITEMS, EQUIPMENT_CATALOG } from '../data/worldData.js';
import { getProtagonistRankInfo, pushLog } from '../core/state.js';
import { syncGeneralDerivedStats } from '../core/stats.js';

export function getFactionIncomePerCycle(state, factionId) {
  let sum = 0;
  for (const b of Object.values(state.bases)) {
    if (b.owner === factionId) sum += b.income;
  }
  return sum;
}

export function getDailyPersonalSalary(state) {
  const rankIdx = Math.max(0, Math.min(3, state.protagonist.rank));
  return TUNING.domestic.personalDailySalaryByRank[rankIdx] || 18;
}

export function processDailySalary(state) {
  const salary = getDailyPersonalSalary(state);
  state.protagonist.personalGold += salary;
  pushLog(state, `【給料】日次俸禄（個人金） +${salary}G → ${state.protagonist.personalGold}G`, 'good');
  return salary;
}

export function processPeriodicIncome(state) {
  // Personal salary accrues every in-game day (strictly separated from faction treasury)
  const salaryPaid = processDailySalary(state);

  if (state.day % TUNING.field.incomeIntervalDays !== 0) {
    return { salaryPaid, factionIncomePaid: 0 };
  }

  for (const fac of Object.values(state.factions)) {
    const income = getFactionIncomePerCycle(state, fac.id);
    if (income > 0) {
      fac.treasury += income;
    }
  }

  const myIncome = getFactionIncomePerCycle(state, state.playerFactionId);
  pushLog(
    state,
    `【勢力定期収入】拠点税収（勢力資金） +${myIncome}G`,
    'good'
  );
  return { salaryPaid, factionIncomePaid: myIncome };
}

export function isAtAlliedBase(state) {
  if (state.mode === 'king') {
    return Object.values(state.bases).some((b) => b.owner === state.playerFactionId);
  }
  const sq = state.squads[state.selectedSquadId];
  if (!sq || !sq.stationedBaseId) return false;
  const base = state.bases[sq.stationedBaseId];
  return Boolean(base && base.owner === state.playerFactionId);
}

export function getReplenishableGenerals(state) {
  const rank = getProtagonistRankInfo(state);
  if (state.mode === 'king' || rank.canManageFaction) {
    return Object.values(state.generals).filter(
      (g) => g.factionId === state.playerFactionId && g.status === 'alive'
    );
  }
  const protag = state.generals[state.protagonist.generalId];
  if (!protag || !protag.squadId) return [];
  const sq = state.squads[protag.squadId];
  if (!sq) return [protag];
  const allowedIds = sq.generalIds.slice(0, rank.maxControllableGenerals);
  if (!allowedIds.includes(protag.id)) allowedIds.unshift(protag.id);
  return allowedIds
    .map((id) => state.generals[id])
    .filter((g) => g && g.status === 'alive');
}

export function getDistributionTargets(state) {
  const rank = getProtagonistRankInfo(state);
  if (!rank.canDistributeToSquad) return [];
  if (state.mode === 'king' || rank.canManageFaction) {
    return Object.values(state.generals).filter(
      (g) => g.factionId === state.playerFactionId && !g.isProtagonist && g.status !== 'dead'
    );
  }
  const protag = state.generals[state.protagonist.generalId];
  const sq = protag?.squadId ? state.squads[protag.squadId] : null;
  if (!sq) return [];
  return sq.generalIds
    .filter((id) => id !== protag.id)
    .map((id) => state.generals[id])
    .filter((g) => g && g.status !== 'dead');
}

export function getReplenishCost(general) {
  const tr = TROOP_TYPES[general.troopType] || TROOP_TYPES.spear;
  const missing = Math.max(0, tr.maxCount - general.soldiers);
  if (missing <= 0) return { missing: 0, totalCost: 0, unitCost: 0 };
  const unitCost = tr.isDragon
    ? TUNING.domestic.replenishCostPerDragon
    : TUNING.domestic.replenishCostPerSoldier;
  return { missing, unitCost, totalCost: missing * unitCost };
}

export function tryReplenishGeneral(state, generalId) {
  if (!isAtAlliedBase(state)) {
    return { ok: false, error: '兵の補充は味方拠点に滞在中のみ実行できます。' };
  }
  const allowed = getReplenishableGenerals(state);
  const gen = allowed.find((g) => g.id === generalId);
  if (!gen) return { ok: false, error: '現在の階級ではこの武将の兵を補充できません。' };

  const { missing, totalCost } = getReplenishCost(gen);
  if (missing <= 0) return { ok: false, error: `${gen.name} の兵はすでに満員です。` };

  const useFactionFund = state.mode === 'king';
  const wallet = useFactionFund ? state.factions[state.playerFactionId].treasury : state.protagonist.personalGold;

  if (wallet < totalCost) {
    return {
      ok: false,
      error: `${useFactionFund ? '勢力資金' : '個人金'}が不足しています（必要 ${totalCost}G / 所持 ${wallet}G）`,
    };
  }

  if (useFactionFund) {
    state.factions[state.playerFactionId].treasury -= totalCost;
  } else {
    state.protagonist.personalGold -= totalCost;
  }

  const tr = TROOP_TYPES[gen.troopType] || TROOP_TYPES.spear;
  gen.soldiers = tr.maxCount;
  pushLog(
    state,
    `【補充】${gen.name} の${tr.name}を満員(${tr.maxCount}体)まで補充（${useFactionFund ? '勢力' : '個人'} -${totalCost}G）`,
    'good'
  );
  return { ok: true, spent: totalCost, source: useFactionFund ? 'faction' : 'personal' };
}

export function tryBuyItem(state, itemId) {
  const item = ITEMS[itemId];
  if (!item) return { ok: false, error: '不明な所持品です。' };
  const useFactionFund = state.mode === 'king';
  const wallet = useFactionFund ? state.factions[state.playerFactionId].treasury : state.protagonist.personalGold;
  if (wallet < item.price) {
    return { ok: false, error: `${useFactionFund ? '勢力資金' : '個人金'}が不足しています（必要 ${item.price}G）` };
  }
  if (useFactionFund) {
    state.factions[state.playerFactionId].treasury -= item.price;
  } else {
    state.protagonist.personalGold -= item.price;
  }
  state.protagonist.personalItems[itemId] = (state.protagonist.personalItems[itemId] || 0) + 1;
  return { ok: true, item };
}

export function tryUseMedicineOnSelf(state) {
  const protag = state.generals[state.protagonist.generalId];
  if (!protag) return { ok: false, error: '主人公が見つかりません。' };
  if ((state.protagonist.personalItems.medicine || 0) <= 0) {
    return { ok: false, error: '傷薬を所持していません。' };
  }
  if (protag.status === 'alive' && protag.hp >= protag.maxHp) {
    return { ok: false, error: '主人公はすでに全快しています。' };
  }
  state.protagonist.personalItems.medicine -= 1;
  if (protag.status === 'injured') {
    protag.status = 'alive';
    protag.injuryDays = 0;
  }
  protag.hp = protag.maxHp;
  pushLog(state, '【所持品】主人公が傷薬を使用し全快した。', 'good');
  return { ok: true };
}

export function tryDistributeItem(state, targetGeneralId, itemId) {
  const targets = getDistributionTargets(state);
  const target = targets.find((g) => g.id === targetGeneralId);
  if (!target) {
    return { ok: false, error: '現在の階級ではこの武将へ配布できません（小隊長以上で部下へ配布可）。' };
  }
  const item = ITEMS[itemId];
  if (!item || (state.protagonist.personalItems[itemId] || 0) <= 0) {
    return { ok: false, error: `${item ? item.name : '所持品'}の在庫がありません。` };
  }
  state.protagonist.personalItems[itemId] -= 1;
  const gain = item.loyaltyBonus || TUNING.domestic.giftLoyaltyGain;
  target.loyalty = Math.min(100, target.loyalty + gain);
  if (itemId === 'medicine' && target.status === 'injured') {
    target.status = 'alive';
    target.injuryDays = 0;
    target.hp = target.maxHp;
  }
  pushLog(state, `【配布】${target.name} へ「${item.name}」を配布（忠誠 +${gain} → ${target.loyalty}）`, 'good');
  return { ok: true, gain, newLoyalty: target.loyalty };
}

export function tryDistributeGold(state, targetGeneralId) {
  const targets = getDistributionTargets(state);
  const target = targets.find((g) => g.id === targetGeneralId);
  if (!target) {
    return { ok: false, error: '現在の階級ではこの武将へ金貨を配れません。' };
  }
  const amount = TUNING.domestic.goldGiftAmount;
  const useFactionFund = state.mode === 'king';
  const wallet = useFactionFund ? state.factions[state.playerFactionId].treasury : state.protagonist.personalGold;
  if (wallet < amount) {
    return { ok: false, error: `${useFactionFund ? '勢力資金' : '個人金'}が不足しています（必要 ${amount}G）` };
  }
  if (useFactionFund) state.factions[state.playerFactionId].treasury -= amount;
  else state.protagonist.personalGold -= amount;

  const gain = TUNING.domestic.goldGiftLoyaltyGain;
  target.loyalty = Math.min(100, target.loyalty + gain);
  pushLog(
    state,
    `【恩賞】${target.name} へ ${amount}G を支給（忠誠 +${gain} → ${target.loyalty}）`,
    'good'
  );
  return { ok: true, gain, newLoyalty: target.loyalty };
}

export function canRecruitWanderer(state) {
  if (state.mode === 'king') return true;
  return state.protagonist.rank >= 2; // 部隊長以上で在野武将を登用可能
}

export function tryRecruitGeneral(state, generalId) {
  if (!canRecruitWanderer(state)) {
    return { ok: false, error: '在野武将の登用は部隊長以上、または君主モードで実行できます。' };
  }
  const gen = state.generals[generalId];
  if (!gen || gen.factionId !== null) {
    return { ok: false, error: '対象の在野武将が見つかりません。' };
  }
  const cost = TUNING.domestic.recruitBaseCost;
  const useFactionFund = state.mode === 'king';
  const wallet = useFactionFund ? state.factions[state.playerFactionId].treasury : state.protagonist.personalGold;
  if (wallet < cost) {
    return { ok: false, error: `${useFactionFund ? '勢力資金' : '個人金'}が不足しています（必要 ${cost}G）` };
  }

  if (useFactionFund) state.factions[state.playerFactionId].treasury -= cost;
  else state.protagonist.personalGold -= cost;

  gen.factionId = state.playerFactionId;
  gen.loyalty = 70;
  gen.status = 'alive';
  pushLog(state, `【登用】在野武将 ${gen.name} を${state.factions[state.playerFactionId].name}へ登用！（編成画面から編入可能）`, 'good');
  return { ok: true, general: gen };
}

// ----------------------------------------------------------------------------
// MOBA Free-Slot Equipment (Buy at Allied Base, Equip/Unequip, Rank Distribution)
// ----------------------------------------------------------------------------
export function getEquipManageableGenerals(state) {
  const protag = state.generals[state.protagonist.generalId];
  const distTargets = getDistributionTargets(state);
  const list = [];
  if (protag && protag.status !== 'dead') list.push(protag);
  for (const g of distTargets) {
    if (!list.some((x) => x.id === g.id)) list.push(g);
  }
  return list;
}

export function canManageGeneralEquipment(state, generalId) {
  return getEquipManageableGenerals(state).some((g) => g.id === generalId);
}

export function tryBuyEquipment(state, equipId) {
  if (!isAtAlliedBase(state)) {
    return { ok: false, error: '装備の購入は味方拠点に滞在中のみ実行できます（戦闘中・野外は不可）。' };
  }
  const eq = EQUIPMENT_CATALOG[equipId];
  if (!eq) return { ok: false, error: '不明な装備アイテムです。' };
  const useFactionFund = state.mode === 'king';
  const wallet = useFactionFund ? state.factions[state.playerFactionId].treasury : state.protagonist.personalGold;
  if (wallet < eq.price) {
    return { ok: false, error: `${useFactionFund ? '勢力資金' : '個人金'}が不足しています（必要 ${eq.price}G / 所持 ${wallet}G）` };
  }
  if (useFactionFund) {
    state.factions[state.playerFactionId].treasury -= eq.price;
  } else {
    state.protagonist.personalGold -= eq.price;
  }
  if (!Array.isArray(state.protagonist.equipmentBag)) state.protagonist.equipmentBag = [];
  state.protagonist.equipmentBag.push(eq.id);
  pushLog(state, `【装備購入】「${eq.name}」を購入（${useFactionFund ? '勢力' : '個人'} -${eq.price}G）`, 'good');
  return { ok: true, equipment: eq };
}

/**
 * RS-0003 Req 3: Buy and immediately equip if target general has an open slot.
 * If slots are full and replaceSlotIndex is omitted, returns { ok: false, needsReplace: true }
 * without charging gold so the UI can prompt the player to pick a slot to replace.
 */
export function tryBuyAndEquipEquipment(state, equipId, targetGeneralId = null, replaceSlotIndex = null) {
  if (!isAtAlliedBase(state)) {
    return { ok: false, error: '装備の購入は味方拠点に滞在中のみ実行できます（戦闘中・野外は不可）。' };
  }
  const eq = EQUIPMENT_CATALOG[equipId];
  if (!eq) return { ok: false, error: '不明な装備アイテムです。' };

  const targetId = targetGeneralId || state.protagonist.generalId;
  if (!canManageGeneralEquipment(state, targetId)) {
    return { ok: false, error: '現在の階級ではこの武将の装備を購入・装着できません。' };
  }
  const gen = state.generals[targetId];
  if (!gen) return { ok: false, error: '対象の武将が見つかりません。' };

  const useFactionFund = state.mode === 'king';
  const wallet = useFactionFund ? state.factions[state.playerFactionId].treasury : state.protagonist.personalGold;
  if (wallet < eq.price) {
    return { ok: false, error: `${useFactionFund ? '勢力資金' : '個人金'}が不足しています（必要 ${eq.price}G / 所持 ${wallet}G）` };
  }

  if (!Array.isArray(gen.equipment)) gen.equipment = [];
  const maxSlots = TUNING.domestic.equipmentMaxSlots || 4;

  // Slots full -> ask UI for replacement slot choice before charging gold
  if (gen.equipment.length >= maxSlots) {
    if (replaceSlotIndex === null || replaceSlotIndex === undefined) {
      return {
        ok: false,
        needsReplace: true,
        equipment: eq,
        general: gen,
        currentSlots: [...gen.equipment],
      };
    }
    if (!Number.isInteger(replaceSlotIndex) || replaceSlotIndex < 0 || replaceSlotIndex >= gen.equipment.length) {
      return { ok: false, error: '入れ替え先のスロットが不正です。' };
    }
    if (useFactionFund) {
      state.factions[state.playerFactionId].treasury -= eq.price;
    } else {
      state.protagonist.personalGold -= eq.price;
    }
    const oldId = gen.equipment[replaceSlotIndex];
    const oldEq = EQUIPMENT_CATALOG[oldId] || null;
    if (!Array.isArray(state.protagonist.equipmentBag)) state.protagonist.equipmentBag = [];
    state.protagonist.equipmentBag.push(oldId);
    gen.equipment[replaceSlotIndex] = eq.id;
    syncGeneralDerivedStats(gen, { keepHpRatio: true });

    let loyaltyGain = 0;
    if (!gen.isProtagonist) {
      loyaltyGain = TUNING.domestic.equipmentDistributeLoyaltyGain || 6;
      gen.loyalty = Math.min(100, (gen.loyalty ?? 60) + loyaltyGain);
    }
    pushLog(
      state,
      `【装備購入・入替】${gen.name} の「${oldEq?.name || oldId}」と入れ替えて「${eq.name}」を購入・装備（${useFactionFund ? '勢力' : '個人'} -${eq.price}G${loyaltyGain ? ` / 忠誠+${loyaltyGain}` : ''}）`,
      'good'
    );
    return {
      ok: true,
      equippedImmediately: true,
      replaced: true,
      replacedSlotIndex: replaceSlotIndex,
      replacedEquipment: oldEq,
      equipment: eq,
      general: gen,
      loyaltyGain,
    };
  }

  // Open slot available -> purchase and immediately equip!
  if (useFactionFund) {
    state.factions[state.playerFactionId].treasury -= eq.price;
  } else {
    state.protagonist.personalGold -= eq.price;
  }
  gen.equipment.push(eq.id);
  syncGeneralDerivedStats(gen, { keepHpRatio: true });

  let loyaltyGain = 0;
  if (!gen.isProtagonist) {
    loyaltyGain = TUNING.domestic.equipmentDistributeLoyaltyGain || 6;
    gen.loyalty = Math.min(100, (gen.loyalty ?? 60) + loyaltyGain);
    pushLog(
      state,
      `【装備購入・即配布】「${eq.name}」を購入し ${gen.name} へ即装備（${useFactionFund ? '勢力' : '個人'} -${eq.price}G / 忠誠+${loyaltyGain} → ${gen.loyalty}）`,
      'good'
    );
  } else {
    pushLog(
      state,
      `【装備購入・即装備】「${eq.name}」を購入し ${gen.name} へ即装備（${useFactionFund ? '勢力' : '個人'} -${eq.price}G）`,
      'good'
    );
  }
  return {
    ok: true,
    equippedImmediately: true,
    replaced: false,
    equipment: eq,
    general: gen,
    loyaltyGain,
  };
}

export function tryEquipFromBag(state, generalId, equipId) {
  if (!isAtAlliedBase(state)) {
    return { ok: false, error: '装備の付け替え・配布は味方拠点に滞在中のみ実行できます。' };
  }
  if (!canManageGeneralEquipment(state, generalId)) {
    return { ok: false, error: '現在の階級ではこの武将へ装備を配布できません（小隊長以上で部下へ配布可）。' };
  }
  const gen = state.generals[generalId];
  const eq = EQUIPMENT_CATALOG[equipId];
  if (!gen || !eq) return { ok: false, error: '対象の武将または装備が見つかりません。' };

  const bag = state.protagonist.equipmentBag || [];
  const bagIdx = bag.indexOf(equipId);
  if (bagIdx === -1) return { ok: false, error: `「${eq.name}」を所持していません。` };

  if (!Array.isArray(gen.equipment)) gen.equipment = [];
  const maxSlots = TUNING.domestic.equipmentMaxSlots || 4;
  if (gen.equipment.length >= maxSlots) {
    return { ok: false, error: `${gen.name} の装備枠が満杯です（最大${maxSlots}枠）。先に外してください。` };
  }

  bag.splice(bagIdx, 1);
  gen.equipment.push(eq.id);
  syncGeneralDerivedStats(gen, { keepHpRatio: true });

  let loyaltyGain = 0;
  if (!gen.isProtagonist) {
    loyaltyGain = TUNING.domestic.equipmentDistributeLoyaltyGain || 6;
    gen.loyalty = Math.min(100, (gen.loyalty ?? 60) + loyaltyGain);
    pushLog(state, `【装備配布】${gen.name} へ「${eq.name}」を配布装備（忠誠+${loyaltyGain} → ${gen.loyalty}）`, 'good');
  } else {
    pushLog(state, `【装備変更】${gen.name} に「${eq.name}」を装備した。`, 'good');
  }
  return { ok: true, equipment: eq, general: gen, loyaltyGain };
}

export function tryUnequipToBag(state, generalId, slotIndex) {
  if (!isAtAlliedBase(state)) {
    return { ok: false, error: '装備の取り外しは味方拠点に滞在中のみ実行できます。' };
  }
  if (!canManageGeneralEquipment(state, generalId)) {
    return { ok: false, error: '現在の階級ではこの武将の装備を変更できません。' };
  }
  const gen = state.generals[generalId];
  if (!gen || !Array.isArray(gen.equipment) || slotIndex < 0 || slotIndex >= gen.equipment.length) {
    return { ok: false, error: '対象のスロットに装備がありません。' };
  }
  const [removedId] = gen.equipment.splice(slotIndex, 1);
  if (!Array.isArray(state.protagonist.equipmentBag)) state.protagonist.equipmentBag = [];
  state.protagonist.equipmentBag.push(removedId);
  syncGeneralDerivedStats(gen, { keepHpRatio: true });
  const eq = EQUIPMENT_CATALOG[removedId];
  pushLog(state, `【装備解除】${gen.name} から「${eq?.name || removedId}」を外した。`, 'info');
  return { ok: true, equipment: eq, general: gen };
}
