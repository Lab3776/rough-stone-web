// ============================================================================
// Rough Stone - 5-Stat Model, Growth Rates & Derived Combat Stats (Pure Logic)
// 5 Core Stats: 武力(might) / 統率(leadership) / 知力(intelligence) / 魅力(charm) / 体力(vitality)
// Personality/Status kept separate: 好戦性(aggression) / 忠誠(loyalty)
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { EQUIPMENT_CATALOG } from '../data/worldData.js';

export const STAT_KEYS = ['might', 'leadership', 'intelligence', 'charm', 'vitality'];

export const STAT_META = {
  might: { key: 'might', name: '武力', short: '武', color: '#ff8a6b', desc: '武将の攻撃力・物理スキル威力' },
  leadership: { key: 'leadership', name: '統率', short: '統', color: '#69bfff', desc: '指揮兵の攻防HP・部隊コスト上限・防御力' },
  intelligence: { key: 'intelligence', name: '知力', short: '知', color: '#c59bff', desc: '魔法/スキル威力・作戦遵守・撤退判断' },
  charm: { key: 'charm', name: '魅力', short: '魅', color: '#ffe07d', desc: '回復/支援効果・部隊コスト上限・忠誠維持' },
  vitality: { key: 'vitality', name: '体力', short: '体', color: '#7ef3b0', desc: '武将の最大HP・物理耐久力' },
};

export function getGrowthGrade(ratePct) {
  const r = Number(ratePct) || 0;
  if (r >= 75) return { grade: 'S', color: '#ffe066' };
  if (r >= 60) return { grade: 'A', color: '#7ef3b0' };
  if (r >= 45) return { grade: 'B', color: '#74c6ff' };
  if (r >= 30) return { grade: 'C', color: '#c4cede' };
  return { grade: 'D', color: '#8a99b3' };
}

export function formatGrowthSummary(growthRates) {
  const gr = growthRates || {};
  return STAT_KEYS.map((k) => {
    const rate = gr[k] ?? 50;
    const { grade, color } = getGrowthGrade(rate);
    return {
      key: k,
      short: STAT_META[k].short,
      name: STAT_META[k].name,
      rate,
      grade,
      color,
    };
  });
}

/**
 * Sums stat bonuses and special passives from all equipped MOBA free-slot items.
 */
export function getEquipmentBonuses(general) {
  const stats = { might: 0, leadership: 0, intelligence: 0, charm: 0, vitality: 0 };
  const passives = {
    lifesteal: 0,
    thorns: 0,
    troopAuraAtk: 0,
    moveSpeedPct: 0,
    cdrPct: 0,
    critChance: 0,
    critMult: 1.0,
    emergencyShieldRatio: 0,
    dmgReducePct: 0,
  };
  for (const eqId of general?.equipment || []) {
    const eq = EQUIPMENT_CATALOG[eqId];
    if (!eq) continue;
    for (const k of STAT_KEYS) {
      if (eq.stats?.[k]) stats[k] += eq.stats[k];
    }
    const p = eq.passive || {};
    if (p.lifesteal) passives.lifesteal += p.lifesteal;
    if (p.thorns) passives.thorns += p.thorns;
    if (p.troopAuraAtk) passives.troopAuraAtk += p.troopAuraAtk;
    if (p.moveSpeedPct) passives.moveSpeedPct += p.moveSpeedPct;
    if (p.cdrPct) passives.cdrPct = Math.min(0.45, passives.cdrPct + p.cdrPct);
    if (p.critChance) {
      passives.critChance = Math.min(0.75, passives.critChance + p.critChance);
      passives.critMult = Math.max(passives.critMult, p.critMult || 1.5);
    }
    if (p.emergencyShieldRatio) {
      passives.emergencyShieldRatio = Math.max(passives.emergencyShieldRatio, p.emergencyShieldRatio);
    }
    if (p.dmgReducePct) {
      passives.dmgReducePct = Math.min(0.4, passives.dmgReducePct + p.dmgReducePct);
    }
  }
  return { stats, passives };
}

export function getEffectiveGeneralStats(general) {
  const eq = getEquipmentBonuses(general);
  return {
    might: Math.max(1, (Number(general?.might) || 30) + eq.stats.might),
    leadership: Math.max(1, (Number(general?.leadership) || 30) + eq.stats.leadership),
    intelligence: Math.max(1, (Number(general?.intelligence) || 30) + eq.stats.intelligence),
    charm: Math.max(1, (Number(general?.charm) || 30) + eq.stats.charm),
    vitality: Math.max(1, (Number(general?.vitality) || 30) + eq.stats.vitality),
    eqStats: eq.stats,
    passives: eq.passives,
  };
}

/**
 * Computes derived combat stats (maxHp, atk, def, magicAtk) from the 5 core stats
 * plus any equipped MOBA item bonuses.
 */
export function computeGeneralDerivedStats(general) {
  const f = TUNING.stats;
  const eff = getEffectiveGeneralStats(general);

  const maxHp = Math.round(f.baseHp + eff.vitality * f.hpPerVitality + eff.might * f.hpPerMight);
  const atk = Math.round(f.baseAtk + eff.might * f.atkPerMight + eff.intelligence * f.atkPerInt);
  const def = Math.round(f.baseDef + eff.vitality * f.defPerVitality + eff.leadership * f.defPerLeadership);
  const magicAtk = Math.round(f.baseAtk + eff.intelligence * f.magicAtkPerInt + eff.charm * f.magicAtkPerCharm);

  return { maxHp, atk, def, magicAtk, passives: eff.passives, eqStats: eff.eqStats };
}

/**
 * Computes soldier HP/ATK/DEF driven by the commanding general's effective stats (primarily leadership),
 * completely independent of general.level (no per-soldier XP).
 */
export function computeSoldierStatsForGeneral(general, troopDef) {
  const s = TUNING.stats.soldierScaling;
  const eff = getEffectiveGeneralStats(general);
  const lead = eff.leadership;
  const might = eff.might;
  const charm = eff.charm;
  const vit = eff.vitality;
  const intel = eff.intelligence;

  const isMagicTroop = troopDef?.damageType === 'magic' || troopDef?.id === 'mage';
  const hpMult = s.baseScale + lead * s.hpLeadershipFactor + charm * s.hpCharmFactor;
  const atkMult =
    (s.baseScale +
      lead * s.atkLeadershipFactor +
      (isMagicTroop ? intel * s.atkIntFactorForMagic : might * s.atkMightFactor)) *
    (1 + (eff.passives.troopAuraAtk || 0));
  const defMult = s.baseScale + lead * s.defLeadershipFactor + vit * s.defVitalityFactor;

  const prefAtk =
    general && troopDef && general.troopType === general.preferredTroop
      ? TUNING.battle.preferredTroopAtkBonus
      : 1.0;
  const prefDef =
    general && troopDef && general.troopType === general.preferredTroop
      ? TUNING.battle.preferredTroopDefBonus
      : 1.0;

  return {
    hp: Math.max(12, Math.round((troopDef?.hp || 60) * hpMult)),
    atk: Math.max(4, Math.round((troopDef?.atk || 12) * atkMult * prefAtk)),
    def: Math.max(2, Math.round((troopDef?.def || 8) * defMult * prefDef)),
    hpMult,
    atkMult,
    defMult,
  };
}

/**
 * Synchronizes a general's derived stats (maxHp, atk, def) from its 5 core stats.
 */
export function syncGeneralDerivedStats(general, { keepHpRatio = false, fullHeal = false } = {}) {
  const prevMax = general.maxHp || general.hp || 1;
  const prevRatio = prevMax > 0 ? Math.max(0, Math.min(1, (general.hp ?? prevMax) / prevMax)) : 1;
  const derived = computeGeneralDerivedStats(general);
  general.maxHp = derived.maxHp;
  general.atk = derived.atk;
  general.def = derived.def;
  general.magicAtk = derived.magicAtk;

  if (fullHeal) {
    general.hp = derived.maxHp;
  } else if (keepHpRatio) {
    general.hp = Math.max(1, Math.min(derived.maxHp, Math.round(derived.maxHp * prevRatio)));
  } else {
    general.hp = Math.max(0, Math.min(derived.maxHp, general.hp ?? derived.maxHp));
  }
  return general;
}

/**
 * Fire Emblem-style growth rate roll for each of the 5 core stats.
 * Guarantees at least 1 stat gain per level-up (falls back to highest growth rate stat).
 */
export function rollLevelUpGains(general, rng = Math.random) {
  const gr = general.growthRates || {};
  const step = TUNING.growth.feRollStatGain || 1;
  const gains = { might: 0, leadership: 0, intelligence: 0, charm: 0, vitality: 0 };
  let total = 0;

  for (const k of STAT_KEYS) {
    const rate = Math.max(0, Math.min(100, Number(gr[k] ?? 50)));
    if (rng() * 100 < rate) {
      gains[k] += step;
      total += step;
    }
  }

  if (total === 0) {
    // Never allow a completely blank level-up; boost highest growth-rate stat
    let bestKey = STAT_KEYS[0];
    let bestRate = -1;
    for (const k of STAT_KEYS) {
      const r = Number(gr[k] ?? 50);
      if (r > bestRate) {
        bestRate = r;
        bestKey = k;
      }
    }
    gains[bestKey] += step;
  }

  return gains;
}

/**
 * Picks an AI general's +1 bonus stat point based on its growth tendencies.
 */
export function pickAiStatAllocation(general, rng = Math.random) {
  const gr = general.growthRates || {};
  const ranked = [...STAT_KEYS].sort((a, b) => (gr[b] ?? 50) - (gr[a] ?? 50));
  // 70% highest growth stat, 30% second-highest growth stat for natural variety
  return rng() < 0.7 ? ranked[0] : ranked[1];
}

/**
 * Performs a single level-up on any general-like object (state general OR live battle general unit).
 */
export function applyGeneralLevelUp(target, { isProtagonist = false, rng = Math.random } = {}) {
  const maxVal = TUNING.stats.maxStatValue || 150;
  const prevMaxHp = target.maxHp || 1;

  target.level = (target.level || 1) + 1;
  target.nextXp = Math.round((target.nextXp || TUNING.growth.xpBaseToLevel) * TUNING.growth.xpLevelScale);

  const gains = rollLevelUpGains(target, rng);
  for (const k of STAT_KEYS) {
    if (gains[k] > 0) {
      target[k] = Math.min(maxVal, (target[k] || 30) + gains[k]);
    }
  }

  let aiAllocatedStat = null;
  if (isProtagonist) {
    target.unspentStatPoints = (target.unspentStatPoints || 0) + 1;
  } else {
    aiAllocatedStat = pickAiStatAllocation(target, rng);
    const bonus = TUNING.growth.manualStatPointGain || 1;
    target[aiAllocatedStat] = Math.min(maxVal, (target[aiAllocatedStat] || 30) + bonus);
    gains[aiAllocatedStat] += bonus;
  }

  const derived = computeGeneralDerivedStats(target);
  const maxHpDelta = Math.max(0, derived.maxHp - prevMaxHp);
  target.maxHp = derived.maxHp;
  target.atk = derived.atk;
  target.def = derived.def;
  target.magicAtk = derived.magicAtk;

  if (target.hp > 0) {
    const heal = maxHpDelta + Math.round(derived.maxHp * (TUNING.growth.levelUpHealRatio || 0.16));
    target.hp = Math.min(derived.maxHp, target.hp + heal);
  }

  return {
    level: target.level,
    gains,
    aiAllocatedStat,
    unspentStatPoints: target.unspentStatPoints || 0,
    maxHpDelta,
  };
}

/**
 * Spends 1 unspent stat allocation point on the chosen core stat.
 */
export function applyManualStatAllocation(target, statKey) {
  if (!target || !STAT_KEYS.includes(statKey)) {
    return { ok: false, error: '不正な能力項目です。' };
  }
  if ((target.unspentStatPoints || 0) <= 0) {
    return { ok: false, error: '未割り振りポイントがありません。' };
  }
  const maxVal = TUNING.stats.maxStatValue || 150;
  const gain = TUNING.growth.manualStatPointGain || 1;
  const prevMaxHp = target.maxHp || 1;

  target[statKey] = Math.min(maxVal, (target[statKey] || 30) + gain);
  target.unspentStatPoints -= 1;

  const derived = computeGeneralDerivedStats(target);
  const maxHpDelta = Math.max(0, derived.maxHp - prevMaxHp);
  target.maxHp = derived.maxHp;
  target.atk = derived.atk;
  target.def = derived.def;
  target.magicAtk = derived.magicAtk;

  if (target.hp > 0 && maxHpDelta > 0) {
    target.hp = Math.min(derived.maxHp, target.hp + maxHpDelta);
  }

  return {
    ok: true,
    statKey,
    statName: STAT_META[statKey].name,
    gain,
    newValue: target[statKey],
    remainingPoints: target.unspentStatPoints,
    maxHpDelta,
  };
}

export function formatGainsText(gains) {
  return STAT_KEYS.filter((k) => (gains?.[k] || 0) > 0)
    .map((k) => `${STAT_META[k].short}+${gains[k]}`)
    .join(' ');
}
