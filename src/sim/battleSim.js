// ============================================================================
// Rough Stone - Real-Time 55 vs 55 Battle Simulation (Pure Logic, No DOM/Canvas)
// Dragon Force mass melee + Mobile Legends direct protagonist controls + Auto.
// Coordinate contract (SPEC §2):
//   - Allies (Blue outline) start BOTTOM-LEFT and push toward TOP-RIGHT.
//   - Enemies (Red outline) start TOP-RIGHT and push toward BOTTOM-LEFT.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { TROOP_TYPES } from '../data/worldData.js';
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
      { id: 'mock_1', name: '親衛槍将', spriteKey: 'blonde_lancer', troopType: 'spear', preferredTroop: 'spear' },
      { id: 'mock_2', name: '突撃騎将', spriteKey: 'viking_axe', troopType: 'cavalry', preferredTroop: 'cavalry' },
      { id: 'mock_3', name: '長弓隊将', spriteKey: 'green_archer', troopType: 'archer', preferredTroop: 'archer' },
      { id: 'mock_4', name: '魔導軍師', spriteKey: 'purple_mage', troopType: 'archer', preferredTroop: 'archer' },
      { id: 'mock_5', name: '鉄壁斧将', spriteKey: 'dwarf_berserker', troopType: 'spear', preferredTroop: 'spear' },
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
    entries.forEach(({ gen, isMock }, idx) => {
      const laneOffset = (idx - (n - 1) / 2) * 118;
      const gx = clamp(origin.x + perpX * laneOffset, 90, TUNING.battle.arenaWidth - 90);
      const gy = clamp(origin.y + perpY * laneOffset, 90, TUNING.battle.arenaHeight - 90);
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
        isProtagonist: Boolean(gen.isProtagonist && isAlly),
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
        atkBuffTimer: 0,
        atkBuffMult: 1,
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
          atkBuffTimer: 0,
          atkBuffMult: 1,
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

  return {
    allySquadId,
    enemySquadId,
    allyName: allySquad?.name || '味方軍',
    enemyName: enemySquad?.name || '敵軍',
    isMock: Boolean(options.isMock || options.fillFull55),
    order: 'auto', // 'auto' | 'attack' | 'defend'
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
  const reduceFactor = Math.max(0.5, 1 - (defPassives.dmgReducePct || 0));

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

function findNearestEnemy(battle, unit, maxSearch = Infinity) {
  let best = null;
  let bestD = maxSearch;
  for (const other of battle.units) {
    if (!other.alive || other.side === unit.side) continue;
    const d = dist(unit.x, unit.y, other.x, other.y);
    if (d < bestD) {
      bestD = d;
      best = other;
    }
  }
  return { target: best, distance: bestD };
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
      }
    }
    triggerShake(battle, 5, 0.2);
    addPopup(battle, protag.x, protag.y - 58, sk.name + '!', '#ffd56b', 1.25);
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
      life: 0.45,
      maxLife: 0.45,
    });
    for (const u of battle.units) {
      if (!u.alive || u.side !== protag.side) continue;
      if (dist(protag.x, protag.y, u.x, u.y) <= sk.radius) {
        const heal = Math.round(u.maxHp * sk.healRatio);
        u.hp = Math.min(u.maxHp, u.hp + heal);
        u.atkBuffTimer = sk.atkBuffSec;
        u.atkBuffMult = sk.atkBuffMult;
      }
    }
    addPopup(battle, protag.x, protag.y - 58, '鼓舞の咆哮! 攻UP/回復', '#6bffab', 1.22);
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
      for (const s of battle.units) {
        if (s.alive && s.leaderUid === u.uid) {
          s.side = newSide;
        }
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

  if (protag && protag.alive) {
    executeProtagonistAction(battle, protag);
  }

  // Update each unit
  const unitByUid = new Map();
  for (const u of battle.units) unitByUid.set(u.uid, u);

  for (const u of battle.units) {
    if (!u.alive) continue;
    if (u.hitFlash > 0) u.hitFlash = Math.max(0, u.hitFlash - dt);
    if (u.attackCd > 0) u.attackCd = Math.max(0, u.attackCd - dt);
    if (u.atkBuffTimer > 0) u.atkBuffTimer = Math.max(0, u.atkBuffTimer - dt);
    if (u.shoutTimer > 0) u.shoutTimer = Math.max(0, u.shoutTimer - dt);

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
      // Auto-attack nearby foe even in manual if auto-attacking or enemy in melee
      continue;
    }

    // Determine effective order for this unit (respecting general personality!)
    let effectiveOrder = u.side === 'ally' ? battle.order : 'auto';
    if (u.isGeneral && u.side === 'ally' && effectiveOrder === 'defend') {
      if (
        u.aggression >= TUNING.battle.aiRecklessAggression &&
        u.intelligence <= TUNING.battle.aiRecklessMaxInt &&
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

    const { target, distance } = findNearestEnemy(battle, u);
    if (!target) {
      u.vx = 0;
      u.vy = 0;
      continue;
    }

    // Protagonist auto-skills when Auto is ON
    if (u.isProtagonist && battle.autoProtagonist && battle.manualOverrideTimer <= 0) {
      if (distance < 95 && battle.skillCooldowns.cleave <= 0) {
        battle.input.skillRequested = 'cleave';
      } else if (u.hp < u.maxHp * 0.72 && battle.skillCooldowns.rally <= 0) {
        battle.input.skillRequested = 'rally';
      } else if (distance > 140 && distance < 260 && battle.skillCooldowns.dash <= 0) {
        battle.input.skillRequested = 'dash';
      }
    }

    // Movement goal
    let goalX = target.x;
    let goalY = target.y;
    let shouldHold = false;

    if (effectiveOrder === 'defend') {
      const anchor = u.isGeneral ? { x: u.homeX, y: u.homeY } : unitByUid.get(u.leaderUid) || { x: u.x, y: u.y };
      const distFromAnchor = dist(u.x, u.y, anchor.x, anchor.y);
      if (distance > 220 || distFromAnchor > 170) {
        goalX = anchor.x + (u.isGeneral ? 0 : (u.offsetFwd || 0) * 0.4);
        goalY = anchor.y + (u.isGeneral ? 0 : (u.offsetPerp || 0) * 0.4);
        if (dist(u.x, u.y, goalX, goalY) < 22) shouldHold = true;
      }
    } else if (!u.isGeneral && effectiveOrder === 'auto') {
      // Soldiers prefer staying loosely near their general until enemy is close
      const leader = unitByUid.get(u.leaderUid);
      if (leader && leader.alive && distance > 240) {
        goalX = leader.x + (u.side === 'ally' ? 32 : -32) + (u.offsetPerp || 0) * 0.55;
        goalY = leader.y + (u.side === 'ally' ? -20 : 20) + (u.offsetFwd || 0) * 0.35;
      }
    }

    // Attack if in range
    if (distance <= u.range) {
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
      // Add light flank bias for smart generals/cavalry
      const moveBoost = effectiveOrder === 'attack' ? 1.15 : 1.0;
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
  const aliveUnits = battle.units.filter((u) => u.alive);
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
          dealDamage(battle, attacker, target, TUNING.battle.arrowDamageScale, 0, { isRanged: true });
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
  let allyCount = 0;
  let enemyCount = 0;
  let allyProgressSum = 0;
  let enemyProgressSum = 0;
  for (const u of battle.units) {
    if (!u.alive) continue;
    // Normalized diagonal coordinate along bottom-left (0) -> top-right (1)
    const diag = (u.x / TUNING.battle.arenaWidth + (1 - u.y / TUNING.battle.arenaHeight)) * 0.5;
    if (u.side === 'ally') {
      allyCount++;
      allyProgressSum += diag;
    } else {
      enemyCount++;
      enemyProgressSum += diag;
    }
  }

  if (allyCount > 0 && enemyCount > 0) {
    const avgMid = (allyProgressSum / allyCount + enemyProgressSum / enemyCount) * 0.5;
    const countBias = (allyCount - enemyCount) / Math.max(1, allyCount + enemyCount);
    const targetGauge = clamp((avgMid - 0.5) * 165 + countBias * 60, -100, 100);
    battle.pushGauge += (targetGauge - battle.pushGauge) * Math.min(1, dt * 3);
  } else if (allyCount > 0) {
    battle.pushGauge = 100;
  } else if (enemyCount > 0) {
    battle.pushGauge = -100;
  }

  // Finish checks
  if (allyCount === 0 || enemyCount === 0 || battle.timeRemaining <= 0) {
    finalizeBattleOutcome(battle, allyCount, enemyCount);
  }
}

export function forceFinishBattle(battle, reason = 'retreat') {
  if (battle.finished) return;
  const allyCount = battle.units.filter((u) => u.alive && u.side === 'ally').length;
  const enemyCount = battle.units.filter((u) => u.alive && u.side === 'enemy').length;
  if (reason === 'retreat') {
    battle.pushGauge = Math.min(battle.pushGauge, -45);
  }
  finalizeBattleOutcome(battle, allyCount, enemyCount, reason);
}

function finalizeBattleOutcome(battle, allyCount, enemyCount, forcedReason = null) {
  battle.finished = true;
  let winner = 'draw';
  let reason = forcedReason || 'timeout';
  if (enemyCount === 0 && allyCount > 0) {
    winner = 'ally';
    reason = 'annihilation';
  } else if (allyCount === 0 && enemyCount > 0) {
    winner = 'enemy';
    reason = 'annihilation';
  } else if (forcedReason === 'retreat') {
    winner = 'enemy';
    reason = 'retreat';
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
  };
}
