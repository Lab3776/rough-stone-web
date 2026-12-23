// ============================================================================
// Rough Stone - Field (Overworld) Simulation (Pure Logic, No DOM/Canvas)
// Handles free-movement marching, pause/speed, base proximity, day clock.
// (Req 3 adds AI world movement & contact; Req 8 adds base capture & unification)
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { getSquadAliveCount, pushLog } from '../core/state.js';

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
    if (callbacks.onNewDay) {
      callbacks.onNewDay(state);
    }
  }

  // Move all active squads freely toward their destination
  for (const squad of Object.values(state.squads)) {
    const alive = getSquadAliveCount(state, squad);
    if (alive.generals <= 0) continue;

    if (squad.battleCooldownSec > 0) {
      squad.battleCooldownSec = Math.max(0, squad.battleCooldownSec - dt);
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

  return events;
}
