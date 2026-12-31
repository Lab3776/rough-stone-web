// ============================================================================
// Rough Stone - Field (Overworld) Simulation (Pure Logic, No DOM/Canvas)
// Req 2: Free-movement, 11 bases, pause/speed.
// Req 3: Enemy & Allied AI movement, squad contact -> battle trigger,
//        autonomous AI-vs-AI battles & base capture even without protagonist.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { TROOP_TYPES } from '../data/worldData.js';
import { getSquadAliveCount, getFactionBaseCount, pushLog } from '../core/state.js';
import { computeSoldierStatsForGeneral } from '../core/stats.js';
import { processPeriodicIncome } from './domesticSim.js';
import { stepProtagonistDaily, checkLordOrderCompletion } from './protagonistSim.js';
import { evaluateBaseDefenseRetreat } from './defenseRetreat.js';
import { computeFieldVisionSnapshot, updateFieldVisionMemory, isPointInFieldVision } from './visionSim.js';
import { enqueueDistantIntelEvent, stepIntelReports } from './intelSim.js';

export function dist(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

export function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function issueMoveOrder(state, squadId, worldX, worldY, targetBaseId = null) {
  const squad = state.squads[squadId];
  if (!squad) return false;
  squad.targetX = clamp(worldX, 48, TUNING.field.mapWidth - 48);
  squad.targetY = clamp(worldY, 48, TUNING.field.mapHeight - 48);
  squad.targetBaseId = targetBaseId;
  squad.targetSquadId = null;
  return true;
}

export function findNearestBase(state, x, y, maxRadius = TUNING.field.baseInteractRadius) {
  let best = null;
  let bestD = maxRadius;
  for (const base of Object.values(state.bases)) {
    const d = dist(x, y, base.x, base.y);
    if (d <= bestD) {
      bestD = d;
      best = base;
    }
  }
  return best;
}

/**
 * Finds a safe regroup base currently owned by `factionId` (prefers capitalBaseId).
 * Returns null if the faction currently owns zero bases.
 */
export function findFactionRegroupBase(state, factionId) {
  if (!state?.bases || !factionId) return null;
  const capId = state.factions?.[factionId]?.capitalBaseId;
  const capBase = capId ? state.bases[capId] : null;
  if (capBase && capBase.owner === factionId) return capBase;
  return Object.values(state.bases).find((b) => b.owner === factionId) || null;
}

export function isNearRoad(state, x, y) {
  const bases = state.bases;
  for (const b of Object.values(bases)) {
    for (const nid of b.neighbors) {
      if (nid < b.id) continue;
      const nb = bases[nid];
      if (!nb) continue;
      const dx = nb.x - b.x;
      const dy = nb.y - b.y;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1) continue;
      const t = clamp(((x - b.x) * dx + (y - b.y) * dy) / lenSq, 0, 1);
      const px = b.x + t * dx;
      const py = b.y + t * dy;
      if (Math.hypot(x - px, y - py) <= 28) return true;
    }
  }
  return false;
}

export function getSquadDefendingBase(state, squad) {
  if (!state?.bases || !squad) return null;
  const nearBase = findNearestBase(state, squad.x, squad.y, TUNING.field.baseInteractRadius);
  if (!nearBase || nearBase.owner !== squad.factionId) return null;
  const hasMoveTarget =
    squad.targetX !== null &&
    squad.targetY !== null &&
    dist(squad.x, squad.y, squad.targetX, squad.targetY) > 6;
  if (hasMoveTarget) return null;
  return nearBase;
}

export function captureSquadPushIntent(state, squad, opponent) {
  if (!squad) {
    return {
      intent: 0,
      isMoving: false,
      isBaseDefending: false,
      defendingBaseId: null,
      dirX: 0,
      dirY: 0,
      targetX: null,
      targetY: null,
      targetBaseId: null,
    };
  }

  // RS-0004 Req 3: Defending squad = within own faction's base radius with no move target
  const defBase = getSquadDefendingBase(state, squad);
  if (defBase) {
    return {
      intent: 0,
      isMoving: false,
      isBaseDefending: true,
      defendingBaseId: defBase.id,
      dirX: 0,
      dirY: 0,
      targetX: null,
      targetY: null,
      targetBaseId: null,
    };
  }

  // Active march order toward a point / base / squad
  if (squad.targetX !== null && squad.targetY !== null) {
    const tdx = squad.targetX - squad.x;
    const tdy = squad.targetY - squad.y;
    const td = Math.hypot(tdx, tdy);
    if (td > 6) {
      const dirX = tdx / td;
      const dirY = tdy / td;
      return {
        intent: 1,
        isMoving: true,
        isBaseDefending: false,
        defendingBaseId: null,
        dirX,
        dirY,
        targetX: squad.targetX,
        targetY: squad.targetY,
        targetBaseId: squad.targetBaseId || null,
      };
    }
  }

  // Fallback to instantaneous field velocity if moving
  const vLen = Math.hypot(squad.vx || 0, squad.vy || 0);
  if (vLen > 1) {
    return {
      intent: 1,
      isMoving: true,
      isBaseDefending: false,
      defendingBaseId: null,
      dirX: squad.vx / vLen,
      dirY: squad.vy / vLen,
      targetX: null,
      targetY: null,
      targetBaseId: null,
    };
  }

  // Stationary squad in open field
  return {
    intent: 0,
    isMoving: false,
    isBaseDefending: false,
    defendingBaseId: null,
    dirX: 0,
    dirY: 0,
    targetX: null,
    targetY: null,
    targetBaseId: null,
  };
}

function normalizeIntentInput(raw) {
  if (typeof raw === 'number') {
    const clamped = clamp(raw, 0, 1);
    return {
      intent: clamped,
      isMoving: clamped > 0.05,
      isBaseDefending: false,
      defendingBaseId: null,
      dirX: 0,
      dirY: 0,
      targetX: null,
      targetY: null,
      targetBaseId: null,
    };
  }
  if (raw && typeof raw === 'object') {
    const dx = Number(raw.dirX) || 0;
    const dy = Number(raw.dirY) || 0;
    const dLen = Math.hypot(dx, dy);
    const isBaseDefending = Boolean(raw.isBaseDefending);
    const isMoving = isBaseDefending
      ? false
      : raw.isMoving !== undefined
      ? Boolean(raw.isMoving)
      : dLen > 0.05 || (Number(raw.intent) || 0) > 0.05;
    return {
      intent: isBaseDefending ? 0 : clamp(Number(raw.intent) || (isMoving ? 1 : 0), 0, 1),
      isMoving,
      isBaseDefending,
      defendingBaseId: raw.defendingBaseId ?? null,
      dirX: dLen > 1e-4 ? dx / dLen : 0,
      dirY: dLen > 1e-4 ? dy / dLen : 0,
      targetX: raw.targetX ?? null,
      targetY: raw.targetY ?? null,
      targetBaseId: raw.targetBaseId ?? null,
    };
  }
  return {
    intent: 0,
    isMoving: false,
    isBaseDefending: false,
    defendingBaseId: null,
    dirX: 0,
    dirY: 0,
    targetX: null,
    targetY: null,
    targetBaseId: null,
  };
}

function computeBaseRetreatVector(state, defender, attacker, defendingBaseId, fallbackDirX, fallbackDirY) {
  // Prefer retreating toward another friendly base that is not behind the attacker
  let bestBase = null;
  let bestD = Infinity;
  const toAtkDx = attacker.x - defender.x;
  const toAtkDy = attacker.y - defender.y;
  const toAtkLen = Math.hypot(toAtkDx, toAtkDy);
  const toAtkNx = toAtkLen >= 1 ? toAtkDx / toAtkLen : -fallbackDirX;
  const toAtkNy = toAtkLen >= 1 ? toAtkDy / toAtkLen : -fallbackDirY;

  if (state?.bases) {
    for (const b of Object.values(state.bases)) {
      if (b.owner !== defender.factionId || b.id === defendingBaseId) continue;
      const bdx = b.x - defender.x;
      const bdy = b.y - defender.y;
      const bd = Math.hypot(bdx, bdy);
      if (bd < 10) continue;
      const dot = (bdx / bd) * toAtkNx + (bdy / bd) * toAtkNy;
      if (dot < 0.35 && bd < bestD) {
        bestD = bd;
        bestBase = { nx: bdx / bd, ny: bdy / bd };
      }
    }
  }
  if (bestBase) return bestBase;
  // Otherwise retreat away from attacker along attacker's incoming direction
  const fLen = Math.hypot(fallbackDirX, fallbackDirY);
  if (fLen > 0.05) return { nx: fallbackDirX / fLen, ny: fallbackDirY / fLen };
  return { nx: -toAtkNx, ny: -toAtkNy };
}

/**
 * RS-0004 Req 2 & Req 3: Billiard-style field push + Base Defense resolution.
 * - Never branches on winner/loser label or timeout vs annihilation.
 * - Base Defense (Req 3):
 *   - Defending squad (within own base radius, no move target) is NEVER pushed;
 *     it only leaves the base on explicit retreat or annihilation.
 *   - Attacker is pushed back along its incoming direction by:
 *     ((baseDefenseFixed + defAlive) - atkAlive) * pushPxPerUnit.
 *   - If defender annihilates attacker (atkAlive=0), defender moves 0.0px (stays in base).
 *   - If defender retreats or is annihilated, attacker is NOT pushed and can capture the base.
 * - Normal Field Clash (Req 2 — Billiard):
 *   - Each squad pushes the opponent along the pusher's own advance direction by
 *     (pusher's remaining unit count * pushPxPerUnit).
 *   - If opponent is annihilated (remaining=0), you are NOT pushed (0px).
 */
export function applyFieldPush(state, sqA, sqB, options = {}) {
  const fCfg = TUNING.field;
  const pxPerUnit = fCfg.pushPxPerUnit ?? 4.0;
  const intentObjA = normalizeIntentInput(options.intentA ?? captureSquadPushIntent(state, sqA, sqB));
  const intentObjB = normalizeIntentInput(options.intentB ?? captureSquadPushIntent(state, sqB, sqA));
  const retreatA = Boolean(options.retreatA);
  const retreatB = Boolean(options.retreatB);

  const cA = Math.max(0, Number(options.aliveA ?? getSquadAliveCount(state, sqA).total));
  const cB = Math.max(0, Number(options.aliveB ?? getSquadAliveCount(state, sqB).total));

  // Contact axis from A toward B
  const rawDx = sqB.x - sqA.x;
  const rawDy = sqB.y - sqA.y;
  const rawLen = Math.hypot(rawDx, rawDy);
  let axisX = 0.8944;
  let axisY = -0.4472;
  if (rawLen >= 1) {
    axisX = rawDx / rawLen;
    axisY = rawDy / rawLen;
  } else if (Math.hypot(intentObjA.dirX, intentObjA.dirY) > 0.1) {
    axisX = intentObjA.dirX;
    axisY = intentObjA.dirY;
  } else if (Math.hypot(intentObjB.dirX, intentObjB.dirY) > 0.1) {
    axisX = -intentObjB.dirX;
    axisY = -intentObjB.dirY;
  }

  const prevAx = sqA.x;
  const prevAy = sqA.y;
  const prevBx = sqB.x;
  const prevBy = sqB.y;
  const minSafeSep = fCfg.contactRadius + (fCfg.pushMinSeparationMargin ?? 8);

  // --------------------------------------------------------------------------
  // RS-0004 Req 3: Base Defense Branch (exactly one side defending own base)
  // --------------------------------------------------------------------------
  const defA = intentObjA.isBaseDefending && !intentObjB.isBaseDefending;
  const defB = intentObjB.isBaseDefending && !intentObjA.isBaseDefending;

  if (defA || defB) {
    const defSq = defA ? sqA : sqB;
    const atkSq = defA ? sqB : sqA;
    const defIntent = defA ? intentObjA : intentObjB;
    const atkIntent = defA ? intentObjB : intentObjA;
    const defAlive = defA ? cA : cB;
    const atkAlive = defA ? cB : cA;
    const defRetreat = defA ? retreatA : retreatB;
    const atkRetreat = defA ? retreatB : retreatA;

    // Attacker's incoming travel direction (toward defender)
    let atkDirX = atkIntent.dirX;
    let atkDirY = atkIntent.dirY;
    if (Math.hypot(atkDirX, atkDirY) < 0.05) {
      atkDirX = defA ? -axisX : axisX;
      atkDirY = defA ? -axisY : axisY;
    }

    let pushUnitsOnAtk = 0;
    let defMovedOut = false;

    if (defRetreat && defAlive > 0) {
      // Defender chose to retreat: evacuates base; attacker is NOT pushed and can capture!
      const rv = computeBaseRetreatVector(state, defSq, atkSq, defIntent.defendingBaseId, atkDirX, atkDirY);
      const pullDist = Math.max(fCfg.retreatPullbackDist, fCfg.baseInteractRadius + 64);
      defSq.x = clamp(defSq.x + rv.nx * pullDist, 48, fCfg.mapWidth - 48);
      defSq.y = clamp(defSq.y + rv.ny * pullDist, 48, fCfg.mapHeight - 48);
      defMovedOut = true;
    } else if (defAlive > 0) {
      // Defender holds the base: NEVER pushed (0px)!
      // Attacker pushed back along its incoming direction (-atkDir) by ((fixed + defAlive) - atkAlive)
      if (atkAlive > 0) {
        const fixedVal = fCfg.baseDefenseFixed ?? 60;
        pushUnitsOnAtk = Math.max(0, fixedVal + defAlive - atkAlive);
        let pushDist = pushUnitsOnAtk * pxPerUnit;
        if (atkRetreat) {
          pushDist = Math.max(pushDist, fCfg.retreatPullbackDist);
        }
        atkSq.x = clamp(atkSq.x - atkDirX * pushDist, 48, fCfg.mapWidth - 48);
        atkSq.y = clamp(atkSq.y - atkDirY * pushDist, 48, fCfg.mapHeight - 48);

        // Safety separation: ONLY adjust attacker if still within contactRadius (defender NEVER moves)
        const curSep = dist(defSq.x, defSq.y, atkSq.x, atkSq.y);
        if (curSep < minSafeSep) {
          const awayX = curSep >= 1 ? (atkSq.x - defSq.x) / curSep : -atkDirX;
          const awayY = curSep >= 1 ? (atkSq.y - defSq.y) / curSep : -atkDirY;
          const extra = minSafeSep - curSep + 1;
          atkSq.x = clamp(atkSq.x + awayX * extra, 48, fCfg.mapWidth - 48);
          atkSq.y = clamp(atkSq.y + awayY * extra, 48, fCfg.mapHeight - 48);
        }
      }
    }
    // Else: defAlive === 0 (defender annihilated) -> attacker NOT pushed, keeps march onto base!

    const actualDxA = sqA.x - prevAx;
    const actualDyA = sqA.y - prevAy;
    const actualDxB = sqB.x - prevBx;
    const actualDyB = sqB.y - prevBy;
    const movedA = Math.hypot(actualDxA, actualDyA);
    const movedB = Math.hypot(actualDxB, actualDyB);
    const finalSep = dist(sqA.x, sqA.y, sqB.x, sqB.y);

    // Clear march order on pushed/retreating squad; preserve attacker's march if defender fell/retreated
    if (movedA > 0.5 || retreatA || defA) {
      sqA.targetX = null;
      sqA.targetY = null;
      sqA.targetBaseId = null;
      sqA.targetSquadId = null;
    }
    if (movedB > 0.5 || retreatB || defB) {
      sqB.targetX = null;
      sqB.targetY = null;
      sqB.targetBaseId = null;
      sqB.targetSquadId = null;
    }
    sqA.vx = 0;
    sqA.vy = 0;
    sqB.vx = 0;
    sqB.vy = 0;

    if (state?.bases) {
      const nearA = findNearestBase(state, sqA.x, sqA.y, fCfg.baseInteractRadius);
      const nearB = findNearestBase(state, sqB.x, sqB.y, fCfg.baseInteractRadius);
      sqA.stationedBaseId = nearA ? nearA.id : null;
      sqB.stationedBaseId = nearB ? nearB.id : null;
    }

    return {
      mode: 'base_defense',
      defenderSide: defA ? 'A' : 'B',
      defenderRetreated: defMovedOut,
      defendingBaseId: defIntent.defendingBaseId,
      distA: Number(movedA.toFixed(1)),
      distB: Number(movedB.toFixed(1)),
      dxA: Number(actualDxA.toFixed(1)),
      dyA: Number(actualDyA.toFixed(1)),
      dxB: Number(actualDxB.toFixed(1)),
      dyB: Number(actualDyB.toFixed(1)),
      signedMoveA: Math.round(movedA > 0.5 ? -movedA : 0),
      signedMoveB: Math.round(movedB > 0.5 ? -movedB : 0),
      pushDirA: defA ? { x: 0, y: 0 } : { x: Number(atkDirX.toFixed(4)), y: Number(atkDirY.toFixed(4)) },
      pushDirB: defB ? { x: 0, y: 0 } : { x: Number(atkDirX.toFixed(4)), y: Number(atkDirY.toFixed(4)) },
      pushUnitsOnA: Number((defA ? 0 : pushUnitsOnAtk).toFixed(1)),
      pushUnitsOnB: Number((defB ? 0 : pushUnitsOnAtk).toFixed(1)),
      finalSeparation: Number(finalSep.toFixed(1)),
      intentA: Number(intentObjA.intent.toFixed(2)),
      intentB: Number(intentObjB.intent.toFixed(2)),
    };
  }

  // --------------------------------------------------------------------------
  // RS-0004 Req 2: Standard Field Billiard Push
  // --------------------------------------------------------------------------
  // Each squad's push vector direction = its own advance direction (billiard!).
  // If stationary in open field, push away along contact axis toward opponent.
  let dirAx = intentObjA.dirX;
  let dirAy = intentObjA.dirY;
  if (Math.hypot(dirAx, dirAy) < 0.05) {
    dirAx = axisX;
    dirAy = axisY;
  }
  let dirBx = intentObjB.dirX;
  let dirBy = intentObjB.dirY;
  if (Math.hypot(dirBx, dirBy) < 0.05) {
    dirBx = -axisX;
    dirBy = -axisY;
  }

  // Push forces: each side pushes opponent by own surviving count (0 if annihilated or retreating)
  const pushUnitsOnA = retreatB ? 0 : cB;
  const pushUnitsOnB = retreatA ? 0 : cA;

  let dispAx = dirBx * (pushUnitsOnA * pxPerUnit);
  let dispAy = dirBy * (pushUnitsOnA * pxPerUnit);
  let dispBx = dirAx * (pushUnitsOnB * pxPerUnit);
  let dispBy = dirAy * (pushUnitsOnB * pxPerUnit);

  // Explicit tactical retreat pulls the retreating squad back at least retreatPullbackDist
  if (retreatA && cA > 0) {
    const pullDist = Math.max(pushUnitsOnA * pxPerUnit, fCfg.retreatPullbackDist);
    const rx = Math.hypot(intentObjB.dirX, intentObjB.dirY) > 0.05 ? dirBx : -axisX;
    const ry = Math.hypot(intentObjB.dirX, intentObjB.dirY) > 0.05 ? dirBy : -axisY;
    dispAx = rx * pullDist;
    dispAy = ry * pullDist;
  }
  if (retreatB && cB > 0) {
    const pullDist = Math.max(pushUnitsOnB * pxPerUnit, fCfg.retreatPullbackDist);
    const rx = Math.hypot(intentObjA.dirX, intentObjA.dirY) > 0.05 ? dirAx : axisX;
    const ry = Math.hypot(intentObjA.dirX, intentObjA.dirY) > 0.05 ? dirAy : axisY;
    dispBx = rx * pullDist;
    dispBy = ry * pullDist;
  }

  sqA.x = clamp(prevAx + dispAx, 48, fCfg.mapWidth - 48);
  sqA.y = clamp(prevAy + dispAy, 48, fCfg.mapHeight - 48);
  sqB.x = clamp(prevBx + dispBx, 48, fCfg.mapWidth - 48);
  sqB.y = clamp(prevBy + dispBy, 48, fCfg.mapHeight - 48);

  // Safety guarantee (Req 1): if BOTH squads survive and somehow still overlap within contactRadius
  // (e.g. identical-direction chase or 1v1 or map-corner clamp), separate just beyond contactRadius.
  if (cA > 0 && cB > 0) {
    const sepDx = sqB.x - sqA.x;
    const sepDy = sqB.y - sqA.y;
    const sepD = Math.hypot(sepDx, sepDy);
    if (sepD < minSafeSep) {
      const snx = sepD >= 1 ? sepDx / sepD : axisX;
      const sny = sepD >= 1 ? sepDy / sepD : axisY;
      const halfNeed = (minSafeSep - sepD) * 0.5 + 1;
      sqA.x = clamp(sqA.x - snx * halfNeed, 48, fCfg.mapWidth - 48);
      sqA.y = clamp(sqA.y - sny * halfNeed, 48, fCfg.mapHeight - 48);
      sqB.x = clamp(sqB.x + snx * halfNeed, 48, fCfg.mapWidth - 48);
      sqB.y = clamp(sqB.y + sny * halfNeed, 48, fCfg.mapHeight - 48);
    }
  }

  const actualDxA = sqA.x - prevAx;
  const actualDyA = sqA.y - prevAy;
  const actualDxB = sqB.x - prevBx;
  const actualDyB = sqB.y - prevBy;
  const movedA = Math.hypot(actualDxA, actualDyA);
  const movedB = Math.hypot(actualDxB, actualDyB);
  const finalSep = dist(sqA.x, sqA.y, sqB.x, sqB.y);

  // Clear march order if pushed/retreated; preserve order if unpushed (e.g. annihilated opponent)
  if (movedA > 0.5 || retreatA) {
    sqA.targetX = null;
    sqA.targetY = null;
    sqA.targetBaseId = null;
    sqA.targetSquadId = null;
  }
  if (movedB > 0.5 || retreatB) {
    sqB.targetX = null;
    sqB.targetY = null;
    sqB.targetBaseId = null;
    sqB.targetSquadId = null;
  }
  sqA.vx = 0;
  sqA.vy = 0;
  sqB.vx = 0;
  sqB.vy = 0;

  if (state?.bases) {
    const nearA = findNearestBase(state, sqA.x, sqA.y, fCfg.baseInteractRadius);
    const nearB = findNearestBase(state, sqB.x, sqB.y, fCfg.baseInteractRadius);
    sqA.stationedBaseId = nearA ? nearA.id : null;
    sqB.stationedBaseId = nearB ? nearB.id : null;
  }

  return {
    mode: 'billiard',
    distA: Number(movedA.toFixed(1)),
    distB: Number(movedB.toFixed(1)),
    dxA: Number(actualDxA.toFixed(1)),
    dyA: Number(actualDyA.toFixed(1)),
    dxB: Number(actualDxB.toFixed(1)),
    dyB: Number(actualDyB.toFixed(1)),
    signedMoveA: Math.round(movedA > 0.5 ? -movedA : 0),
    signedMoveB: Math.round(movedB > 0.5 ? -movedB : 0),
    pushDirA: { x: Number(dirAx.toFixed(4)), y: Number(dirAy.toFixed(4)) },
    pushDirB: { x: Number(dirBx.toFixed(4)), y: Number(dirBy.toFixed(4)) },
    pushUnitsOnA: Number(pushUnitsOnA.toFixed(1)),
    pushUnitsOnB: Number(pushUnitsOnB.toFixed(1)),
    finalSeparation: Number(finalSep.toFixed(1)),
    intentA: Number(intentObjA.intent.toFixed(2)),
    intentB: Number(intentObjB.intent.toFixed(2)),
  };
}

// Backwards-compatible alias
export function applyFieldKnockback(sqA, sqB, pushRatioA = 0, state = null) {
  const estA = Math.max(0, Math.round(25 * (1 + clamp(pushRatioA, -1, 1))));
  const estB = Math.max(0, Math.round(25 * (1 - clamp(pushRatioA, -1, 1))));
  return applyFieldPush(state, sqA, sqB, { aliveA: estA, aliveB: estB, intentA: 1, intentB: 1 });
}

function getSquadCombatPower(state, squad) {
  let power = 0;
  for (const gid of squad.generalIds) {
    const g = state.generals[gid];
    if (!g || g.status !== 'alive') continue;
    const tr = TROOP_TYPES[g.troopType] || TROOP_TYPES.spear;
    const sStats = computeSoldierStatsForGeneral(g, tr);
    power += (g.atk * 2.2 + g.def * 1.5 + g.hp * 0.12) + g.soldiers * (sStats.atk + sStats.def * 0.7 + sStats.hp * 0.08);
  }
  return Math.max(1, power);
}

function isPlayerControlledSquad(state, sq) {
  if (state.mode === 'king') {
    return sq.factionId === state.playerFactionId;
  }
  return sq.isPlayerSquad;
}

function isInteractivePlayerSquad(state, sq) {
  if (state.mode === 'king') {
    return sq.id === state.selectedSquadId || sq.isPlayerSquad;
  }
  return sq.isPlayerSquad;
}

function updateAiDecision(state, squad) {
  const alive = getSquadAliveCount(state, squad);
  if (alive.generals <= 0) return;

  // Check if squad needs recovery at an allied base
  let maxSoldiers = 0;
  for (const gid of squad.generalIds) {
    const g = state.generals[gid];
    if (g && g.status === 'alive') {
      maxSoldiers += (TROOP_TYPES[g.troopType]?.maxCount || 10);
    }
  }
  const ratio = maxSoldiers > 0 ? alive.soldiers / maxSoldiers : 1;

  // If squad took heavy losses, regroup toward nearest allied base
  if (ratio < 0.35) {
    let bestAllied = null;
    let bestD = Infinity;
    for (const b of Object.values(state.bases)) {
      if (b.owner !== squad.factionId) continue;
      const d = dist(squad.x, squad.y, b.x, b.y);
      if (d < bestD) {
        bestD = d;
        bestAllied = b;
      }
    }
    if (bestAllied) {
      if (bestD <= 10) {
        squad.targetX = null;
        squad.targetY = null;
        squad.targetBaseId = null;
        squad.targetSquadId = null;
      } else {
        issueMoveOrder(state, squad.id, bestAllied.x, bestAllied.y, bestAllied.id);
      }
      return;
    }
  }

  // Evaluate nearest enemy squad within intercept range & nearest non-allied base
  let bestScore = -Infinity;
  let bestTarget = null;

  for (const b of Object.values(state.bases)) {
    if (b.owner === squad.factionId) continue;
    const d = dist(squad.x, squad.y, b.x, b.y);
    const neutralBonus = b.owner === null ? 240 : 0;
    const kindBonus = b.kind === 'castle' ? 120 : b.kind === 'fort' ? 60 : 0;
    const score = 1500 - d + neutralBonus + kindBonus;
    if (score > bestScore) {
      bestScore = score;
      bestTarget = { x: b.x, y: b.y, baseId: b.id, squadId: null };
    }
  }

  for (const other of Object.values(state.squads)) {
    if (other.factionId === squad.factionId) continue;
    const oAlive = getSquadAliveCount(state, other);
    if (oAlive.generals <= 0) continue;
    const d = dist(squad.x, squad.y, other.x, other.y);
    if (d > 560) continue;
    const score = 1420 - d * 1.15;
    if (score > bestScore) {
      bestScore = score;
      bestTarget = { x: other.x, y: other.y, baseId: null, squadId: other.id };
    }
  }

  if (bestTarget) {
    squad.targetX = bestTarget.x;
    squad.targetY = bestTarget.y;
    squad.targetBaseId = bestTarget.baseId;
    squad.targetSquadId = bestTarget.squadId;
  }
}

function resolveAiSkirmish(state, sqA, sqB) {
  const pA = getSquadCombatPower(state, sqA) * (0.85 + Math.random() * 0.3);
  const pB = getSquadCombatPower(state, sqB) * (0.85 + Math.random() * 0.3);
  const pushRatioA = clamp((pA - pB) / (pA + pB), -0.95, 0.95);

  const damageToA = clamp(0.14 + Math.max(0, -pushRatioA) * 0.38, 0.1, 0.55);
  const damageToB = clamp(0.14 + Math.max(0, pushRatioA) * 0.38, 0.1, 0.55);

  const applyLoss = (sq, lossRate) => {
    for (const gid of sq.generalIds) {
      const g = state.generals[gid];
      if (!g || g.status !== 'alive') continue;
      const lost = Math.min(g.soldiers, Math.max(1, Math.round(g.soldiers * lossRate)));
      g.soldiers = Math.max(0, g.soldiers - lost);
      g.xp += 18;
    }
  };

  applyLoss(sqA, damageToA);
  applyLoss(sqB, damageToB);

  const aliveA = getSquadAliveCount(state, sqA).total;
  const aliveB = getSquadAliveCount(state, sqB).total;
  const intentA = sqA.skirmishIntent || captureSquadPushIntent(state, sqA, sqB);
  const intentB = sqB.skirmishIntent || captureSquadPushIntent(state, sqB, sqA);

  // RS-0004 Req 3: AI base defender evaluates retreat by personality & intelligence
  const pickCommander = (sq) => {
    for (const gid of sq.generalIds) {
      const g = state.generals[gid];
      if (g && g.status === 'alive') return g;
    }
    return null;
  };
  const visSnap = computeFieldVisionSnapshot(state);
  const skirmishX = (sqA.x + sqB.x) * 0.5;
  const skirmishY = (sqA.y + sqB.y) * 0.5;
  const skirmishInVision = isPointInFieldVision(visSnap, skirmishX, skirmishY);

  let retreatA = false;
  let retreatB = false;
  if (intentA.isBaseDefending && aliveA > 0 && aliveB > 0) {
    const cmdA = pickCommander(sqA);
    const evalA = evaluateBaseDefenseRetreat({
      commander: cmdA,
      aliveCount: aliveA,
      initialCount: sqA.skirmishInitialAlive || aliveA,
      hpRatio: cmdA ? cmdA.hp / Math.max(1, cmdA.maxHp) : 0,
      attackerAlive: aliveB,
    });
    if (evalA.shouldRetreat) {
      retreatA = true;
      if (skirmishInVision) {
        pushLog(state, `【拠点撤退】${sqA.name}（${evalA.commanderName}）は戦力温存のため拠点から撤退した！`, 'warn');
      }
    }
  }
  if (intentB.isBaseDefending && aliveB > 0 && aliveA > 0) {
    const cmdB = pickCommander(sqB);
    const evalB = evaluateBaseDefenseRetreat({
      commander: cmdB,
      aliveCount: aliveB,
      initialCount: sqB.skirmishInitialAlive || aliveB,
      hpRatio: cmdB ? cmdB.hp / Math.max(1, cmdB.maxHp) : 0,
      attackerAlive: aliveA,
    });
    if (evalB.shouldRetreat) {
      retreatB = true;
      if (skirmishInVision) {
        pushLog(state, `【拠点撤退】${sqB.name}（${evalB.commanderName}）は戦力温存のため拠点から撤退した！`, 'warn');
      }
    }
  }

  applyFieldPush(state, sqA, sqB, {
    aliveA,
    aliveB,
    intentA,
    intentB,
    retreatA,
    retreatB,
  });
  sqA.inSkirmishWith = null;
  sqB.inSkirmishWith = null;
  sqA.skirmishTimerSec = 0;
  sqB.skirmishTimerSec = 0;
  sqA.skirmishIntent = null;
  sqB.skirmishIntent = null;
  sqA.skirmishInitialAlive = null;
  sqB.skirmishInitialAlive = null;

  if (skirmishInVision) {
    const winner = aliveA >= aliveB ? sqA : sqB;
    const loser = aliveA >= aliveB ? sqB : sqA;
    pushLog(state, `【視認・交戦】${winner.name}（残${Math.max(aliveA, aliveB)}）と ${loser.name}（残${Math.min(aliveA, aliveB)}）が交戦！`, 'warn');
  } else {
    enqueueDistantIntelEvent(state, visSnap, {
      kind: 'skirmish',
      subjectKey: `skirmish_${[sqA.id, sqB.id].sort().join('_')}`,
      x: skirmishX,
      y: skirmishY,
      factionAId: sqA.factionId,
      factionBId: sqB.factionId,
    });
  }
}

function stepBaseCaptures(state, dt, callbacks, visionSnapshot) {
  const squads = Object.values(state.squads).filter((s) => getSquadAliveCount(state, s).generals > 0);

  for (const base of Object.values(state.bases)) {
    const presentFactions = new Set();
    let capturingSquad = null;
    for (const sq of squads) {
      if (dist(sq.x, sq.y, base.x, base.y) <= TUNING.field.baseInteractRadius + 8) {
        presentFactions.add(sq.factionId);
        if (sq.factionId !== base.owner) {
          capturingSquad = sq;
        }
      }
    }

    // Only capture when uncontested by a single non-owner faction
    if (presentFactions.size === 1 && capturingSquad) {
      const facId = capturingSquad.factionId;
      if (base.capturingFaction !== facId) {
        base.capturingFaction = facId;
        base.captureProgress = 0;
      }
      base.captureProgress = Math.min(100, base.captureProgress + TUNING.field.baseCaptureRatePerSec * dt);
      if (base.captureProgress >= 100) {
        const prevOwner = base.owner;
        base.owner = facId;
        base.captureProgress = 0;
        base.capturingFaction = null;
        // Recompute vision after ownership flip so a newly captured player base
        // gains narrow vision immediately, and a lost player base loses vision immediately.
        const postCapVision = computeFieldVisionSnapshot(state);
        const inVision = isPointInFieldVision(postCapVision, base.x, base.y);
        if (inVision) {
          const facName = state.factions[facId]?.name || facId;
          pushLog(
            state,
            `【拠点制圧】${facName}（${capturingSquad.name}）が「${base.name}」を制圧！`,
            facId === state.playerFactionId ? 'good' : 'danger'
          );
        } else {
          enqueueDistantIntelEvent(state, postCapVision, {
            kind: 'base_captured',
            subjectKey: `base_cap_${base.id}`,
            x: base.x,
            y: base.y,
            baseId: base.id,
            baseName: base.name,
            factionId: facId,
            bypassCooldown: true,
          });
        }
        if (callbacks.onBaseCaptured) {
          callbacks.onBaseCaptured(state, base, facId, prevOwner, capturingSquad, inVision);
        }
      }
    } else if (base.captureProgress > 0) {
      base.captureProgress = Math.max(0, base.captureProgress - TUNING.field.baseCaptureRatePerSec * 0.6 * dt);
      if (base.captureProgress === 0) base.capturingFaction = null;
    }
  }
}

export function checkUnificationEnding(state) {
  const totalBases = Object.keys(state.bases).length;
  for (const fac of Object.values(state.factions)) {
    const count = getFactionBaseCount(state, fac.id);
    if (count >= totalBases) {
      if (fac.id === state.playerFactionId) {
        return {
          type: 'allied_unification',
          title: `${fac.name}による全国統一`,
          summary:
            state.mode === 'king'
              ? `あなたの指揮のもと、${fac.name}は全${totalBases}拠点を制圧し、長き戦乱に終止符を打った。`
              : `仕えていた${fac.name}がついに大陸の全${totalBases}拠点を統一した。歴史書に名はなくとも、レンは戦乱を生き抜き故郷への帰路につく。`,
          day: state.day,
        };
      }
      return {
        type: 'enemy_unification',
        title: `${fac.name}の覇道（敗北）`,
        summary: `敵対する${fac.name}が全${totalBases}拠点を制圧した。戦線は崩壊し、あなたの仕えた国は歴史の闇に消えた。`,
        day: state.day,
      };
    }
  }
  return null;
}

export function checkEndConditions(state) {
  const protag = state.generals[state.protagonist.generalId];
  if (protag && protag.status === 'dead') {
    return {
      type: 'protagonist_dead',
      title: '名もなき武将の戦死',
      summary: `第${state.day}日、主人公レンは戦場の露と消えた。勢力同士の戦争はなおも続くが、一人の兵士の物語はここで幕を閉じる。`,
      day: state.day,
    };
  }
  return checkUnificationEnding(state);
}

export function stepFieldSim(state, rawDt, callbacks = {}) {
  const events = {
    battleTrigger: null,
    dayChanged: false,
    ending: null,
  };

  if (state.timeScale <= 0 || state.ending) {
    return events;
  }

  const dt = Math.min(rawDt, 0.08) * state.timeScale;
  state.totalElapsedSec += dt;
  state.dayProgressSec += dt;

  // Advance day clock
  while (state.dayProgressSec >= TUNING.field.daySeconds) {
    state.dayProgressSec -= TUNING.field.daySeconds;
    state.day += 1;
    events.dayChanged = true;

    // Periodic base income & protagonist salary
    processPeriodicIncome(state);
    stepProtagonistDaily(state);

    // Injury recovery countdown for generals (RS-0006 Req 2: never re-materialize a wiped
    // AI squad onto a base that was captured by another faction during injury recovery)
    const wipedSquadIds = new Set(
      Object.values(state.squads)
        .filter((sq) => getSquadAliveCount(state, sq).generals === 0)
        .map((sq) => sq.id)
    );
    const recoveryVision = computeFieldVisionSnapshot(state);
    for (const g of Object.values(state.generals)) {
      if (g.status === 'injured') {
        g.injuryDays = Math.max(0, (g.injuryDays || 1) - 1);
        if (g.injuryDays <= 0) {
          const sq = g.squadId ? state.squads[g.squadId] : null;
          if (sq && wipedSquadIds.has(sq.id)) {
            const curBase = findNearestBase(state, sq.x, sq.y, TUNING.field.baseInteractRadius);
            const onOwnBase = Boolean(curBase && curBase.owner === sq.factionId);
            if (!onOwnBase) {
              const regroupBase = findFactionRegroupBase(state, sq.factionId);
              if (regroupBase) {
                sq.x = regroupBase.x;
                sq.y = regroupBase.y;
                sq.stationedBaseId = regroupBase.id;
                sq.targetX = null;
                sq.targetY = null;
                sq.targetBaseId = null;
                sq.targetSquadId = null;
                sq.vx = 0;
                sq.vy = 0;
              } else if (!sq.isPlayerSquad && !g.isProtagonist) {
                // Faction owns 0 bases: do not materialize an enemy squad inside non-owned territory
                g.injuryDays = 1;
                continue;
              }
            }
            wipedSquadIds.delete(sq.id);
          }
          g.status = 'alive';
          g.hp = g.maxHp;
          if (
            g.factionId === state.playerFactionId ||
            (sq && isPointInFieldVision(recoveryVision, sq.x, sq.y))
          ) {
            pushLog(state, `【復帰】${g.name} の傷が癒え、戦線へ復帰した。`, 'good');
          }
        }
      }
    }

    // Garrison recovery for stationed squads
    for (const sq of Object.values(state.squads)) {
      if (!sq.stationedBaseId) continue;
      const b = state.bases[sq.stationedBaseId];
      if (!b || b.owner !== sq.factionId) continue;
      for (const gid of sq.generalIds) {
        const g = state.generals[gid];
        if (!g || g.status !== 'alive') continue;
        const maxS = TROOP_TYPES[g.troopType]?.maxCount || 10;
        if (g.soldiers < maxS) {
          g.soldiers = Math.min(maxS, g.soldiers + TUNING.field.garrisonRegenPerDay);
        }
      }
    }

    if (callbacks.onNewDay) {
      callbacks.onNewDay(state);
    }
  }

  const allSquads = Object.values(state.squads);

  // 1) AI thinking & movement
  for (const squad of allSquads) {
    const alive = getSquadAliveCount(state, squad);
    if (alive.generals <= 0) continue;

    // If locked in AI-vs-AI skirmish, tick skirmish timer
    if (squad.inSkirmishWith) {
      const opp = state.squads[squad.inSkirmishWith];
      if (!opp || getSquadAliveCount(state, opp).generals <= 0) {
        squad.inSkirmishWith = null;
        squad.skirmishTimerSec = 0;
      } else {
        squad.vx = 0;
        squad.vy = 0;
        squad.skirmishTimerSec += dt;
        if (squad.skirmishTimerSec >= TUNING.field.aiAutoBattleResolveSec && squad.id < opp.id) {
          resolveAiSkirmish(state, squad, opp);
        }
        continue;
      }
    }

    // Autonomous AI decision for non-player squads
    if (!isPlayerControlledSquad(state, squad)) {
      squad.aiTimerSec -= dt;
      if (squad.aiTimerSec <= 0) {
        squad.aiTimerSec = TUNING.field.aiThinkIntervalSec;
        updateAiDecision(state, squad);
      }
    }

    if (squad.targetX !== null && squad.targetY !== null) {
      const dx = squad.targetX - squad.x;
      const dy = squad.targetY - squad.y;
      const d = Math.hypot(dx, dy);
      if (d <= 6) {
        squad.x = squad.targetX;
        squad.y = squad.targetY;
        squad.vx = 0;
        squad.vy = 0;
        squad.targetX = null;
        squad.targetY = null;
      } else {
        const roadBonus = isNearRoad(state, squad.x, squad.y) ? TUNING.field.roadSpeedMultiplier : 1.0;
        const speed = TUNING.field.baseSquadSpeed * roadBonus;
        const step = Math.min(d, speed * dt);
        squad.vx = (dx / d) * speed;
        squad.vy = (dy / d) * speed;
        squad.x = clamp(squad.x + (dx / d) * step, 40, TUNING.field.mapWidth - 40);
        squad.y = clamp(squad.y + (dy / d) * step, 40, TUNING.field.mapHeight - 40);
      }
    } else {
      squad.vx = 0;
      squad.vy = 0;
    }

    // Track stationed base
    const nearBase = findNearestBase(state, squad.x, squad.y, TUNING.field.baseInteractRadius);
    const prevBase = squad.stationedBaseId;
    squad.stationedBaseId = nearBase ? nearBase.id : null;
    if (squad.id === state.selectedSquadId && nearBase && nearBase.id !== prevBase) {
      state.activeBaseId = nearBase.id;
      if (nearBase.owner === squad.factionId) {
        pushLog(state, `${squad.name} が味方拠点「${nearBase.name}」へ入城。`, 'info');
      }
    }
  }

  // 2) Contact detection between opposing squads (RS-0004 Req 1: no battleCooldown)
  for (let i = 0; i < allSquads.length; i++) {
    const a = allSquads[i];
    if (a.inSkirmishWith) continue;
    if (getSquadAliveCount(state, a).generals <= 0) continue;

    for (let j = i + 1; j < allSquads.length; j++) {
      const b = allSquads[j];
      if (a.factionId === b.factionId) continue;
      if (b.inSkirmishWith) continue;
      if (getSquadAliveCount(state, b).generals <= 0) continue;

      if (dist(a.x, a.y, b.x, b.y) <= TUNING.field.contactRadius) {
        const aInteractive = isInteractivePlayerSquad(state, a);
        const bInteractive = isInteractivePlayerSquad(state, b);
        if (aInteractive || bInteractive) {
          const ally = aInteractive ? a : b;
          const enemy = aInteractive ? b : a;
          events.battleTrigger = {
            allySquadId: ally.id,
            enemySquadId: enemy.id,
            locationX: (ally.x + enemy.x) * 0.5,
            locationY: (ally.y + enemy.y) * 0.5,
            allyIntent: captureSquadPushIntent(state, ally, enemy),
            enemyIntent: captureSquadPushIntent(state, enemy, ally),
          };
          return events;
        } else {
          // Autonomous off-protagonist AI-vs-AI skirmish!
          a.skirmishIntent = captureSquadPushIntent(state, a, b);
          b.skirmishIntent = captureSquadPushIntent(state, b, a);
          a.skirmishInitialAlive = getSquadAliveCount(state, a).total;
          b.skirmishInitialAlive = getSquadAliveCount(state, b).total;
          a.inSkirmishWith = b.id;
          b.inSkirmishWith = a.id;
          a.skirmishTimerSec = 0;
          b.skirmishTimerSec = 0;
          const skVis = computeFieldVisionSnapshot(state);
          const midX = (a.x + b.x) * 0.5;
          const midY = (a.y + b.y) * 0.5;
          if (isPointInFieldVision(skVis, midX, midY)) {
            pushLog(state, `【視認・交戦】${a.name} と ${b.name} が激突！`, 'warn');
          } else {
            enqueueDistantIntelEvent(state, skVis, {
              kind: 'skirmish',
              subjectKey: `skirmish_${[a.id, b.id].sort().join('_')}`,
              x: midX,
              y: midY,
              factionAId: a.factionId,
              factionBId: b.factionId,
            });
          }
        }
      }
    }
  }

  // 3) Update field vision memory, autonomous & player base captures, delayed intel reports
  const visionSnapshot = updateFieldVisionMemory(state);
  stepBaseCaptures(state, dt, callbacks, visionSnapshot);
  const postVision = updateFieldVisionMemory(state);
  stepIntelReports(state, dt, postVision);
  checkLordOrderCompletion(state);

  // 4) End conditions check (Protagonist Death or Unification)
  const endObj = checkEndConditions(state);
  if (endObj) {
    events.ending = endObj;
  }

  return events;
}
