// ============================================================================
// Rough Stone - Real-Time 55 vs 55 Battle Simulation (Pure Logic, No DOM/Canvas)
// Dragon Force mass melee + Mobile Legends direct protagonist controls + Auto.
// Coordinate contract (SPEC §2):
//   - Allies (Blue outline) start BOTTOM-LEFT and push toward TOP-RIGHT.
//   - Enemies (Red outline) start TOP-RIGHT and push toward BOTTOM-LEFT.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { TROOP_TYPES } from '../data/worldData.js';
import { evaluateBaseDefenseRetreat } from './defenseRetreat.js';
import {
  computeGeneralDerivedStats,
  computeSoldierStatsForGeneral,
  applyGeneralLevelUp,
  applyManualStatAllocation,
  formatGainsText,
  STAT_META,
} from '../core/stats.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

export function getTriangleMultiplier(attackerTroopId, defenderTroopId) {
  const atk = TROOP_TYPES[attackerTroopId];
  const def = TROOP_TYPES[defenderTroopId];
  if (!atk || !def) return { mult: 1.0, tag: 'normal' };

  const aId = atk.id === 'guard' ? 'spear' : atk.id;
  const dId = def.id === 'guard' ? 'spear' : def.id;

  // Heavy & Mage matchup rules (RS-0002 Req 6)
  // 重装は物理・弓に強く魔道に弱い / 魔道は重装に強く騎馬に弱い
  if (aId === 'mage' && dId === 'heavy') {
    return { mult: TUNING.battle.mageVsHeavyBonus, tag: 'strong' };
  }
  if (dId === 'heavy') {
    if (aId === 'archer') {
      return { mult: TUNING.battle.heavyVsArcherResist, tag: 'weak' };
    }
    if (aId === 'spear' || aId === 'cavalry') {
      return { mult: TUNING.battle.heavyVsPhysicalResist, tag: 'weak' };
    }
  }
  if (aId === 'cavalry' && dId === 'mage') {
    return { mult: TUNING.battle.cavalryVsMageBonus, tag: 'strong' };
  }
  if (aId === 'mage' && dId === 'cavalry') {
    return { mult: TUNING.battle.mageVsCavalryPenalty, tag: 'weak' };
  }

  // Classic weapon triangle: 槍 > 騎馬 > 弓 > 槍
  if (
    (aId === 'spear' && dId === 'cavalry') ||
    (aId === 'cavalry' && dId === 'archer') ||
    (aId === 'archer' && dId === 'spear')
  ) {
    return { mult: TUNING.battle.triangleAdvantage, tag: 'strong' };
  }
  if (
    (aId === 'cavalry' && dId === 'spear') ||
    (aId === 'archer' && dId === 'cavalry') ||
    (aId === 'spear' && dId === 'archer')
  ) {
    return { mult: TUNING.battle.triangleDisadvantage, tag: 'weak' };
  }
  return { mult: 1.0, tag: 'normal' };
}

function getAttackRange(troopId, isGeneral) {
  const tr = TROOP_TYPES[troopId] || TROOP_TYPES.spear;
  if (tr.range === 'archer') return isGeneral ? TUNING.battle.attackRangeArcher + 15 : TUNING.battle.attackRangeArcher;
  if (tr.range === 'mage') return isGeneral ? TUNING.battle.attackRangeMage + 15 : TUNING.battle.attackRangeMage;
  if (tr.range === 'dragon') return TUNING.battle.attackRangeDragon;
  if (tr.range === 'spear') return isGeneral ? TUNING.battle.attackRangeSpear + 6 : TUNING.battle.attackRangeSpear;
  return isGeneral ? TUNING.battle.attackRangeMelee + 8 : TUNING.battle.attackRangeMelee;
}

/**
 * Creates a full battle instance from two field squads (or a 55v55 stress fixture).
 */
export function createBattleInstance(state, allySquadId, enemySquadId, options = {}) {
  const allySquad = state.squads[allySquadId];
  const enemySquad = state.squads[enemySquadId];
  const units = [];
  let nextUid = 1;

  const spawnSquad = (squad, side, fillFull55 = false) => {
    const isAlly = side === 'ally';
    const origin = isAlly ? TUNING.battle.allySpawnOrigin : TUNING.battle.enemySpawnOrigin;
    // Perpendicular vector to diagonal (bottom-left -> top-right)
    // Forward vector for ally is (+0.85, -0.52); perpendicular is (+0.52, +0.85)
    const fwdX = isAlly ? 0.85 : -0.85;
    const fwdY = isAlly ? -0.52 : 0.52;
    const perpX = 0.52;
    const perpY = 0.85;

    let genIds = squad
      ? squad.generalIds.filter((gid) => state.generals[gid]?.status === 'alive').slice(0, TUNING.battle.maxGeneralsPerSquad)
      : [];

    // For 55v55 benchmark mode, pad up to 5 generals x 10 soldiers if requested
    const mockTemplates = [
      { id: 'mock_1', name: '親衛槍将', spriteKey: 'blonde_lancer', primaryRole: 'tank', secondaryRole: 'fighter', troopType: 'heavy', preferredTroop: 'heavy' },
      { id: 'mock_2', name: '影刃騎将', spriteKey: 'viking_axe', primaryRole: 'assassin', secondaryRole: 'fighter', troopType: 'cavalry', preferredTroop: 'cavalry' },
      { id: 'mock_3', name: '長弓隊将', spriteKey: 'green_archer', primaryRole: 'marksman', secondaryRole: 'assassin', troopType: 'archer', preferredTroop: 'archer' },
      { id: 'mock_4', name: '紫炎魔導', spriteKey: 'purple_mage', primaryRole: 'mage', secondaryRole: 'support', troopType: 'mage', preferredTroop: 'mage' },
      { id: 'mock_5', name: '聖癒司祭', spriteKey: 'white_cleric', primaryRole: 'support', secondaryRole: 'mage', troopType: 'archer', preferredTroop: 'archer' },
    ];

    const entries = genIds.map((gid) => ({ gen: state.generals[gid], isMock: false }));
    if (fillFull55) {
      let mIdx = 0;
      while (entries.length < 5) {
        const tmpl = mockTemplates[mIdx++ % mockTemplates.length];
        entries.push({
          isMock: true,
          gen: {
            id: `${side}_${tmpl.id}_${mIdx}`,
            name: tmpl.name,
            isProtagonist: false,
            spriteKey: tmpl.spriteKey,
            primaryRole: tmpl.primaryRole,
            secondaryRole: tmpl.secondaryRole,
            troopType: tmpl.troopType,
            preferredTroop: tmpl.preferredTroop,
            soldiers: 10,
            level: 2,
            xp: 0,
            nextXp: TUNING.growth.xpBaseToLevel,
            unspentStatPoints: 0,
            might: 52,
            leadership: 54,
            intelligence: 56,
            charm: 52,
            vitality: 56,
            growthRates: { might: 55, leadership: 55, intelligence: 55, charm: 50, vitality: 55 },
            aggression: 65,
            loyalty: 75,
          },
        });
      }
    }

    const n = entries.length;
    const playerCharId =
      state.mode === 'king'
        ? state.factions?.[state.playerFactionId]?.rulerId
        : state.protagonist?.generalId;

    // Place player character (Protagonist or King) in the center slot of the allied formation
    if (isAlly && n > 1) {
      const pIdx = entries.findIndex((e) => e.gen.id === playerCharId || e.gen.isProtagonist);
      const midIdx = Math.floor(n / 2);
      if (pIdx >= 0 && pIdx !== midIdx) {
        const tmp = entries[midIdx];
        entries[midIdx] = entries[pIdx];
        entries[pIdx] = tmp;
      }
    }

    entries.forEach(({ gen, isMock }, idx) => {
      const isPlayerHero = Boolean(
        isAlly && (state.mode === 'king' ? gen.id === playerCharId : gen.isProtagonist)
      );
      const isBack = isBacklineRole(gen.primaryRole || 'fighter');
      const laneOffset = (idx - (n - 1) / 2) * (isBack ? 54 : 82);
      const roleDepthShift = isBack ? -54 : 12;
      const gx = clamp(origin.x + fwdX * roleDepthShift + perpX * laneOffset, 90, TUNING.battle.arenaWidth - 90);
      const gy = clamp(origin.y + fwdY * roleDepthShift + perpY * laneOffset, 90, TUNING.battle.arenaHeight - 90);
      const tr = TROOP_TYPES[gen.troopType] || TROOP_TYPES.spear;
      const prefAtk = gen.troopType === gen.preferredTroop ? TUNING.battle.preferredTroopAtkBonus : 1.0;
      const prefDef = gen.troopType === gen.preferredTroop ? TUNING.battle.preferredTroopDefBonus : 1.0;
      const derived = computeGeneralDerivedStats(gen);
      const soldierStats = computeSoldierStatsForGeneral(gen, tr);

      const genUnitId = nextUid++;
      units.push({
        uid: genUnitId,
        side, // 'ally' | 'enemy'
        originalSide: side,
        isGeneral: true,
        isProtagonist: isPlayerHero,
        isMock,
        generalId: gen.id,
        name: gen.name,
        spriteKey: gen.spriteKey,
        primaryRole: gen.primaryRole || 'fighter',
        secondaryRole: gen.secondaryRole || 'tank',
        troopType: gen.troopType,
        x: gx,
        y: gy,
        vx: 0,
        vy: 0,
        facingX: fwdX,
        level: gen.level || 1,
        xp: gen.xp || 0,
        nextXp: gen.nextXp || TUNING.growth.xpBaseToLevel,
        unspentStatPoints: gen.unspentStatPoints || 0,
        might: gen.might ?? 44,
        leadership: gen.leadership ?? 44,
        intelligence: gen.intelligence ?? 52,
        charm: gen.charm ?? 46,
        vitality: gen.vitality ?? 52,
        equipment: Array.isArray(gen.equipment) ? [...gen.equipment] : [],
        passives: { ...derived.passives },
        shieldTriggered: false,
        growthRates: gen.growthRates ? { ...gen.growthRates } : { might: 55, leadership: 55, intelligence: 50, charm: 50, vitality: 55 },
        prefAtk,
        prefDef,
        levelUpsInBattle: [],
        hp: derived.maxHp,
        maxHp: derived.maxHp,
        atk: Math.round(derived.atk * prefAtk),
        def: Math.round(derived.def * prefDef),
        magicAtk: Math.round(derived.magicAtk * prefAtk),
        speed:
          TUNING.battle.generalMoveSpeed *
          tr.speed *
          (gen.isProtagonist ? TUNING.battle.protagonistSpeedBonus : 1) *
          (1 + (derived.passives?.moveSpeedPct || 0)),
        range: getAttackRange(gen.troopType, true),
        attackCd: Math.random() * 0.35,
        hitFlash: 0,
        alive: true,
        aggression: gen.aggression ?? 60,
        loyalty: gen.loyalty ?? 70,
        defected: false,
        recklessMode: false,
        escaped: false,
        retreatChecked: false,
        retreatIgnored: false,
        atkBuffTimer: 0,
        atkBuffMult: 1,
        stunTimer: 0,
        shieldBuffTimer: 0,
        roleSkillCd: 2.0 + Math.random() * 2.5,
        kills: 0,
        shoutText: '',
        shoutTimer: 0,
        homeX: gx,
        homeY: gy,
        leaderUid: genUnitId,
        isDragon: false,
        isElite: tr.isElite || false,
      });

      const soldierCount = fillFull55 ? 10 : Math.min(tr.maxCount, Math.max(0, gen.soldiers));
      for (let s = 0; s < soldierCount; s++) {
        const row = Math.floor(s / 5);
        const col = (s % 5) - 2;
        const forwardShift = (row === 0 ? 52 : 22) + (Math.random() - 0.5) * 10;
        const sideShift = col * 24 + (Math.random() - 0.5) * 8;
        const sx = clamp(gx + fwdX * forwardShift + perpX * sideShift, 60, TUNING.battle.arenaWidth - 60);
        const sy = clamp(gy + fwdY * forwardShift + perpY * sideShift, 60, TUNING.battle.arenaHeight - 60);

        units.push({
          uid: nextUid++,
          side,
          originalSide: side,
          isGeneral: false,
          isProtagonist: false,
          isMock,
          generalId: gen.id,
          name: `${tr.name}`,
          spriteKey: tr.spriteKey,
          troopType: tr.id,
          x: sx,
          y: sy,
          vx: 0,
          vy: 0,
          facingX: fwdX,
          hp: soldierStats.hp,
          maxHp: soldierStats.hp,
          atk: soldierStats.atk,
          def: soldierStats.def,
          speed: TUNING.battle.soldierMoveSpeed * tr.speed,
          range: getAttackRange(tr.id, false),
          attackCd: Math.random() * 0.5,
          hitFlash: 0,
          alive: true,
          escaped: false,
          atkBuffTimer: 0,
          atkBuffMult: 1,
          stunTimer: 0,
          shieldBuffTimer: 0,
          kills: 0,
          leaderUid: genUnitId,
          offsetFwd: forwardShift,
          offsetPerp: sideShift,
          isDragon: Boolean(tr.isDragon),
          isElite: Boolean(tr.isElite),
          isHeavy: Boolean(tr.isHeavy),
          isMage: Boolean(tr.isMage),
        });
      }
    });
  };

  spawnSquad(allySquad, 'ally', Boolean(options.fillFull55));
  spawnSquad(enemySquad, 'enemy', Boolean(options.fillFull55));

  const protagUnit = units.find((u) => u.isProtagonist) || units.find((u) => u.side === 'ally' && u.isGeneral) || null;
  const initialAllyCount = units.filter((u) => u.side === 'ally').length;
  const initialEnemyCount = units.filter((u) => u.side === 'enemy').length;

  return {
    allySquadId,
    enemySquadId,
    allyName: allySquad?.name || '味方軍',
    enemyName: enemySquad?.name || '敵軍',
    fieldIntentAlly: options.allyIntent || null,
    fieldIntentEnemy: options.enemyIntent || null,
    allyDefendingBase: Boolean(options.allyIntent?.isBaseDefending),
    enemyDefendingBase: Boolean(options.enemyIntent?.isBaseDefending),
    initialAllyCount,
    initialEnemyCount,
    isMock: Boolean(options.isMock || options.fillFull55),
    order: 'auto', // 'auto' | 'attack' | 'defend' | 'retreat'
    autoProtagonist: true,
    manualOverrideTimer: 0,
    timeRemaining: TUNING.battle.durationSec,
    elapsedSec: 0,
    pushGauge: 0, // -100..+100 (+ = allies pushing toward top-right)
    rebellionTimer: TUNING.battle.rebellionCheckIntervalSec,
    units,
    protagonistUid: protagUnit ? protagUnit.uid : null,
    projectiles: [],
    effects: [],
    popups: [],
    shakeTimer: 0,
    shakeMag: 0,
    skillCooldowns: {
      attack: 0,
      cleave: 0,
      dash: 0,
      rally: 0,
    },
    input: {
      moveX: 0,
      moveY: 0,
      attackRequested: false,
      skillRequested: null, // 'cleave' | 'dash' | 'rally' | null
    },
    finished: false,
    outcome: null, // { winner: 'ally'|'enemy'|'draw', pushRatio, reason, casualties, defectedGenerals }
    defectedGenerals: [],
    levelUpEvents: [],
    roleEvents: [],
    retreatIgnoredGenerals: [],
    escapedAllyCount: 0,
    escapedAllyGenerals: [],
    escapedEnemyCount: 0,
    escapedEnemyGenerals: [],
    enemyRetreating: false,
    enemyRetreatDecision: null,
    pursuitCasualties: 0,
    rearguardPerformed: false,
    rearguardSavedCount: 0,
    rearguardEngagements: 0,
    protagonistSoloEscaped: false,
    retreatOnlyRecklessTimer: 0,
    soundEvents: [],
  };
}

function addPopup(battle, x, y, text, color = '#ffffff', scale = 1) {
  if (battle.popups.length > 75) battle.popups.shift();
  battle.popups.push({ x, y, text, color, scale, life: 0.78, maxLife: 0.78 });
}

function addEffect(battle, eff) {
  if (battle.effects.length > 90) battle.effects.shift();
  battle.effects.push(eff);
}

function triggerShake(battle, mag, duration = 0.22) {
  battle.shakeMag = Math.max(battle.shakeMag, mag);
  battle.shakeTimer = Math.max(battle.shakeTimer, duration);
}

function syncBattleGeneralCombatStats(battle, genUnit) {
  const derived = computeGeneralDerivedStats(genUnit);
  genUnit.maxHp = derived.maxHp;
  genUnit.atk = Math.round(derived.atk * (genUnit.prefAtk || 1));
  genUnit.def = Math.round(derived.def * (genUnit.prefDef || 1));
  genUnit.magicAtk = Math.round(derived.magicAtk * (genUnit.prefAtk || 1));

  // Also refresh commanding general's living soldiers immediately (leadership-linked!)
  if (battle && battle.units) {
    const tr = TROOP_TYPES[genUnit.troopType] || TROOP_TYPES.spear;
    const sStats = computeSoldierStatsForGeneral(genUnit, tr);
    for (const s of battle.units) {
      if (!s.alive || s.isGeneral || s.leaderUid !== genUnit.uid) continue;
      const hpDelta = Math.max(0, sStats.hp - s.maxHp);
      s.maxHp = sStats.hp;
      if (hpDelta > 0) s.hp = Math.min(s.maxHp, s.hp + hpDelta);
      s.atk = sStats.atk;
      s.def = sStats.def;
    }
  }
}

export function grantBattleXpToGeneral(battle, genUnit, xpAmount) {
  if (!genUnit || !genUnit.alive || !genUnit.isGeneral || xpAmount <= 0) return;
  genUnit.xp = (genUnit.xp || 0) + Math.round(xpAmount);
  while (genUnit.xp >= genUnit.nextXp) {
    genUnit.xp -= genUnit.nextXp;
    const res = applyGeneralLevelUp(genUnit, { isProtagonist: genUnit.isProtagonist });
    syncBattleGeneralCombatStats(battle, genUnit);
    const gainsText = formatGainsText(res.gains);
    const ev = {
      generalId: genUnit.generalId,
      name: genUnit.name,
      isProtagonist: genUnit.isProtagonist,
      level: res.level,
      gains: res.gains,
      gainsText,
      aiAllocatedStat: res.aiAllocatedStat,
      unspentStatPoints: genUnit.unspentStatPoints || 0,
    };
    genUnit.levelUpsInBattle.push(ev);
    battle.levelUpEvents.push(ev);

    addEffect(battle, {
      type: 'ring',
      x: genUnit.x,
      y: genUnit.y - 14,
      radius: 76,
      color: '#ffe066',
      life: 0.55,
      maxLife: 0.55,
    });
    addPopup(
      battle,
      genUnit.x,
      genUnit.y - 68,
      `LV UP! Lv.${res.level} ${gainsText}`,
      '#ffe875',
      genUnit.isProtagonist ? 1.38 : 1.15
    );
    if (genUnit.isProtagonist) {
      genUnit.shoutText = `Lv.${res.level}に成長！(${gainsText})`;
      genUnit.shoutTimer = 2.6;
      battle.soundEvents.push('levelup');
    }
  }
}

export function allocateProtagonistBattleStat(battle, statKey) {
  if (!battle || !battle.protagonistUid) return { ok: false, error: '主人公ユニットが見つかりません。' };
  const protag = battle.units.find((u) => u.uid === battle.protagonistUid);
  if (!protag) return { ok: false, error: '主人公が見つかりません。' };
  const res = applyManualStatAllocation(protag, statKey);
  if (!res.ok) return res;
  syncBattleGeneralCombatStats(battle, protag);
  addEffect(battle, {
    type: 'ring',
    x: protag.x,
    y: protag.y - 14,
    radius: 54,
    color: STAT_META[statKey].color,
    life: 0.35,
    maxLife: 0.35,
  });
  addPopup(battle, protag.x, protag.y - 58, `${res.statName}+${res.gain}!`, STAT_META[statKey].color, 1.28);
  battle.soundEvents.push('levelup');
  return res;
}

function dealDamage(battle, attacker, target, mult = 1.0, forceKnockback = 0, options = {}) {
  if (!target.alive) return 0;
  const tri = getTriangleMultiplier(attacker.troopType, target.troopType);
  const buff = attacker.atkBuffTimer > 0 ? attacker.atkBuffMult : 1.0;

  // MOBA equipment passives: critical strike, damage reduction, lifesteal, thorns, emergency shield
  const atkPassives = attacker.passives || {};
  const defPassives = target.passives || {};
  let isCrit = false;
  let critFactor = 1.0;
  if (atkPassives.critChance > 0 && Math.random() < atkPassives.critChance) {
    isCrit = true;
    critFactor = atkPassives.critMult || 1.5;
  }
  const reduceFactor = Math.max(
    0.45,
    1 - (defPassives.dmgReducePct || 0) - (target.shieldBuffTimer > 0 ? 0.25 : 0)
  );

  const raw = (attacker.atk * buff * mult * tri.mult * critFactor - target.def * 0.42) * reduceFactor;
  const dmg = Math.max(3, Math.round(raw * (0.9 + Math.random() * 0.2)));

  target.hp -= dmg;
  target.hitFlash = TUNING.battle.hitFlashSec;

  // Lifesteal passive
  if (atkPassives.lifesteal > 0 && attacker.alive && !options.isReflect) {
    const heal = Math.max(1, Math.round(dmg * atkPassives.lifesteal));
    attacker.hp = Math.min(attacker.maxHp, attacker.hp + heal);
  }

  // Emergency shield passive (triggers once when HP drops below 35%)
  if (
    target.hp > 0 &&
    !target.shieldTriggered &&
    defPassives.emergencyShieldRatio > 0 &&
    target.hp <= target.maxHp * 0.35
  ) {
    target.shieldTriggered = true;
    const shieldHeal = Math.round(target.maxHp * defPassives.emergencyShieldRatio);
    target.hp = Math.min(target.maxHp, target.hp + shieldHeal);
    addEffect(battle, { type: 'ring', x: target.x, y: target.y - 16, radius: 56, color: '#63e6ff', life: 0.45, maxLife: 0.45 });
    addPopup(battle, target.x, target.y - 60, `聖障壁 +${shieldHeal}`, '#7cf2ff', 1.2);
  }

  // Thorns passive (reflect melee hits)
  if (!options.isReflect && !options.isRanged && defPassives.thorns > 0 && attacker.alive) {
    const reflectDmg = Math.max(2, Math.round(dmg * defPassives.thorns));
    attacker.hp -= reflectDmg;
    addPopup(battle, attacker.x, attacker.y - 44, `反射${reflectDmg}`, '#ffaa66', 0.9);
    if (attacker.hp <= 0) {
      attacker.hp = 0;
      attacker.alive = false;
    }
  }

  if (forceKnockback > 0) {
    const dx = target.x - attacker.x;
    const dy = target.y - attacker.y;
    const d = Math.max(1, Math.hypot(dx, dy));
    target.x = clamp(target.x + (dx / d) * forceKnockback, 40, TUNING.battle.arenaWidth - 40);
    target.y = clamp(target.y + (dy / d) * forceKnockback, 40, TUNING.battle.arenaHeight - 40);
  }

  const color = isCrit
    ? '#ff9d2e'
    : tri.tag === 'strong'
    ? '#ffdf5e'
    : tri.tag === 'weak'
    ? '#9db0c9'
    : attacker.side === 'ally'
    ? '#74d1ff'
    : '#ff7e8a';
  const label = isCrit ? `${dmg} CRIT!` : tri.tag === 'strong' ? `${dmg}!` : `${dmg}`;
  addPopup(battle, target.x + (Math.random() - 0.5) * 16, target.y - 36, label, color, isCrit ? 1.28 : tri.tag === 'strong' ? 1.18 : 0.95);

  if (target.hp <= 0) {
    target.hp = 0;
    target.alive = false;
    attacker.kills += 1;
    if (battle.order === 'retreat' && target.side === 'ally') {
      battle.pursuitCasualties = (battle.pursuitCasualties || 0) + 1;
    }
    addEffect(battle, {
      type: 'burst',
      x: target.x,
      y: target.y - 16,
      radius: target.isGeneral ? 44 : 20,
      color: target.side === 'ally' ? '#3b9eff' : '#ff4757',
      life: 0.35,
      maxLife: 0.35,
    });
    if (target.isGeneral) {
      triggerShake(battle, 7, 0.28);
      addPopup(battle, target.x, target.y - 54, `${target.name} 撃破!`, '#ffd24d', 1.35);
    }
    // MOBA-style in-battle XP: killer's general gets full kill XP, nearby allied generals get assist XP
    const killerGen = attacker.isGeneral
      ? attacker
      : battle.units.find((u) => u.uid === attacker.leaderUid && u.alive);
    const killXp = target.isGeneral ? TUNING.growth.xpPerGeneralKill : TUNING.growth.xpPerKill;
    if (killerGen && killerGen.alive) {
      grantBattleXpToGeneral(battle, killerGen, killXp);
    }
    for (const allyGen of battle.units) {
      if (!allyGen.alive || !allyGen.isGeneral || allyGen.side !== attacker.side) continue;
      if (killerGen && allyGen.uid === killerGen.uid) continue;
      if (dist(allyGen.x, allyGen.y, target.x, target.y) <= TUNING.growth.assistXpRadius) {
        grantBattleXpToGeneral(battle, allyGen, TUNING.growth.xpPerAssist);
      }
    }
  }
  return dmg;
}

function isOnField(u) {
  return Boolean(u && u.alive && !u.escaped);
}

export function isInAllyEscapeZone(x, y) {
  const m = TUNING.battle.retreat.escapeEdgeMargin;
  return x <= m || y >= TUNING.battle.arenaHeight - m;
}

export function isInEnemyEscapeZone(x, y) {
  const m = TUNING.battle.retreat.escapeEdgeMargin;
  return x >= TUNING.battle.arenaWidth - m || y <= m;
}

function findNearestEnemy(battle, unit, maxSearch = Infinity) {
  let best = null;
  let bestD = maxSearch;
  for (const other of battle.units) {
    if (!isOnField(other) || other.side === unit.side) continue;
    const d = dist(unit.x, unit.y, other.x, other.y);
    if (d < bestD) {
      bestD = d;
      best = other;
    }
  }
  return { target: best, distance: bestD };
}

function isBacklineRole(role) {
  return role === 'support' || role === 'mage' || role === 'marksman';
}

/**
 * RS-0003 Req 4: Extreme outlier predicate.
 * Only rare extreme personalities (aggression >= 88 && intelligence <= 32 — 2 of 18 generals)
 * disobey orders or break away from allied cohesion.
 */
export function isOutlierGeneral(u) {
  if (!u || !u.isGeneral || u.isProtagonist) return false;
  return (
    (u.aggression ?? 50) >= TUNING.battle.aiRecklessAggression &&
    (u.intelligence ?? 50) <= TUNING.battle.aiRecklessMaxInt
  );
}

export function computeTeamAnchors(battle, side) {
  const isAlly = side === 'ally';
  const fwdX = isAlly ? 0.85 : -0.85;
  const fwdY = isAlly ? -0.52 : 0.52;
  const backX = -fwdX;
  const backY = -fwdY;
  const perpX = 0.52;
  const perpY = 0.85;

  let gxSum = 0, gySum = 0, gWeight = 0;
  let fxSum = 0, fySum = 0, fWeight = 0;
  let nonOutlierCount = 0;

  for (const u of battle.units) {
    if (!isOnField(u) || !u.isGeneral || u.side !== side) continue;
    if (isOutlierGeneral(u)) continue;
    const w = u.isProtagonist ? 2.2 : 1.0;
    gxSum += u.x * w;
    gySum += u.y * w;
    gWeight += w;
    nonOutlierCount++;
    if (!isBacklineRole(u.primaryRole || 'fighter')) {
      fxSum += u.x * w;
      fySum += u.y * w;
      fWeight += w;
    }
  }

  // Fallback if only outliers or soldiers remain
  if (gWeight <= 0) {
    for (const u of battle.units) {
      if (!isOnField(u) || u.side !== side) continue;
      const w = u.isGeneral ? 2.0 : 0.3;
      gxSum += u.x * w;
      gySum += u.y * w;
      gWeight += w;
    }
  }
  if (gWeight <= 0) return null;

  const groupCenter = { x: gxSum / gWeight, y: gySum / gWeight };
  const frontlineCenter = fWeight > 0 ? { x: fxSum / fWeight, y: fySum / fWeight } : { ...groupCenter };
  return {
    groupCenter,
    frontlineCenter,
    nonOutlierCount,
    fwdX,
    fwdY,
    backX,
    backY,
    perpX,
    perpY,
  };
}

function findCohesiveEnemyTarget(battle, unit, anchor) {
  let best = null;
  let bestScore = Infinity;
  for (const other of battle.units) {
    if (!isOnField(other) || other.side === unit.side) continue;
    const dSelf = dist(unit.x, unit.y, other.x, other.y);
    const dGroup = anchor ? dist(other.x, other.y, anchor.groupCenter.x, anchor.groupCenter.y) : dSelf;
    // Strongly prefer enemies engaged near our allied group; still react to immediate threats
    const score = dSelf <= unit.range + 45 ? dSelf * 0.65 : dSelf + dGroup * 0.6;
    if (score < bestScore) {
      bestScore = score;
      best = other;
    }
  }
  return best ? { target: best, distance: dist(unit.x, unit.y, best.x, best.y) } : { target: null, distance: Infinity };
}

function findThreatenedAllyAndAttacker(battle, protector) {
  let bestThreat = null;
  let bestAlly = null;
  let bestScore = -Infinity;
  const triggerD = TUNING.battle.tankCoverTriggerDist || 175;

  for (const ally of battle.units) {
    if (!isOnField(ally) || !ally.isGeneral || ally.side !== protector.side || ally.uid === protector.uid) continue;
    if (isOutlierGeneral(ally)) continue;
    const hpRatio = ally.maxHp > 0 ? ally.hp / ally.maxHp : 1;
    const needsCover = isBacklineRole(ally.primaryRole) || hpRatio < 0.62;
    if (!needsCover) continue;

    for (const foe of battle.units) {
      if (!isOnField(foe) || foe.side === protector.side) continue;
      const dFoeToAlly = dist(foe.x, foe.y, ally.x, ally.y);
      if (dFoeToAlly > triggerD) continue;
      const dProt = dist(protector.x, protector.y, foe.x, foe.y);
      if (dProt > 360) continue;
      const score = (foe.isGeneral ? 140 : 40) + (1 - hpRatio) * 120 - dFoeToAlly * 0.6 - dProt * 0.25;
      if (score > bestScore) {
        bestScore = score;
        bestThreat = foe;
        bestAlly = ally;
      }
    }
  }
  return { ally: bestAlly, threat: bestThreat };
}

function findAssassinTarget(battle, unit, anchor = null, isOutlier = false) {
  let best = null;
  let bestScore = -Infinity;
  const maxLeash = TUNING.battle.assassinLeashDist || 235;
  for (const other of battle.units) {
    if (!isOnField(other) || other.side === unit.side) continue;
    // Non-outlier assassins only dive enemy backliners near the teamfight (no solo wandering across the map)
    if (!isOutlier && anchor) {
      const dFromGroup = dist(other.x, other.y, anchor.groupCenter.x, anchor.groupCenter.y);
      if (dFromGroup > maxLeash) continue;
    }
    const d = dist(unit.x, unit.y, other.x, other.y);
    let score = -d * 0.35;
    if (other.isGeneral) {
      score += 220;
      if (isBacklineRole(other.primaryRole)) score += 260;
      const hpRatio = other.maxHp > 0 ? other.hp / other.maxHp : 1;
      score += (1 - hpRatio) * 150;
    } else if (other.troopType === 'archer' || other.troopType === 'mage') {
      score += 90;
    }
    if (score > bestScore) {
      bestScore = score;
      best = other;
    }
  }
  return best ? { target: best, distance: dist(unit.x, unit.y, best.x, best.y) } : { target: null, distance: Infinity };
}

function findMostInjuredAllyGeneral(battle, unit, anchor = null) {
  let best = null;
  let lowestRatio = 0.92;
  for (const other of battle.units) {
    if (!isOnField(other) || !other.isGeneral || other.side !== unit.side) continue;
    if (anchor && isOutlierGeneral(other) && dist(other.x, other.y, anchor.groupCenter.x, anchor.groupCenter.y) > 240) {
      continue;
    }
    const ratio = other.maxHp > 0 ? other.hp / other.maxHp : 1;
    if (ratio < lowestRatio) {
      lowestRatio = ratio;
      best = other;
    }
  }
  return best;
}

function tryExecuteAiRoleSkill(battle, u, target, distance) {
  if (!u.isGeneral || u.isProtagonist || !u.alive || u.stunTimer > 0) return false;
  if ((u.roleSkillCd || 0) > 0) return false;

  const role = u.primaryRole || 'fighter';
  const sk = TUNING.battle.roleSkills?.[role];
  if (!sk) return false;
  const cdrMult = 1 - (u.passives?.cdrPct || 0);

  if (role === 'support') {
    const injured = findMostInjuredAllyGeneral(battle, u);
    if (!injured && u.hp >= u.maxHp * 0.85) return false;
    const center = injured && dist(u.x, u.y, injured.x, injured.y) <= sk.radius + 90 ? injured : u;
    u.roleSkillCd = sk.cooldownSec * cdrMult;
    const charmBonus = 1 + ((u.charm || 50) - 50) * 0.005;
    addEffect(battle, { type: 'ring', x: center.x, y: center.y - 14, radius: sk.radius, color: '#4ee696', life: 0.48, maxLife: 0.48 });
    let healedCount = 0;
    for (const a of battle.units) {
      if (!a.alive || a.side !== u.side) continue;
      if (dist(center.x, center.y, a.x, a.y) <= sk.radius) {
        const healAmt = Math.round(a.maxHp * sk.healRatio * charmBonus);
        a.hp = Math.min(a.maxHp, a.hp + healAmt);
        a.atkBuffTimer = Math.max(a.atkBuffTimer || 0, sk.atkBuffSec);
        a.atkBuffMult = Math.max(a.atkBuffMult || 1, sk.atkBuffMult);
        healedCount++;
      }
    }
    addPopup(battle, center.x, center.y - 54, `${sk.name}! 回復`, '#6bffab', 1.18);
    u.shoutText = `${sk.name}！`;
    u.shoutTimer = 1.8;
    battle.roleEvents.push({ type: 'heal', generalName: u.name, targetName: center.name, count: healedCount, time: battle.elapsedSec });
    battle.soundEvents.push('skill');
    return true;
  }

  if (!target || !target.alive) return false;

  if (role === 'tank') {
    if (distance > sk.radius + 35) return false;
    u.roleSkillCd = sk.cooldownSec * cdrMult;
    addEffect(battle, { type: 'ring', x: u.x, y: u.y - 14, radius: sk.radius, color: '#5cb8ff', life: 0.4, maxLife: 0.4 });
    u.shieldBuffTimer = Math.max(u.shieldBuffTimer || 0, 3.5);
    let stunned = 0;
    for (const foe of battle.units) {
      if (!foe.alive || foe.side === u.side) continue;
      if (dist(u.x, u.y, foe.x, foe.y) <= sk.radius) {
        dealDamage(battle, u, foe, sk.damageMult, 32);
        foe.stunTimer = Math.max(foe.stunTimer || 0, sk.stunSec);
        stunned++;
      }
    }
    addPopup(battle, u.x, u.y - 56, `${sk.name}! STUN`, '#7cc9ff', 1.2);
    u.shoutText = `${sk.name}！`;
    u.shoutTimer = 1.8;
    battle.roleEvents.push({ type: 'stun', generalName: u.name, count: stunned, time: battle.elapsedSec });
    return true;
  }

  if (role === 'assassin') {
    if (distance < 55 || distance > sk.dashDist + 80) return false;
    u.roleSkillCd = sk.cooldownSec * cdrMult;
    const sx = u.x;
    const sy = u.y;
    const dx = target.x - u.x;
    const dy = target.y - u.y;
    const d = Math.max(1, Math.hypot(dx, dy));
    const step = Math.min(sk.dashDist, Math.max(0, d - 24));
    u.x = clamp(u.x + (dx / d) * step, 45, TUNING.battle.arenaWidth - 45);
    u.y = clamp(u.y + (dy / d) * step, 45, TUNING.battle.arenaHeight - 45);
    u.facingX = dx;
    addEffect(battle, { type: 'dash', x1: sx, y1: sy - 18, x2: u.x, y2: u.y - 18, color: '#ff5e8e', life: 0.3, maxLife: 0.3 });
    dealDamage(battle, u, target, sk.damageMult, 24);
    addPopup(battle, u.x, u.y - 56, `${sk.name}!`, '#ff88b2', 1.24);
    u.shoutText = '後衛を討つ！';
    u.shoutTimer = 1.8;
    battle.roleEvents.push({ type: 'assassinate', generalName: u.name, targetName: target.name, time: battle.elapsedSec });
    return true;
  }

  if (role === 'mage') {
    if (distance > sk.castRange) return false;
    u.roleSkillCd = sk.cooldownSec * cdrMult;
    const tx = target.x;
    const ty = target.y;
    addEffect(battle, { type: 'ring', x: tx, y: ty - 10, radius: sk.radius, color: '#c084ff', life: 0.45, maxLife: 0.45 });
    addEffect(battle, { type: 'burst', x: tx, y: ty - 10, radius: sk.radius * 0.65, color: 'rgba(192, 132, 255, 0.55)', life: 0.35, maxLife: 0.35 });
    const intScale = (u.magicAtk || u.atk) / Math.max(1, u.atk);
    for (const foe of battle.units) {
      if (!foe.alive || foe.side === u.side) continue;
      if (dist(tx, ty, foe.x, foe.y) <= sk.radius) {
        dealDamage(battle, u, foe, sk.damageMult * Math.max(1, intScale), 18, { isRanged: true, isMagic: true });
      }
    }
    addPopup(battle, tx, ty - 54, `${sk.name}!`, '#dfb8ff', 1.24);
    u.shoutText = `${sk.name}！`;
    u.shoutTimer = 1.8;
    battle.roleEvents.push({ type: 'aoe', generalName: u.name, targetName: target.name, time: battle.elapsedSec });
    return true;
  }

  if (role === 'marksman') {
    if (distance > sk.castRange) return false;
    u.roleSkillCd = sk.cooldownSec * cdrMult;
    const foes = battle.units
      .filter((f) => f.alive && f.side !== u.side && dist(u.x, u.y, f.x, f.y) <= sk.castRange + 30)
      .sort((a, b) => dist(u.x, u.y, a.x, a.y) - dist(u.x, u.y, b.x, b.y))
      .slice(0, sk.targets || 3);
    for (const foe of foes) {
      battle.projectiles.push({
        x: u.x,
        y: u.y - 22,
        tx: foe.x,
        ty: foe.y - 18,
        targetUid: foe.uid,
        attackerUid: u.uid,
        side: u.side,
        isFire: false,
        isMagic: false,
        damageMult: sk.damageMult,
        speed: TUNING.battle.projectileSpeed * 1.25,
        life: 1.4,
      });
    }
    addPopup(battle, u.x, u.y - 54, `${sk.name}!`, '#ffe680', 1.18);
    battle.roleEvents.push({ type: 'volley', generalName: u.name, count: foes.length, time: battle.elapsedSec });
    return true;
  }

  if (role === 'fighter') {
    if (distance > sk.radius + 15) return false;
    u.roleSkillCd = sk.cooldownSec * cdrMult;
    addEffect(battle, { type: 'ring', x: u.x, y: u.y - 14, radius: sk.radius, color: '#ff9259', life: 0.34, maxLife: 0.34 });
    for (const foe of battle.units) {
      if (!foe.alive || foe.side === u.side) continue;
      if (dist(u.x, u.y, foe.x, foe.y) <= sk.radius) {
        dealDamage(battle, u, foe, sk.damageMult, sk.knockback || 45);
      }
    }
    addPopup(battle, u.x, u.y - 54, `${sk.name}!`, '#ffb385', 1.2);
    battle.roleEvents.push({ type: 'aoe', generalName: u.name, time: battle.elapsedSec });
    return true;
  }

  return false;
}

function executeProtagonistAction(battle, protag) {
  // 1) Skills
  const req = battle.input.skillRequested;
  battle.input.skillRequested = null;

  const cdrMult = 1 - (protag.passives?.cdrPct || 0);

  if (req === 'cleave' && battle.skillCooldowns.cleave <= 0) {
    const sk = TUNING.battle.skills.cleave;
    battle.skillCooldowns.cleave = sk.cooldownSec * cdrMult;
    addEffect(battle, {
      type: 'ring',
      x: protag.x,
      y: protag.y - 14,
      radius: sk.radius,
      color: '#4fc3ff',
      life: 0.32,
      maxLife: 0.32,
    });
    let hits = 0;
    for (const u of battle.units) {
      if (!u.alive || u.side === protag.side) continue;
      if (dist(protag.x, protag.y, u.x, u.y) <= sk.radius) {
        dealDamage(battle, protag, u, sk.damageMult, sk.knockback);
        hits++;
      }
    }
    triggerShake(battle, hits > 0 ? 5 : 2, 0.18);
    addPopup(battle, protag.x, protag.y - 58, sk.name + '!', '#6cd2ff', 1.25);
    battle.soundEvents.push('skill');
    return;
  }

  if (req === 'dash' && battle.skillCooldowns.dash <= 0) {
    const sk = TUNING.battle.skills.dash;
    battle.skillCooldowns.dash = sk.cooldownSec * cdrMult;
    let dx = battle.input.moveX;
    let dy = battle.input.moveY;
    if (Math.hypot(dx, dy) < 0.2) {
      const { target } = findNearestEnemy(battle, protag);
      if (target) {
        const d = Math.max(1, dist(protag.x, protag.y, target.x, target.y));
        dx = (target.x - protag.x) / d;
        dy = (target.y - protag.y) / d;
      } else {
        dx = 0.85;
        dy = -0.52;
      }
    } else {
      const len = Math.hypot(dx, dy);
      dx /= len;
      dy /= len;
    }

    const startX = protag.x;
    const startY = protag.y;
    protag.x = clamp(protag.x + dx * sk.distance, 55, TUNING.battle.arenaWidth - 55);
    protag.y = clamp(protag.y + dy * sk.distance, 55, TUNING.battle.arenaHeight - 55);
    protag.facingX = dx;

    addEffect(battle, {
      type: 'dash',
      x1: startX,
      y1: startY - 18,
      x2: protag.x,
      y2: protag.y - 18,
      color: '#f6c453',
      life: 0.28,
      maxLife: 0.28,
    });

    for (const u of battle.units) {
      if (!u.alive || u.side === protag.side) continue;
      if (dist(protag.x, protag.y, u.x, u.y) <= sk.radius) {
        dealDamage(battle, protag, u, sk.damageMult, sk.knockback);
        if (sk.stunSec) {
          u.stunTimer = Math.max(u.stunTimer || 0, sk.stunSec);
          addPopup(battle, u.x, u.y - 52, 'STUN!', '#ffe866', 1.12);
        }
      }
    }
    triggerShake(battle, 5, 0.2);
    addPopup(battle, protag.x, protag.y - 58, sk.name + '! スタン', '#ffd56b', 1.25);
    battle.roleEvents.push({ type: 'stun', generalName: protag.name, time: battle.elapsedSec });
    battle.soundEvents.push('skill');
    return;
  }

  if (req === 'rally' && battle.skillCooldowns.rally <= 0) {
    const sk = TUNING.battle.skills.rally;
    battle.skillCooldowns.rally = sk.cooldownSec * cdrMult;
    addEffect(battle, {
      type: 'ring',
      x: protag.x,
      y: protag.y - 14,
      radius: sk.radius,
      color: '#3ee084',
      life: 0.52,
      maxLife: 0.52,
    });
    for (const u of battle.units) {
      if (!u.alive) continue;
      const d = dist(protag.x, protag.y, u.x, u.y);
      if (u.side === protag.side && d <= sk.radius) {
        const heal = Math.round(u.maxHp * sk.healRatio);
        u.hp = Math.min(u.maxHp, u.hp + heal);
        u.atkBuffTimer = sk.atkBuffSec;
        u.atkBuffMult = sk.atkBuffMult;
        u.shieldBuffTimer = sk.shieldSec || 4.0;
      } else if (u.side !== protag.side && d <= sk.radius * 0.58) {
        // Ultimate shockwave also blasts nearby enemies
        dealDamage(battle, protag, u, sk.damageMult || 1.35, 50);
      }
    }
    triggerShake(battle, 6, 0.24);
    addPopup(battle, protag.x, protag.y - 62, '必殺: 覇王の鼓舞! 回復/障壁', '#6bffab', 1.32);
    battle.roleEvents.push({ type: 'ult', generalName: protag.name, time: battle.elapsedSec });
    battle.soundEvents.push('skill');
    return;
  }

  // 2) Normal Attack button
  if (battle.input.attackRequested && battle.skillCooldowns.attack <= 0) {
    battle.input.attackRequested = false;
    battle.skillCooldowns.attack = TUNING.battle.normalAttackCooldownSec;
    const { target, distance } = findNearestEnemy(battle, protag, Math.max(protag.range + 40, 115));
    addEffect(battle, {
      type: 'slash',
      x: protag.x + (protag.facingX >= 0 ? 22 : -22),
      y: protag.y - 22,
      facingX: protag.facingX,
      color: '#b7e6ff',
      life: 0.18,
      maxLife: 0.18,
    });
    if (target && distance <= Math.max(protag.range + 40, 115)) {
      protag.facingX = target.x - protag.x;
      dealDamage(battle, protag, target, 1.15, 18);
      battle.soundEvents.push('hit');
    }
  } else {
    battle.input.attackRequested = false;
  }
}

function checkMidBattleDefection(battle) {
  for (const u of battle.units) {
    if (!u.alive || !u.isGeneral || u.isProtagonist || u.defected || u.isMock) continue;
    if (u.loyalty > TUNING.battle.lowLoyaltyDefectionThreshold) continue;
    if (Math.random() < TUNING.battle.midBattleDefectionChance) {
      const oldSide = u.side;
      const newSide = oldSide === 'ally' ? 'enemy' : 'ally';
      u.side = newSide;
      u.defected = true;
      u.shoutText = '見限った！寝返るぞ！';
      u.shoutTimer = 3.2;
      // Soldiers led by this general follow their general's new outline color!
      let movedUnits = 1;
      for (const s of battle.units) {
        if (s.alive && s.leaderUid === u.uid) {
          s.side = newSide;
          movedUnits++;
        }
      }
      if (newSide === 'enemy') {
        battle.initialEnemyCount = (battle.initialEnemyCount || 0) + movedUnits;
      } else {
        battle.initialAllyCount = (battle.initialAllyCount || 0) + movedUnits;
      }
      battle.defectedGenerals.push({
        generalId: u.generalId,
        name: u.name,
        fromSide: oldSide,
        toSide: newSide,
      });
      addEffect(battle, {
        type: 'ring',
        x: u.x,
        y: u.y - 16,
        radius: 86,
        color: newSide === 'ally' ? TUNING.visuals.allyOutlineColor : TUNING.visuals.enemyOutlineColor,
        life: 0.6,
        maxLife: 0.6,
      });
      addPopup(battle, u.x, u.y - 64, `${u.name} 寝返り!`, '#ff99ff', 1.4);
      battle.soundEvents.push('defect');
      return; // at most one defection per check interval
    }
  }
}

export function stepBattleSim(battle, rawDt) {
  battle.soundEvents.length = 0;
  if (battle.finished) return;

  const dt = Math.min(rawDt, 0.05);
  battle.elapsedSec += dt;
  battle.timeRemaining = Math.max(0, battle.timeRemaining - dt);

  // Cooldowns & timers
  for (const k of Object.keys(battle.skillCooldowns)) {
    if (battle.skillCooldowns[k] > 0) {
      battle.skillCooldowns[k] = Math.max(0, battle.skillCooldowns[k] - dt);
    }
  }
  if (battle.manualOverrideTimer > 0) {
    battle.manualOverrideTimer = Math.max(0, battle.manualOverrideTimer - dt);
  }
  if (battle.shakeTimer > 0) {
    battle.shakeTimer = Math.max(0, battle.shakeTimer - dt);
    if (battle.shakeTimer === 0) battle.shakeMag = 0;
  }

  // Periodic low-loyalty defection check
  battle.rebellionTimer -= dt;
  if (battle.rebellionTimer <= 0) {
    battle.rebellionTimer = TUNING.battle.rebellionCheckIntervalSec;
    checkMidBattleDefection(battle);
  }

  const protag = battle.protagonistUid
    ? battle.units.find((u) => u.uid === battle.protagonistUid)
    : null;

  // Handle manual MOBA input for protagonist
  const hasManualStick = Math.hypot(battle.input.moveX, battle.input.moveY) > 0.12;
  if (hasManualStick || battle.input.attackRequested || battle.input.skillRequested) {
    battle.manualOverrideTimer = 1.4;
  }

  if (protag && isOnField(protag)) {
    executeProtagonistAction(battle, protag);
  }

  // Update each unit
  const unitByUid = new Map();
  for (const u of battle.units) unitByUid.set(u.uid, u);

  // RS-0003 Req 4: Precompute allied & enemy team cohesion anchors once per tick
  const teamAnchors = {
    ally: computeTeamAnchors(battle, 'ally'),
    enemy: computeTeamAnchors(battle, 'enemy'),
  };

  // RS-0004 Req 3: Enemy base defender evaluates tactical retreat by personality & intelligence
  if (
    battle.enemyDefendingBase &&
    !battle.enemyRetreating &&
    battle.elapsedSec >= (TUNING.field.defenseRetreat?.minBattleElapsedSec ?? 1.5)
  ) {
    const enemyCmd = battle.units.find((u) => isOnField(u) && u.side === 'enemy' && u.isGeneral);
    if (enemyCmd) {
      let curEnemyAlive = 0;
      let curAllyAlive = 0;
      for (const u of battle.units) {
        if (!u.alive) continue;
        if (u.side === 'enemy') curEnemyAlive++;
        else curAllyAlive++;
      }
      const evalRes = evaluateBaseDefenseRetreat({
        commander: enemyCmd,
        aliveCount: curEnemyAlive,
        initialCount: battle.initialEnemyCount,
        hpRatio: enemyCmd.maxHp > 0 ? enemyCmd.hp / enemyCmd.maxHp : 0,
        attackerAlive: curAllyAlive,
      });
      if (evalRes.shouldRetreat) {
        battle.enemyRetreating = true;
        battle.enemyRetreatDecision = {
          ...evalRes,
          elapsedSec: Number(battle.elapsedSec.toFixed(2)),
          aliveAtDecision: curEnemyAlive,
          initialCount: battle.initialEnemyCount,
          attackerAliveAtDecision: curAllyAlive,
        };
        enemyCmd.shoutText = 'これ以上の損耗は愚策…拠点を放棄し撤退する！';
        enemyCmd.shoutTimer = 3.2;
        addPopup(battle, enemyCmd.x, enemyCmd.y - 62, `${enemyCmd.name} 拠点撤退決断!`, '#ffaa55', 1.35);
      }
    }
  }

  // Check retreat-ignore rolls for allied AI generals when order === 'retreat'
  // Only extreme outliers (isOutlierGeneral) can ignore orders!
  if (battle.order === 'retreat') {
    for (const g of battle.units) {
      if (!isOnField(g) || !g.isGeneral || g.side !== 'ally' || g.isProtagonist || g.retreatChecked) continue;
      g.retreatChecked = true;
      const rc = TUNING.battle.retreat;
      const disobeyProb = isOutlierGeneral(g) ? rc.disobeyHighChance : (rc.disobeyMedChance || 0);
      if (disobeyProb > 0 && Math.random() < disobeyProb) {
        g.retreatIgnored = true;
        g.shoutText = '撤退だと！？腰抜けめ、俺は突っ込むぞ！';
        g.shoutTimer = 3.4;
        battle.retreatIgnoredGenerals.push({ generalId: g.generalId, name: g.name });
        addPopup(battle, g.x, g.y - 62, `${g.name} 撤退命令無視!`, '#ff7a59', 1.32);
      } else {
        g.shoutText = '撤退する！左下の離脱ラインへ！';
        g.shoutTimer = 2.2;
      }
    }
  } else {
    // Reset retreat check if player cancels retreat order back to combat
    for (const g of battle.units) {
      if (g.isGeneral && g.retreatChecked) {
        g.retreatChecked = false;
        g.retreatIgnored = false;
      }
    }
    battle.retreatOnlyRecklessTimer = 0;
  }

  for (const u of battle.units) {
    if (!isOnField(u)) continue;
    if (u.hitFlash > 0) u.hitFlash = Math.max(0, u.hitFlash - dt);
    if (u.attackCd > 0) u.attackCd = Math.max(0, u.attackCd - dt);
    if (u.atkBuffTimer > 0) u.atkBuffTimer = Math.max(0, u.atkBuffTimer - dt);
    if (u.shieldBuffTimer > 0) u.shieldBuffTimer = Math.max(0, u.shieldBuffTimer - dt);
    if (u.roleSkillCd > 0) u.roleSkillCd = Math.max(0, u.roleSkillCd - dt);
    if (u.coverShoutCd > 0) u.coverShoutCd = Math.max(0, u.coverShoutCd - dt);
    if (u.shoutTimer > 0) u.shoutTimer = Math.max(0, u.shoutTimer - dt);

    // Stunned units cannot move or act until stun expires
    if (u.stunTimer > 0) {
      u.stunTimer = Math.max(0, u.stunTimer - dt);
      u.vx = 0;
      u.vy = 0;
      continue;
    }

    // Protagonist direct movement via MOBA joystick when active or Auto OFF
    if (u.isProtagonist && (!battle.autoProtagonist || battle.manualOverrideTimer > 0)) {
      if (hasManualStick) {
        const mag = Math.min(1, Math.hypot(battle.input.moveX, battle.input.moveY));
        const nx = battle.input.moveX / Math.max(0.001, Math.hypot(battle.input.moveX, battle.input.moveY));
        const ny = battle.input.moveY / Math.max(0.001, Math.hypot(battle.input.moveX, battle.input.moveY));
        u.vx = nx * u.speed * mag;
        u.vy = ny * u.speed * mag;
        u.x = clamp(u.x + u.vx * dt, 40, TUNING.battle.arenaWidth - 40);
        u.y = clamp(u.y + u.vy * dt, 40, TUNING.battle.arenaHeight - 40);
        if (Math.abs(nx) > 0.1) u.facingX = nx;
      } else {
        u.vx = 0;
        u.vy = 0;
      }

      // Check protagonist manual escape at ally edge!
      if (
        battle.elapsedSec >= TUNING.battle.retreat.soloEscapeMinElapsedSec &&
        isInAllyEscapeZone(u.x, u.y)
      ) {
        u.escaped = true;
        u.vx = 0;
        u.vy = 0;
        battle.escapedAllyCount += 1;
        battle.escapedAllyGenerals.push(u.name);
        addPopup(battle, u.x + 24, u.y - 44, '主人公 離脱!', '#ffe285', 1.35);

        if (battle.order !== 'retreat') {
          // Solo Escape without ordering allies to retreat! Apply abandonment pursuit losses
          battle.protagonistSoloEscaped = true;
          const lossRate = TUNING.battle.retreat.soloEscapeAbandonLossRate;
          for (const allyUnit of battle.units) {
            if (isOnField(allyUnit) && allyUnit.side === 'ally' && !allyUnit.isGeneral) {
              if (Math.random() < lossRate) {
                allyUnit.alive = false;
                allyUnit.hp = 0;
                battle.pursuitCasualties += 1;
              }
            }
          }
          battle.pushGauge = Math.min(battle.pushGauge, -65);
          const aAliveTotal = battle.units.filter((x) => x.alive && x.side === 'ally').length;
          const eAliveTotal = battle.units.filter((x) => x.alive && x.side === 'enemy').length;
          finalizeBattleOutcome(battle, aAliveTotal, eAliveTotal, 'solo_escape');
          return;
        }
      }
      continue;
    }

    // Determine effective order for this unit (respecting general personality!)
    let effectiveOrder =
      u.side === 'ally'
        ? battle.order
        : battle.enemyRetreating
        ? 'retreat'
        : battle.enemyDefendingBase
        ? 'defend'
        : 'auto';
    if (effectiveOrder === 'defend' && u.side === 'enemy' && battle.enemyDefendingBase) {
      const leader = u.isGeneral ? u : unitByUid.get(u.leaderUid);
      if (leader && isOutlierGeneral(leader)) {
        effectiveOrder = 'attack';
      }
    }
    if (effectiveOrder === 'retreat' && u.side === 'ally') {
      const leader = u.isGeneral ? u : unitByUid.get(u.leaderUid);
      if (leader && leader.retreatIgnored) {
        // Reckless general (and their soldiers) ignore retreat and keep charging!
        effectiveOrder = 'attack';
      }
    } else if (u.isGeneral && u.side === 'ally' && effectiveOrder === 'defend') {
      if (
        isOutlierGeneral(u) &&
        !u.recklessMode &&
        Math.random() < TUNING.battle.aiDisobeyDefendChance * dt * 2
      ) {
        u.recklessMode = true;
        u.shoutText = '命令など知らん！突撃だ！';
        u.shoutTimer = 2.6;
      }
      if (u.recklessMode) effectiveOrder = 'attack';
    } else if (u.isGeneral && effectiveOrder !== 'defend') {
      u.recklessMode = false;
    }

    // Tactical Retreat execution: sprint toward bottom-left ally edge & escape off battlefield!
    if (effectiveOrder === 'retreat' && u.side === 'ally') {
      const escX = 24;
      const escY = TUNING.battle.arenaHeight - 24;
      const dx = escX - u.x;
      const dy = escY - u.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      const spd = u.speed * TUNING.battle.retreat.retreatSpeedBoost;
      u.vx = (dx / d) * spd;
      u.vy = (dy / d) * spd;
      u.x = clamp(u.x + u.vx * dt, 30, TUNING.battle.arenaWidth - 36);
      u.y = clamp(u.y + u.vy * dt, 36, TUNING.battle.arenaHeight - 30);
      u.facingX = -1;

      if (isInAllyEscapeZone(u.x, u.y)) {
        u.escaped = true;
        u.vx = 0;
        u.vy = 0;
        battle.escapedAllyCount += 1;
        if (u.isGeneral) battle.escapedAllyGenerals.push(u.name);
        addPopup(battle, u.x + 26, u.y - 36, u.isGeneral ? `${u.name} 離脱!` : '離脱', '#89f3b4', u.isGeneral ? 1.15 : 0.85);
        // If protagonist is still on the field holding off pursuers, credit Rearguard (殿)!
        if (protag && isOnField(protag) && u.uid !== protag.uid) {
          const { distance: protagFoeD } = findNearestEnemy(battle, protag);
          if (protagFoeD <= 220 || !battle.autoProtagonist || battle.manualOverrideTimer > 0) {
            battle.rearguardPerformed = true;
            battle.rearguardSavedCount += 1;
            if ((protag.shoutTimer || 0) <= 0) {
              protag.shoutText = '殿は任せろ！先に退け！';
              protag.shoutTimer = 2.4;
            }
          }
        }
      }
      continue;
    }

    // RS-0004 Req 3: Enemy Base Defender Retreat execution -> sprint to top-right enemy escape edge!
    if (effectiveOrder === 'retreat' && u.side === 'enemy') {
      const distRight = TUNING.battle.arenaWidth - u.x;
      const distTop = u.y;
      // Bias slightly toward whichever top/right escape edge is closer for crisp evacuation
      const escX = distRight <= distTop * 1.25 ? TUNING.battle.arenaWidth - 20 : Math.min(TUNING.battle.arenaWidth - 24, u.x + 180);
      const escY = distTop <= distRight * 1.25 ? 20 : Math.max(24, u.y - 180);
      const dx = escX - u.x;
      const dy = escY - u.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      const spd = u.speed * TUNING.battle.retreat.retreatSpeedBoost;
      u.vx = (dx / d) * spd;
      u.vy = (dy / d) * spd;
      u.x = clamp(u.x + u.vx * dt, 30, TUNING.battle.arenaWidth - 30);
      u.y = clamp(u.y + u.vy * dt, 30, TUNING.battle.arenaHeight - 30);
      u.facingX = 1;

      if (isInEnemyEscapeZone(u.x, u.y)) {
        u.escaped = true;
        u.vx = 0;
        u.vy = 0;
        battle.escapedEnemyCount += 1;
        if (u.isGeneral) battle.escapedEnemyGenerals.push(u.name);
        addPopup(battle, u.x - 26, u.y + 28, u.isGeneral ? `${u.name} 撤退!` : '撤退', '#ffba75', u.isGeneral ? 1.15 : 0.85);
      }
      continue;
    }

    const nearest = findNearestEnemy(battle, u);
    if (!nearest.target) {
      u.vx = 0;
      u.vy = 0;
      continue;
    }

    // Track enemy pursuers locking onto protagonist during ally retreat (殿 verification!)
    if (
      u.side === 'enemy' &&
      battle.order === 'retreat' &&
      protag &&
      isOnField(protag) &&
      nearest.target.uid === protag.uid
    ) {
      battle.rearguardEngagements += 1;
      if (nearest.distance <= 170) {
        battle.rearguardPerformed = true;
      }
    }

    // MOBA Role-Driven Target Selection & Team Cohesion Positioning (RS-0003 Req 4)
    // Crucial: When allies are retreating, pursuing enemies ALWAYS target the nearest on-field opponent
    // so the protagonist can genuinely hold the Rearguard (殿) and draw pursuers!
    const anchor = teamAnchors[u.side];
    const isOutlier = u.isGeneral && isOutlierGeneral(u);
    const isPursuingRetreat = u.side === 'enemy' && battle.order === 'retreat';

    let target = nearest.target;
    let distance = nearest.distance;
    if (u.isGeneral && !isOutlier && !isPursuingRetreat && anchor) {
      const cohesive = findCohesiveEnemyTarget(battle, u, anchor);
      if (cohesive.target) {
        target = cohesive.target;
        distance = cohesive.distance;
      }
    }

    let goalX = target.x;
    let goalY = target.y;
    let shouldHold = false;
    let kiteAway = false;
    let backlineSpot = null;

    if (u.isGeneral && !isPursuingRetreat) {
      const pRole = u.primaryRole || 'fighter';
      const sRole = u.secondaryRole || '';

      // Compute close backline anchor behind allied frontline for support/mage/marksman
      if (anchor && isBacklineRole(pRole) && !isOutlier) {
        const laneSpread = ((u.uid % 3) - 1) * 32;
        const behindD = TUNING.battle.backlineBehindDist || 88;
        backlineSpot = {
          x: clamp(anchor.frontlineCenter.x + anchor.backX * behindD + anchor.perpX * laneSpread, 75, TUNING.battle.arenaWidth - 75),
          y: clamp(anchor.frontlineCenter.y + anchor.backY * behindD + anchor.perpY * laneSpread, 75, TUNING.battle.arenaHeight - 75),
        };
      }

      if (effectiveOrder !== 'defend') {
        // 1) Tank (or Fighter/Tank) covers threatened backline/low-HP allies!
        if (pRole === 'tank' || sRole === 'tank') {
          const { ally: threatenedAlly, threat } = findThreatenedAllyAndAttacker(battle, u);
          if (threat && threatenedAlly) {
            target = threat;
            distance = dist(u.x, u.y, threat.x, threat.y);
            goalX = threat.x;
            goalY = threat.y;
            if ((u.coverShoutCd || 0) <= 0) {
              u.coverShoutCd = 4.5;
              u.shoutText = `${threatenedAlly.name}をカバー！`;
              u.shoutTimer = 1.9;
              addEffect(battle, {
                type: 'coverLine',
                x1: u.x,
                y1: u.y - 20,
                x2: threatenedAlly.x,
                y2: threatenedAlly.y - 20,
                color: '#5cb8ff',
                life: 0.45,
                maxLife: 0.45,
              });
              battle.roleEvents.push({
                type: 'cover',
                generalName: u.name,
                targetName: threatenedAlly.name,
                time: battle.elapsedSec,
              });
            }
          }
        }

        // 2) Assassin hunts enemy backline (non-outliers stay within teamfight leash; outliers dive freely!)
        if (pRole === 'assassin' || (sRole === 'assassin' && pRole === 'fighter' && (isOutlier || distance > 110))) {
          const prey = findAssassinTarget(battle, u, anchor, isOutlier);
          if (prey.target) {
            target = prey.target;
            distance = prey.distance;
            goalX = target.x;
            goalY = target.y;
          }
        }

        // 3) Support stays closely behind injured ally or allied frontline (never isolated!)
        if (pRole === 'support' && !isOutlier) {
          const injured = findMostInjuredAllyGeneral(battle, u, anchor);
          const supportAnchor = injured && injured.uid !== u.uid
            ? {
                x: clamp(injured.x + (anchor ? anchor.backX * 62 : (u.side === 'ally' ? -52 : 52)), 75, TUNING.battle.arenaWidth - 75),
                y: clamp(injured.y + (anchor ? anchor.backY * 62 : (u.side === 'ally' ? 32 : -32)), 75, TUNING.battle.arenaHeight - 75),
              }
            : backlineSpot;
          if (supportAnchor) {
            backlineSpot = supportAnchor;
            goalX = supportAnchor.x;
            goalY = supportAnchor.y;
          }
          const dFront = anchor ? dist(u.x, u.y, anchor.frontlineCenter.x, anchor.frontlineCenter.y) : 0;
          if (nearest.distance < TUNING.battle.kiteMinDist * 0.9 && dFront < (TUNING.battle.backlineMaxDist || 165) - 18) {
            kiteAway = true;
          }
        }

        // 4) Marksman & Mage stay behind frontline at close-support distance (never kite into far corners!)
        if ((pRole === 'marksman' || pRole === 'mage') && !isOutlier) {
          const dFront = anchor ? dist(u.x, u.y, anchor.frontlineCenter.x, anchor.frontlineCenter.y) : 0;
          const maxBackD = TUNING.battle.backlineMaxDist || 165;
          if (nearest.distance < TUNING.battle.kiteMinDist && dFront < maxBackD - 18) {
            kiteAway = true;
          } else if (backlineSpot) {
            // Stay near backlineSpot behind allies while engaging enemies in range
            const dSpot = dist(u.x, u.y, backlineSpot.x, backlineSpot.y);
            if (dFront > maxBackD || dSpot > 55) {
              goalX = backlineSpot.x;
              goalY = backlineSpot.y;
            }
          }
        }
      }

      // Execute AI General's Representative MOBA Skill
      tryExecuteAiRoleSkill(battle, u, target, distance);
    }

    // Protagonist auto-skills when Auto is ON
    if (u.isProtagonist && battle.autoProtagonist && battle.manualOverrideTimer <= 0) {
      if (distance < 105 && battle.skillCooldowns.cleave <= 0) {
        battle.input.skillRequested = 'cleave';
      } else if (u.hp < u.maxHp * 0.72 && battle.skillCooldowns.rally <= 0) {
        battle.input.skillRequested = 'rally';
      } else if (
        battle.elapsedSec >= (TUNING.battle.autoDashMinElapsedSec ?? 1.8) &&
        distance > 125 &&
        distance < 260 &&
        battle.skillCooldowns.dash <= 0
      ) {
        battle.input.skillRequested = 'dash';
      }
    }

    if (effectiveOrder === 'defend') {
      // Cohesive defense: rally near allied group / protagonist rather than scattered spawn corners!
      let defAnchor;
      if (u.isGeneral) {
        if (backlineSpot) {
          defAnchor = backlineSpot;
        } else if (u.isProtagonist) {
          defAnchor = { x: u.homeX, y: u.homeY };
        } else if (anchor) {
          const spread = ((u.uid % 5) - 2) * 28;
          defAnchor = {
            x: clamp(anchor.frontlineCenter.x + anchor.perpX * spread, 70, TUNING.battle.arenaWidth - 70),
            y: clamp(anchor.frontlineCenter.y + anchor.perpY * spread, 70, TUNING.battle.arenaHeight - 70),
          };
        } else {
          defAnchor = { x: u.homeX, y: u.homeY };
        }
      } else {
        defAnchor = unitByUid.get(u.leaderUid) || { x: u.x, y: u.y };
      }
      const distFromAnchor = dist(u.x, u.y, defAnchor.x, defAnchor.y);
      const maxDefLeash = u.isGeneral ? 135 : 120;
      if (distance > 235 || distFromAnchor > maxDefLeash) {
        goalX = defAnchor.x + (u.isGeneral ? 0 : (u.offsetFwd || 0) * 0.35);
        goalY = defAnchor.y + (u.isGeneral ? 0 : (u.offsetPerp || 0) * 0.35);
        if (dist(u.x, u.y, goalX, goalY) < 22) shouldHold = true;
      }
    } else if (kiteAway) {
      // Kite toward allied backlineSpot (55%) + away from threat (45%), NEVER fleeing off alone!
      const awayX = u.x - nearest.target.x;
      const awayY = u.y - nearest.target.y;
      const len = Math.max(1, Math.hypot(awayX, awayY));
      const stepAwayX = clamp(u.x + (awayX / len) * 95, 65, TUNING.battle.arenaWidth - 65);
      const stepAwayY = clamp(u.y + (awayY / len) * 95, 65, TUNING.battle.arenaHeight - 65);
      if (backlineSpot) {
        goalX = clamp(backlineSpot.x * 0.58 + stepAwayX * 0.42, 65, TUNING.battle.arenaWidth - 65);
        goalY = clamp(backlineSpot.y * 0.58 + stepAwayY * 0.42, 65, TUNING.battle.arenaHeight - 65);
      } else {
        goalX = stepAwayX;
        goalY = stepAwayY;
      }
    } else if (u.isGeneral && !isOutlier && !isPursuingRetreat && anchor && anchor.nonOutlierCount >= 2) {
      // Apply cohesive tether so normal generals stick with the allied group and backliners stay behind frontline
      if (backlineSpot) {
        const dFront = dist(u.x, u.y, anchor.frontlineCenter.x, anchor.frontlineCenter.y);
        const relFwd = (u.x - anchor.frontlineCenter.x) * anchor.fwdX + (u.y - anchor.frontlineCenter.y) * anchor.fwdY;
        const maxBackD = TUNING.battle.backlineMaxDist || 165;
        if (dFront > maxBackD || relFwd > 28) {
          // Pull back to behind-frontline position!
          goalX = backlineSpot.x;
          goalY = backlineSpot.y;
        } else if (distance > u.range) {
          // Move with backlineSpot as frontline advances
          goalX = backlineSpot.x;
          goalY = backlineSpot.y;
        } else if (dist(u.x, u.y, backlineSpot.x, backlineSpot.y) < 26) {
          shouldHold = true;
        }
      } else if (!u.isProtagonist) {
        const dGroup = dist(u.x, u.y, anchor.groupCenter.x, anchor.groupCenter.y);
        const maxCoh = TUNING.battle.cohesionMaxDist || 200;
        const softCoh = TUNING.battle.cohesionSoftDist || 140;
        if (dGroup > maxCoh) {
          // Hard cohesion pull back toward allied group
          goalX = anchor.groupCenter.x * 0.72 + target.x * 0.28;
          goalY = anchor.groupCenter.y * 0.72 + target.y * 0.28;
        } else if (dGroup > softCoh && distance > u.range + 25) {
          // Soft blend toward allied group so squad advances together
          goalX = goalX * 0.62 + anchor.groupCenter.x * 0.38;
          goalY = goalY * 0.62 + anchor.groupCenter.y * 0.38;
        }
      }
    } else if (!u.isGeneral && (effectiveOrder === 'auto' || effectiveOrder === 'attack')) {
      // Soldiers stay tighter with their commanding general
      const leader = unitByUid.get(u.leaderUid);
      const solLeash = TUNING.battle.soldierLeashDist || 170;
      if (leader && isOnField(leader)) {
        const dLeader = dist(u.x, u.y, leader.x, leader.y);
        if (dLeader > solLeash + 25 || (distance > solLeash && dLeader > 85)) {
          goalX = leader.x + (u.side === 'ally' ? 28 : -28) + (u.offsetPerp || 0) * 0.5;
          goalY = leader.y + (u.side === 'ally' ? -18 : 18) + (u.offsetFwd || 0) * 0.3;
        }
      }
    }

    // Attack if in range (if a backliner drifted too far from frontline, prioritize rejoining first!)
    const backlineDistFromFront =
      backlineSpot && anchor
        ? dist(u.x, u.y, anchor.frontlineCenter.x, anchor.frontlineCenter.y)
        : 0;
    const backlineTooFar =
      Boolean(backlineSpot && anchor) &&
      backlineDistFromFront > (TUNING.battle.backlineMaxDist || 155);
    if (distance <= u.range && !backlineTooFar && (!kiteAway || u.attackCd <= 0)) {
      u.vx = 0;
      u.vy = 0;
      u.facingX = target.x - u.x;
      if (u.attackCd <= 0) {
        u.attackCd = (u.troopType === 'archer' || u.troopType === 'mage' ? 1.05 : u.isDragon ? 1.25 : 0.78) * (0.88 + Math.random() * 0.24);
        if (u.troopType === 'archer' || u.troopType === 'mage' || u.isDragon) {
          battle.projectiles.push({
            x: u.x,
            y: u.y - 22,
            tx: target.x,
            ty: target.y - 18,
            targetUid: target.uid,
            attackerUid: u.uid,
            side: u.side,
            isFire: u.isDragon,
            isMagic: u.troopType === 'mage',
            speed: TUNING.battle.projectileSpeed * (u.isDragon ? 0.85 : u.troopType === 'mage' ? 0.92 : 1.0),
            life: 1.5,
          });
        } else {
          dealDamage(battle, u, target, 1.0, u.troopType === 'cavalry' ? 12 : 4);
          addEffect(battle, {
            type: 'spark',
            x: target.x,
            y: target.y - 20,
            color: u.side === 'ally' ? '#7fd1ff' : '#ff8c96',
            life: 0.14,
            maxLife: 0.14,
          });
        }
      }
    } else if (!shouldHold) {
      const dx = goalX - u.x;
      const dy = goalY - u.y;
      const d = Math.max(1, Math.hypot(dx, dy));
      // Modest formation catch-up hustle when rejoining allied group/frontline so slower troops keep pace
      const catchingUp =
        u.isGeneral &&
        !isOutlier &&
        anchor &&
        (backlineTooFar ||
          (backlineSpot && backlineDistFromFront > (TUNING.battle.backlineBehindDist || 80) + 35) ||
          (!backlineSpot && !u.isProtagonist && dist(u.x, u.y, anchor.groupCenter.x, anchor.groupCenter.y) > (TUNING.battle.cohesionMaxDist || 200)));
      const moveBoost = effectiveOrder === 'attack' ? 1.15 : catchingUp ? 1.18 : 1.0;
      u.vx = (dx / d) * u.speed * moveBoost;
      u.vy = (dy / d) * u.speed * moveBoost;
      u.x = clamp(u.x + u.vx * dt, 36, TUNING.battle.arenaWidth - 36);
      u.y = clamp(u.y + u.vy * dt, 36, TUNING.battle.arenaHeight - 36);
      if (Math.abs(u.vx) > 4) u.facingX = u.vx;
    } else {
      u.vx = 0;
      u.vy = 0;
    }
  }

  // Light soft separation so 110 units stay readable instead of stacking into 1 pixel
  const aliveUnits = battle.units.filter((u) => isOnField(u));
  for (let i = 0; i < aliveUnits.length; i++) {
    const a = aliveUnits[i];
    for (let j = i + 1; j < aliveUnits.length; j++) {
      const b = aliveUnits[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const minSep = a.isGeneral || b.isGeneral ? 24 : 18;
      const dSq = dx * dx + dy * dy;
      if (dSq > 0.01 && dSq < minSep * minSep) {
        const d = Math.sqrt(dSq);
        const push = (minSep - d) * 0.25;
        const nx = dx / d;
        const ny = dy / d;
        a.x = clamp(a.x - nx * push, 36, TUNING.battle.arenaWidth - 36);
        a.y = clamp(a.y - ny * push, 36, TUNING.battle.arenaHeight - 36);
        b.x = clamp(b.x + nx * push, 36, TUNING.battle.arenaWidth - 36);
        b.y = clamp(b.y + ny * push, 36, TUNING.battle.arenaHeight - 36);
      }
    }
  }

  // Step projectiles
  for (let i = battle.projectiles.length - 1; i >= 0; i--) {
    const p = battle.projectiles[i];
    p.life -= dt;
    const target = unitByUid.get(p.targetUid);
    if (target && target.alive) {
      p.tx = target.x;
      p.ty = target.y - 18;
    }
    const dx = p.tx - p.x;
    const dy = p.ty - p.y;
    const d = Math.hypot(dx, dy);
    if (d <= p.speed * dt + 8 || p.life <= 0) {
      const attacker = unitByUid.get(p.attackerUid);
      if (attacker && target && target.alive) {
        if (p.isFire) {
          // Dragon breath mini-AoE!
          addEffect(battle, { type: 'burst', x: p.tx, y: p.ty, radius: 52, color: '#ff8a2b', life: 0.3, maxLife: 0.3 });
          for (const u of aliveUnits) {
            if (u.side !== attacker.side && dist(u.x, u.y, p.tx, p.ty) <= 56) {
              dealDamage(battle, attacker, u, 0.85, 16, { isRanged: true });
            }
          }
        } else if (p.isMagic) {
          addEffect(battle, { type: 'burst', x: p.tx, y: p.ty, radius: 22, color: '#c084ff', life: 0.22, maxLife: 0.22 });
          dealDamage(battle, attacker, target, 1.0, 0, { isRanged: true, isMagic: true });
        } else {
          dealDamage(battle, attacker, target, p.damageMult || TUNING.battle.arrowDamageScale, 0, { isRanged: true });
        }
      }
      battle.projectiles.splice(i, 1);
    } else {
      p.x += (dx / d) * p.speed * dt;
      p.y += (dy / d) * p.speed * dt;
    }
  }

  // Step effects & popups
  for (let i = battle.effects.length - 1; i >= 0; i--) {
    battle.effects[i].life -= dt;
    if (battle.effects[i].life <= 0) battle.effects.splice(i, 1);
  }
  for (let i = battle.popups.length - 1; i >= 0; i--) {
    const pop = battle.popups[i];
    pop.life -= dt;
    pop.y -= 28 * dt;
    if (pop.life <= 0) battle.popups.splice(i, 1);
  }

  // Compute frontline Push Gauge (-100 = enemy pushed to bottom-left .. +100 = ally pushed to top-right)
  let allyOnField = 0;
  let enemyOnField = 0;
  let allyAliveTotal = 0;
  let enemyAliveTotal = 0;
  let allyObeyingOnField = 0;
  let allyProgressSum = 0;
  let enemyProgressSum = 0;
  for (const u of battle.units) {
    if (!u.alive) continue;
    if (u.side === 'ally') allyAliveTotal++;
    else enemyAliveTotal++;
    if (u.escaped) continue;
    // Normalized diagonal coordinate along bottom-left (0) -> top-right (1)
    const diag = (u.x / TUNING.battle.arenaWidth + (1 - u.y / TUNING.battle.arenaHeight)) * 0.5;
    if (u.side === 'ally') {
      allyOnField++;
      allyProgressSum += diag;
      const leader = u.isGeneral ? u : unitByUid.get(u.leaderUid);
      if (!leader?.retreatIgnored) allyObeyingOnField++;
    } else {
      enemyOnField++;
      enemyProgressSum += diag;
    }
  }

  if (allyOnField > 0 && enemyOnField > 0) {
    const avgMid = (allyProgressSum / allyOnField + enemyProgressSum / enemyOnField) * 0.5;
    const countBias = (allyOnField - enemyOnField) / Math.max(1, allyOnField + enemyOnField);
    const targetGauge = clamp((avgMid - 0.5) * 165 + countBias * 60, -100, 100);
    battle.pushGauge += (targetGauge - battle.pushGauge) * Math.min(1, dt * 3);
  } else if (allyOnField > 0) {
    battle.pushGauge = 100;
  } else if (enemyOnField > 0) {
    battle.pushGauge = -100;
  }

  // Finish checks (including completed Tactical Retreat & reckless-only wrap-up)
  if (battle.order === 'retreat') {
    if (allyOnField === 0) {
      battle.pushGauge = Math.min(battle.pushGauge, -55);
      const retreatReason = battle.rearguardPerformed ? 'rearguard_retreat' : 'retreat';
      finalizeBattleOutcome(battle, allyAliveTotal, enemyAliveTotal, retreatReason);
      return;
    }
    // If all obeying allies (including protagonist) already escaped and only retreat-ignoring reckless units remain
    if (allyObeyingOnField === 0 && battle.escapedAllyCount > 0) {
      battle.retreatOnlyRecklessTimer += dt;
      if (battle.retreatOnlyRecklessTimer >= TUNING.battle.retreat.recklessOnlyFinishSec) {
        battle.pushGauge = Math.min(battle.pushGauge, -55);
        const retreatReason = battle.rearguardPerformed ? 'rearguard_retreat' : 'retreat';
        finalizeBattleOutcome(battle, allyAliveTotal, enemyAliveTotal, retreatReason);
        return;
      }
    }
  }

  // RS-0004 Req 3: Enemy base defender completed tactical retreat off battlefield
  if (battle.enemyRetreating && enemyOnField === 0) {
    battle.pushGauge = Math.max(battle.pushGauge, 55);
    const reason = enemyAliveTotal > 0 ? 'enemy_retreat' : 'annihilation';
    finalizeBattleOutcome(battle, allyAliveTotal, enemyAliveTotal, reason);
    return;
  }

  if (allyOnField === 0 || enemyOnField === 0 || battle.timeRemaining <= 0) {
    // RS-0007: Preserve enemy base-defense retreat decision even if battle timer expires mid-evacuation
    const forcedReason = battle.enemyRetreating
      ? enemyAliveTotal > 0
        ? 'enemy_retreat'
        : 'annihilation'
      : null;
    finalizeBattleOutcome(battle, allyAliveTotal, enemyAliveTotal, forcedReason);
  }
}

function finalizeBattleOutcome(battle, allyCount, enemyCount, forcedReason = null) {
  battle.finished = true;
  let winner = 'draw';
  let reason = forcedReason || 'timeout';
  if (forcedReason === 'retreat' || forcedReason === 'rearguard_retreat' || forcedReason === 'solo_escape') {
    winner = 'enemy';
    reason = forcedReason;
  } else if (forcedReason === 'enemy_retreat') {
    winner = 'ally';
    reason = 'enemy_retreat';
  } else if (enemyCount === 0 && allyCount > 0) {
    winner = 'ally';
    reason = 'annihilation';
  } else if (allyCount === 0 && enemyCount > 0) {
    winner = 'enemy';
    reason = 'annihilation';
  } else if (battle.pushGauge >= 8) {
    winner = 'ally';
  } else if (battle.pushGauge <= -8) {
    winner = 'enemy';
  } else {
    winner = 'draw';
  }

  // Summarize surviving generals, soldiers, and kills per generalId
  const summaryByGeneral = {};
  for (const u of battle.units) {
    if (u.isMock) continue;
    if (!summaryByGeneral[u.generalId]) {
      summaryByGeneral[u.generalId] = {
        generalId: u.generalId,
        aliveGeneral: false,
        hpRatio: 0,
        survivingSoldiers: 0,
        initialSoldiers: 0,
        kills: 0,
        defected: false,
        finalSide: u.side,
      };
    }
    const rec = summaryByGeneral[u.generalId];
    if (u.isGeneral) {
      rec.aliveGeneral = u.alive;
      rec.hpRatio = u.maxHp > 0 ? u.hp / u.maxHp : 0;
      rec.kills += u.kills;
      rec.defected = u.defected;
      rec.finalSide = u.side;
      rec.level = u.level;
      rec.xp = u.xp;
      rec.nextXp = u.nextXp;
      rec.unspentStatPoints = u.unspentStatPoints || 0;
      rec.stats = {
        might: u.might,
        leadership: u.leadership,
        intelligence: u.intelligence,
        charm: u.charm,
        vitality: u.vitality,
      };
      rec.levelUpsInBattle = [...(u.levelUpsInBattle || [])];
    } else {
      rec.initialSoldiers += 1;
      if (u.alive) rec.survivingSoldiers += 1;
      rec.kills += u.kills;
    }
  }

  battle.outcome = {
    winner,
    reason,
    pushRatio: clamp(battle.pushGauge / 100, -1, 1),
    allyAlive: allyCount,
    enemyAlive: enemyCount,
    durationSec: Math.round(battle.elapsedSec),
    summaryByGeneral,
    defectedGenerals: [...battle.defectedGenerals],
    escapedAllyCount: battle.escapedAllyCount || 0,
    escapedAllyGenerals: [...(battle.escapedAllyGenerals || [])],
    escapedEnemyCount: battle.escapedEnemyCount || 0,
    escapedEnemyGenerals: [...(battle.escapedEnemyGenerals || [])],
    enemyRetreated: reason === 'enemy_retreat',
    enemyRetreatDecision: battle.enemyRetreatDecision ? { ...battle.enemyRetreatDecision } : null,
    pursuitCasualties: battle.pursuitCasualties || 0,
    retreatIgnoredGenerals: [...(battle.retreatIgnoredGenerals || [])],
    rearguardPerformed: Boolean(battle.rearguardPerformed),
    rearguardSavedCount: battle.rearguardSavedCount || 0,
    protagonistSoloEscaped: Boolean(battle.protagonistSoloEscaped),
  };
}
