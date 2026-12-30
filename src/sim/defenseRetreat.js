// ============================================================================
// Rough Stone - Base Defense Retreat Evaluation (Pure Logic, No DOM/Canvas)
// RS-0004 Req 3: Defender retreat threshold driven by personality (aggression)
// and intelligence. Wise generals retreat early to preserve troops; aggressive,
// low-intelligence generals hold nearly until annihilation.
// ============================================================================

import { TUNING } from '../config/tuning.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function computeDefenseRetreatThreshold(commander) {
  const cfg = TUNING.field.defenseRetreat;
  const intelligence = commander?.intelligence ?? 50;
  const aggression = commander?.aggression ?? 50;
  const intNorm = clamp((intelligence - 50) / 50, -1, 1);
  const aggNorm = clamp((aggression - 50) / 50, -1, 1);
  const threshold = clamp(
    cfg.baseThreshold + intNorm * cfg.intWeight - aggNorm * cfg.aggWeight,
    cfg.minThreshold,
    cfg.maxThreshold
  );
  return Number(threshold.toFixed(3));
}

export function evaluateBaseDefenseRetreat({
  commander,
  aliveCount,
  initialCount,
  hpRatio = 1,
  attackerAlive = 0,
}) {
  const cfg = TUNING.field.defenseRetreat;
  const baseThreshold = computeDefenseRetreatThreshold(commander);
  const intelligence = commander?.intelligence ?? 50;
  const aggression = commander?.aggression ?? 50;
  const intNorm = clamp((intelligence - 50) / 50, -1, 1);

  const safeInit = Math.max(1, initialCount || 1);
  const aliveRatio = clamp(aliveCount / safeInit, 0, 1);
  const effectiveRatio = safeInit > 1 ? aliveRatio : clamp(hpRatio, 0, 1);
  const oddsRatio = aliveCount > 0 ? attackerAlive / aliveCount : 0;

  // Wise commanders (intelligence > 50) read overwhelming odds and withdraw early enough to preserve their squad;
  // low-intelligence aggressive commanders ignore odds and hold down to their low base threshold.
  const oddsStart = cfg.outnumberedOddsStart ?? 1.5;
  const oddsBonusMax = cfg.outnumberedIntBonusMax ?? 0.22;
  const oddsBonus =
    intNorm > 0 && oddsRatio > oddsStart
      ? clamp((oddsRatio - oddsStart) * 0.1 * intNorm, 0, oddsBonusMax)
      : 0;
  const threshold = Number(clamp(baseThreshold + oddsBonus, cfg.minThreshold, 0.85).toFixed(3));

  const disadvantaged =
    attackerAlive > aliveCount * (cfg.disadvantageRatio ?? 1.15) ||
    (attackerAlive > 0 && effectiveRatio <= threshold * 0.65);

  const shouldRetreat =
    aliveCount > 0 &&
    attackerAlive > 0 &&
    disadvantaged &&
    effectiveRatio <= threshold;

  return {
    shouldRetreat,
    threshold,
    baseThreshold,
    oddsBonus: Number(oddsBonus.toFixed(3)),
    aliveRatio: Number(aliveRatio.toFixed(3)),
    effectiveRatio: Number(effectiveRatio.toFixed(3)),
    disadvantaged,
    commanderName: commander?.name || '守備隊長',
    intelligence,
    aggression,
  };
}
