// ============================================================================
// Rough Stone - Delayed & Vague Intel Reports (Pure Logic, No DOM/Canvas)
// RS-0005 Req 3: Retainer & spy reports arrive with realistic travel delay and
// deliberately vague info (never exact coordinates or exact unit counts).
// King mode increases report volume and qualitative richness (still no omniscience).
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { getSquadAliveCount, pushLog } from '../core/state.js';
import { isPointInFieldVision, isPointInSquadVision } from './visionSim.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function dist(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

const COMPASS_8 = ['東', '南東', '南', '南西', '西', '北西', '北', '北東'];

export function compassDirectionJa(dx, dy) {
  if (Math.hypot(dx, dy) < 1e-3) return '周辺';
  const ang = Math.atan2(dy, dx); // 0 = east, +PI/2 = south
  const idx = Math.round(ang / (Math.PI / 4));
  return COMPASS_8[((idx % 8) + 8) % 8];
}

export function roughScaleWord(totalUnits) {
  if (totalUnits < 16) return '小規模な部隊';
  if (totalUnits < 36) return '中規模の部隊';
  return '大軍';
}

export function findRegionLabel(state, x, y) {
  let nearest = null;
  let bestD = Infinity;
  for (const b of Object.values(state.bases || {})) {
    const d = dist(x, y, b.x, b.y);
    if (d < bestD) {
      bestD = d;
      nearest = b;
    }
  }
  if (!nearest) return '遠方';
  if (bestD <= 260) return `「${nearest.name}」付近`;
  const dir = compassDirectionJa(x - nearest.x, y - nearest.y);
  return `「${nearest.name}」の${dir}方`;
}

export function getReportProfile(state) {
  const cfg = TUNING.vision?.reports;
  if (state?.mode === 'king') return cfg.king;
  return cfg.protagonist;
}

export function createInitialIntelState() {
  return {
    pendingReports: [],
    reports: [],
    pollTimerSec: 1.5,
    subjectCooldowns: {},
    nextReportSeq: 1,
  };
}

export function ensureIntelState(state) {
  if (!state.intel || typeof state.intel !== 'object') {
    state.intel = createInitialIntelState();
  }
  if (!Array.isArray(state.intel.pendingReports)) state.intel.pendingReports = [];
  if (!Array.isArray(state.intel.reports)) state.intel.reports = [];
  if (typeof state.intel.pollTimerSec !== 'number') state.intel.pollTimerSec = 1.5;
  if (!state.intel.subjectCooldowns || typeof state.intel.subjectCooldowns !== 'object') {
    state.intel.subjectCooldowns = {};
  }
  if (typeof state.intel.nextReportSeq !== 'number') state.intel.nextReportSeq = 1;
  return state.intel;
}

function computeCourierDelay(profile, anchorX, anchorY, x, y) {
  const d = dist(anchorX, anchorY, x, y);
  const raw = profile.baseDelaySec + (d / 1000) * profile.delayPer1000Px;
  return Number(clamp(raw, profile.minDelaySec, profile.maxDelaySec).toFixed(2));
}

function computeJitteredApprox(x, y, jitterPx) {
  const ang = Math.random() * Math.PI * 2;
  const mag = jitterPx * (0.45 + Math.random() * 0.55);
  return {
    approxX: Math.round(clamp(x + Math.cos(ang) * mag, 80, TUNING.field.mapWidth - 80)),
    approxY: Math.round(clamp(y + Math.sin(ang) * mag, 80, TUNING.field.mapHeight - 80)),
  };
}

/**
 * Enqueues a delayed, vague intel report for an off-vision event.
 * Never includes exact coordinates or exact unit counts.
 */
export function enqueueDistantIntelEvent(state, visionSnapshot, event) {
  if (!state || !visionSnapshot || !event) return null;
  const intel = ensureIntelState(state);
  const profile = getReportProfile(state);
  const nowSec = state.totalElapsedSec || 0;

  // Never report events already directly inside player/linked squad vision
  if (isPointInSquadVision(visionSnapshot, event.x, event.y)) {
    return null;
  }

  const subjectKey = event.subjectKey || `${event.kind}_${event.baseId || event.squadId || 'misc'}`;
  const lastAt = intel.subjectCooldowns[subjectKey];
  if (lastAt !== undefined && nowSec - lastAt < profile.cooldownSameSubjectSec && !event.bypassCooldown) {
    return null;
  }

  const chance = event.kind === 'enemy_movement' ? profile.movementReportChance : profile.eventReportChance;
  if (!event.force && Math.random() > chance) {
    // Still set short cooldown so failed rolls don't immediately re-roll every tick
    intel.subjectCooldowns[subjectKey] = nowSec - profile.cooldownSameSubjectSec * 0.5;
    return null;
  }

  intel.subjectCooldowns[subjectKey] = nowSec;

  const isKing = state.mode === 'king';
  const sourceLabel = isKing ? '密偵' : '家臣';
  const delaySec = computeCourierDelay(profile, visionSnapshot.anchorX, visionSnapshot.anchorY, event.x, event.y);
  const { approxX, approxY } = computeJitteredApprox(event.x, event.y, profile.areaJitterPx);
  const regionLabel = event.regionLabel || findRegionLabel(state, event.x, event.y);
  const facShort = event.factionId ? state.factions?.[event.factionId]?.short || '敵' : '敵';
  const facName = event.factionId ? state.factions?.[event.factionId]?.name || '敵軍' : '敵軍';
  const scale = roughScaleWord(event.unitCount || 20);

  let text = '';
  if (event.kind === 'base_attack') {
    const baseName = event.baseName || '拠点';
    text = isKing
      ? `【密偵の急報】${facShort}軍の${scale}が「${baseName}」付近へ迫り攻勢中の模様`
      : `【家臣の伝令】「${baseName}」付近が敵に攻められているらしい…`;
  } else if (event.kind === 'base_captured') {
    const baseName = event.baseName || '拠点';
    text = isKing
      ? `【密偵報告】「${baseName}」が${facName}の手に落ちた模様`
      : `【伝聞】「${baseName}」の旗色が変わったらしい…`;
  } else if (event.kind === 'skirmish') {
    const facAShort = event.factionAId ? state.factions?.[event.factionAId]?.short || '某' : '某';
    const facBShort = event.factionBId ? state.factions?.[event.factionBId]?.short || '某' : '某';
    text = isKing
      ? `【密偵報告】${regionLabel}で${facAShort}軍と${facBShort}軍が交戦した模様（戦果未確認）`
      : `【伝令】遠方の${regionLabel}で交戦があったらしい`;
  } else {
    // enemy_movement
    const dirJa = event.directionJa || '周辺';
    const hasDistinctDest =
      profile.includeDestHint && event.destBaseName && !regionLabel.includes(event.destBaseName);
    const destHint = hasDistinctDest ? `（「${event.destBaseName}」方面）` : '';
    text = isKing
      ? `【密偵報告】${facShort}軍の${scale}が${regionLabel}から${dirJa}${destHint}へ向かった模様`
      : `【家臣の噂】${regionLabel}で敵影があり、${dirJa}へ向かったようだ`;
  }

  const report = {
    id: `rep_${intel.nextReportSeq++}`,
    kind: event.kind,
    sourceLabel,
    quality: isKing ? 'king_spy' : 'protagonist_retainer',
    hasFactionInfo: Boolean(profile.includeFaction),
    hasRoughScale: Boolean(profile.includeRoughScale && (event.kind === 'base_attack' || event.kind === 'enemy_movement')),
    hasDestHint: Boolean(profile.includeDestHint && event.destBaseName),
    subjectKey,
    createdAtSec: Number(nowSec.toFixed(2)),
    deliverAtSec: Number((nowSec + delaySec).toFixed(2)),
    delaySec,
    createdDay: state.day,
    deliveredAtSec: null,
    deliveredDay: null,
    text,
    regionLabel,
    directionJa: event.directionJa || null,
    approxX,
    approxY,
  };

  intel.pendingReports.push(report);
  return report;
}

/**
 * Advances courier delivery queue and periodically scouts distant off-vision
 * enemy movements and base threats.
 */
export function stepIntelReports(state, dt, visionSnapshot) {
  const intel = ensureIntelState(state);
  const profile = getReportProfile(state);
  const nowSec = state.totalElapsedSec || 0;
  const newlyDelivered = [];

  // 1) Deliver reports whose courier travel time has elapsed
  for (let i = intel.pendingReports.length - 1; i >= 0; i--) {
    const rep = intel.pendingReports[i];
    if (nowSec >= rep.deliverAtSec) {
      intel.pendingReports.splice(i, 1);
      rep.deliveredAtSec = Number(nowSec.toFixed(2));
      rep.deliveredDay = state.day;
      intel.reports.unshift(rep);
      newlyDelivered.push(rep);
      pushLog(state, rep.text, 'intel');
    }
  }
  const maxStored = TUNING.vision?.reports?.maxStoredReports ?? 24;
  if (intel.reports.length > maxStored) {
    intel.reports.length = maxStored;
  }

  // 2) Periodic distant scouting poll (base threats + enemy squad movements)
  intel.pollTimerSec -= dt;
  if (intel.pollTimerSec <= 0) {
    intel.pollTimerSec = profile.pollIntervalSec;
    let emitted = 0;

    // 2a) Check bases under attack or threat outside direct squad vision
    for (const base of Object.values(state.bases || {})) {
      if (emitted >= profile.maxPerPoll) break;
      if (isPointInSquadVision(visionSnapshot, base.x, base.y)) continue;

      let threateningEnemy = null;
      if (base.captureProgress > 0 && base.capturingFaction && base.capturingFaction !== state.playerFactionId) {
        threateningEnemy = Object.values(state.squads || {}).find(
          (sq) =>
            sq.factionId === base.capturingFaction &&
            getSquadAliveCount(state, sq).generals > 0 &&
            dist(sq.x, sq.y, base.x, base.y) <= TUNING.field.baseInteractRadius + 24
        );
      } else if (base.owner === state.playerFactionId || base.owner === null) {
        threateningEnemy = Object.values(state.squads || {}).find(
          (sq) =>
            sq.factionId !== state.playerFactionId &&
            getSquadAliveCount(state, sq).generals > 0 &&
            dist(sq.x, sq.y, base.x, base.y) <= 170
        );
      }

      if (threateningEnemy) {
        const rep = enqueueDistantIntelEvent(state, visionSnapshot, {
          kind: 'base_attack',
          subjectKey: `base_attack_${base.id}`,
          x: base.x,
          y: base.y,
          baseId: base.id,
          baseName: base.name,
          factionId: threateningEnemy.factionId,
          unitCount: getSquadAliveCount(state, threateningEnemy).total,
        });
        if (rep) emitted++;
      }
    }

    // 2b) Check moving enemy squads outside vision
    const enemySquads = Object.values(state.squads || {}).filter(
      (sq) =>
        sq.factionId !== state.playerFactionId &&
        getSquadAliveCount(state, sq).generals > 0 &&
        !isPointInFieldVision(visionSnapshot, sq.x, sq.y)
    );
    // Rotate order slightly so different fronts get reported across polls
    const offset = enemySquads.length > 0 ? intel.nextReportSeq % enemySquads.length : 0;
    for (let k = 0; k < enemySquads.length && emitted < profile.maxPerPoll; k++) {
      const sq = enemySquads[(k + offset) % enemySquads.length];
      let dx = sq.vx || 0;
      let dy = sq.vy || 0;
      if (Math.hypot(dx, dy) < 2 && sq.targetX !== null && sq.targetY !== null) {
        dx = sq.targetX - sq.x;
        dy = sq.targetY - sq.y;
      }
      if (Math.hypot(dx, dy) < 2) continue;

      const destBase = sq.targetBaseId ? state.bases?.[sq.targetBaseId] : null;
      const rep = enqueueDistantIntelEvent(state, visionSnapshot, {
        kind: 'enemy_movement',
        subjectKey: `move_${sq.id}`,
        x: sq.x,
        y: sq.y,
        squadId: sq.id,
        factionId: sq.factionId,
        unitCount: getSquadAliveCount(state, sq).total,
        directionJa: compassDirectionJa(dx, dy),
        destBaseName: destBase ? destBase.name : null,
      });
      if (rep) emitted++;
    }
  }

  return newlyDelivered;
}

/**
 * Returns active faint rough-area rumor ripples for recently delivered reports.
 */
export function getActiveRumorMarkers(state) {
  const intel = ensureIntelState(state);
  const nowSec = state.totalElapsedSec || 0;
  const dur = TUNING.vision?.reports?.rumorMarkerDurationSec ?? 18.0;
  const out = [];
  for (const rep of intel.reports) {
    if (rep.deliveredAtSec === null || rep.deliveredAtSec === undefined) continue;
    const age = Math.max(0, nowSec - rep.deliveredAtSec);
    if (age >= dur) continue;
    out.push({
      id: rep.id,
      kind: rep.kind,
      x: rep.approxX,
      y: rep.approxY,
      regionLabel: rep.regionLabel,
      alpha: Number(clamp(0.72 * (1 - age / dur), 0, 0.72).toFixed(3)),
      ageSec: Number(age.toFixed(2)),
    });
  }
  return out;
}
