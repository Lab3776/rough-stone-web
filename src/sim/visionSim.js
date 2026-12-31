// ============================================================================
// Rough Stone - Vision & Fog of War Simulation (Pure Logic, No DOM/Canvas)
// RS-0005: Player-only knowledge, player-centered camera anchor (Protagonist
// or King), field vision circles, stale remembered base intel.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { getSquadAliveCount } from '../core/state.js';

function dist(x1, y1, x2, y2) {
  return Math.hypot(x2 - x1, y2 - y1);
}

/**
 * Returns the player character's general ID:
 * - protagonist mode: gen_protag
 * - king mode: ruler of playerFactionId (e.g. gen_aldric)
 */
export function getPlayerCharacterGeneralId(state) {
  if (!state) return null;
  if (state.mode === 'king') {
    const fac = state.factions?.[state.playerFactionId];
    if (fac?.rulerId && state.generals?.[fac.rulerId]) {
      return fac.rulerId;
    }
  }
  return state.protagonist?.generalId || null;
}

/**
 * Returns the squad that anchors the field camera (always centered on screen).
 * In King mode this is the King's own squad; in Protagonist mode the protagonist's squad.
 */
export function getFieldCameraAnchorSquad(state) {
  if (!state?.squads) return null;
  const charId = getPlayerCharacterGeneralId(state);
  const charGen = charId ? state.generals?.[charId] : null;
  if (charGen?.squadId && state.squads[charGen.squadId]) {
    return state.squads[charGen.squadId];
  }
  // Fallback: player squad or first alive allied squad
  const playerSq = Object.values(state.squads).find(
    (s) => s.isPlayerSquad && s.factionId === state.playerFactionId && getSquadAliveCount(state, s).generals > 0
  );
  if (playerSq) return playerSq;
  const sel = state.squads[state.selectedSquadId];
  if (sel) return sel;
  return (
    Object.values(state.squads).find(
      (s) => s.factionId === state.playerFactionId && getSquadAliveCount(state, s).generals > 0
    ) || Object.values(state.squads)[0] || null
  );
}

export function createInitialVisionState() {
  return {
    knownBases: {}, // baseId -> { owner, garrisonStatus, defendingSquadName, lastSeenDay, lastSeenSec }
    linkedAllyIds: [],
    allyLastSeen: {}, // squadId -> { squadId, name, x, y, seenAtSec, seenDay, spriteKey }
  };
}

export function ensureVisionState(state) {
  if (!state.vision || typeof state.vision !== 'object') {
    state.vision = createInitialVisionState();
  }
  if (!state.vision.knownBases || typeof state.vision.knownBases !== 'object') {
    state.vision.knownBases = {};
  }
  if (!Array.isArray(state.vision.linkedAllyIds)) {
    state.vision.linkedAllyIds = [];
  }
  if (!state.vision.allyLastSeen || typeof state.vision.allyLastSeen !== 'object') {
    state.vision.allyLastSeen = {};
  }
  return state.vision;
}

/**
 * Computes active field vision circles for the player.
 * Req 1: Player anchor squad's own vision circle.
 * (Req 2 will extend this with nearby linked allied squads.)
 */
export function computeFieldVisionSnapshot(state) {
  ensureVisionState(state);
  const anchor = getFieldCameraAnchorSquad(state);
  const sources = [];
  if (anchor) {
    sources.push({
      squadId: anchor.id,
      x: anchor.x,
      y: anchor.y,
      radius: TUNING.vision.fieldPlayerRadius,
      kind: 'player',
    });
  }
  return {
    anchorSquadId: anchor?.id || null,
    anchorX: anchor?.x ?? TUNING.field.mapWidth * 0.5,
    anchorY: anchor?.y ?? TUNING.field.mapHeight * 0.5,
    sources,
    linkedAllyIds: [],
  };
}

export function isPointInFieldVision(snapshot, x, y) {
  if (!snapshot || !snapshot.sources?.length) return false;
  for (const src of snapshot.sources) {
    if (dist(src.x, src.y, x, y) <= src.radius) {
      return true;
    }
  }
  return false;
}

/**
 * Determines whether a squad is currently visible on the field.
 * - Anchor squad: always visible.
 * - Enemy squads: visible ONLY if inside an active vision circle.
 * - Other allied squads: visible if inside an active vision circle (Req 2 adds link range).
 */
export function isSquadVisibleOnField(state, snapshot, squad) {
  if (!squad) return false;
  if (snapshot?.anchorSquadId && squad.id === snapshot.anchorSquadId) return true;
  return isPointInFieldVision(snapshot, squad.x, squad.y);
}

/**
 * Updates remembered base intel (ownership & garrison status) ONLY for bases
 * currently inside active vision. Bases outside vision retain their last-confirmed
 * stale info (or remain unknown if never seen).
 */
export function updateFieldVisionMemory(state) {
  const vision = ensureVisionState(state);
  const snapshot = computeFieldVisionSnapshot(state);
  vision.linkedAllyIds = snapshot.linkedAllyIds;

  const aliveSquads = Object.values(state.squads || {}).filter(
    (s) => getSquadAliveCount(state, s).generals > 0
  );

  for (const base of Object.values(state.bases || {})) {
    if (!isPointInFieldVision(snapshot, base.x, base.y)) continue;

    // Determine live garrison / defender presence inside vision
    let defendingSquad = null;
    for (const sq of aliveSquads) {
      if (
        sq.factionId === base.owner &&
        dist(sq.x, sq.y, base.x, base.y) <= TUNING.field.baseInteractRadius
      ) {
        defendingSquad = sq;
        break;
      }
    }
    const garrisonCount = defendingSquad ? getSquadAliveCount(state, defendingSquad).total : 0;
    vision.knownBases[base.id] = {
      owner: base.owner,
      garrisonCount,
      hasDefender: Boolean(defendingSquad),
      defendingSquadName: defendingSquad ? defendingSquad.name : null,
      lastSeenDay: state.day,
      lastSeenSec: Number((state.totalElapsedSec || 0).toFixed(2)),
    };
  }

  return snapshot;
}

/**
 * Computes base counts strictly from player-known (remembered) base intel.
 * Never reveals omniscient live ownership of unvisited/unobserved bases.
 */
export function getKnownFactionBaseSummary(state) {
  const vision = ensureVisionState(state);
  const counts = { azure: 0, crimson: 0, verdant: 0, neutral: 0, unknown: 0 };
  for (const base of Object.values(state.bases || {})) {
    const intel = vision.knownBases[base.id];
    if (!intel) {
      counts.unknown += 1;
    } else if (intel.owner && counts[intel.owner] !== undefined) {
      counts[intel.owner] += 1;
    } else {
      counts.neutral += 1;
    }
  }
  return counts;
}
