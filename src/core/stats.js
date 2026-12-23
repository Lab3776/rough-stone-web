// ============================================================================
// Rough Stone - 5-Stat Model, Growth Rates & Derived Combat Stats (Pure Logic)
// 5 Core Stats: 武力(might) / 統率(leadership) / 知力(intelligence) / 魅力(charm) / 体力(vitality)
// Personality/Status kept separate: 好戦性(aggression) / 忠誠(loyalty)
// ============================================================================

import { TUNING } from '../config/tuning.js';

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
 * Computes derived combat stats (maxHp, atk, def, magicAtk) from the 5 core stats
 * plus any equipped item bonuses (wired in Req 5).
 */
export function computeGeneralDerivedStats(general) {
  const f = TUNING.stats;
  const might = Math.max(1, Number(general.might) || 30);
  const leadership = Math.max(1, Number(general.leadership) || 30);
  const intelligence = Math.max(1, Number(general.intelligence) || 30);
  const charm = Math.max(1, Number(general.charm) || 30);
  const vitality = Math.max(1, Number(general.vitality) || 30);

  const maxHp = Math.round(f.baseHp + vitality * f.hpPerVitality + might * f.hpPerMight);
  const atk = Math.round(f.baseAtk + might * f.atkPerMight + intelligence * f.atkPerInt);
  const def = Math.round(f.baseDef + vitality * f.defPerVitality + leadership * f.defPerLeadership);
  const magicAtk = Math.round(f.baseAtk + intelligence * f.magicAtkPerInt + charm * f.magicAtkPerCharm);

  return { maxHp, atk, def, magicAtk };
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
