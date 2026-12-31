// ============================================================================
// Rough Stone - Battle Result Reflection (Pure Logic)
// Applies casualties, proportional field knockback, general injury/capture/death,
// mid-battle defections, XP/level-up, and battle spoils back to world state.
// ============================================================================

import { TUNING } from '../config/tuning.js';
import { pushLog, getSquadAliveCount } from '../core/state.js';
import { applyGeneralLevelUp, syncGeneralDerivedStats, formatGainsText } from '../core/stats.js';
import { applyFieldPush, captureSquadPushIntent, findFactionRegroupBase } from './fieldSim.js';

export function grantGeneralXp(state, general, xpAmount) {
  if (!general || general.status === 'dead') return [];
  const levelUps = [];
  general.xp += Math.max(0, Math.round(xpAmount));
  while (general.xp >= general.nextXp) {
    general.xp -= general.nextXp;
    const res = applyGeneralLevelUp(general, { isProtagonist: Boolean(general.isProtagonist) });
    levelUps.push(res);
    const gainsText = formatGainsText(res.gains);
    const extraNote = general.isProtagonist ? '（割り振り+1pt獲得）' : '';
    pushLog(state, `【成長】${general.name} が Lv.${res.level} に成長！(${gainsText})${extraNote}`, 'good');
  }
  return levelUps;
}

export function computeBattleGoldBonus(state, battle) {
  const outcome = battle?.outcome;
  if (!outcome) {
    return { personalBonus: 0, basePersonal: 0, killBonus: 0, factionBonus: 0, protagKills: 0 };
  }
  const protagRec = outcome.summaryByGeneral?.[state?.protagonist?.generalId];
  const protagKills = protagRec ? protagRec.kills : 0;
  if (outcome.winner === 'ally') {
    const basePersonal = TUNING.domestic.battleWinPersonalBonus;
    const killBonus = protagKills * (TUNING.domestic.battleKillPersonalBonus || 8);
    return {
      personalBonus: basePersonal + killBonus,
      basePersonal,
      killBonus,
      factionBonus: TUNING.domestic.battleWinFactionBonus,
      protagKills,
    };
  }
  if (outcome.winner === 'draw') {
    return {
      personalBonus: TUNING.domestic.battleDrawPersonalBonus,
      basePersonal: TUNING.domestic.battleDrawPersonalBonus,
      killBonus: 0,
      factionBonus: 0,
      protagKills,
    };
  }
  return { personalBonus: 0, basePersonal: 0, killBonus: 0, factionBonus: 0, protagKills };
}

export function computeRetreatConsequences(outcome) {
  const rc = TUNING.battle.retreat;
  if (!outcome) return null;
  if (outcome.reason === 'solo_escape') {
    return {
      kind: 'solo_escape',
      label: '主人公単独逃走（味方を置いて離脱）',
      meritDelta: -rc.soloEscapeMeritPenalty,
      evalDelta: -rc.soloEscapeEvalPenalty,
      loyaltyDelta: -rc.soloEscapeLoyaltyPenalty,
    };
  }
  if (outcome.reason === 'rearguard_retreat') {
    return {
      kind: 'rearguard_retreat',
      label: `撤退成功（主人公が殿を務め ${outcome.rearguardSavedCount || 0}体を援護）`,
      meritDelta: rc.rearguardMeritBonus,
      evalDelta: -rc.rearguardEvalPenalty,
      loyaltyDelta: rc.rearguardLoyaltyBonus,
    };
  }
  if (outcome.reason === 'retreat') {
    return {
      kind: 'retreat',
      label: '作戦撤退（自陣側へ離脱）',
      meritDelta: -rc.retreatMeritPenalty,
      evalDelta: -rc.retreatEvalPenalty,
      loyaltyDelta: -rc.retreatLoyaltyPenalty,
    };
  }
  return null;
}

export function applyBattleResultToState(state, battle) {
  const outcome = battle.outcome;
  if (!outcome) return { ending: null, report: null };

  // Mock 55v55 skirmish from top-bar button does not alter campaign world casualties/positions
  if (battle.isMock) {
    pushLog(state, `模擬合戦（55対55）終了：${outcome.winner === 'ally' ? '味方優勢' : outcome.winner === 'enemy' ? '敵優勢' : '引き分け'}`, 'info');
    return { ending: null, report: { isMock: true, outcome } };
  }

  state.battleCount += 1;
  const allySquad = state.squads[battle.allySquadId];
  const enemySquad = state.squads[battle.enemySquadId];

  const report = {
    winner: outcome.winner,
    pushRatio: outcome.pushRatio,
    knockback: { distA: 0, distB: 0 },
    casualtiesAlly: 0,
    casualtiesEnemy: 0,
    injured: [],
    captured: [],
    defected: [],
    protagonistDead: false,
    personalGoldEarned: 0,
  };

  // 1) Persist casualties, kills, XP, injury/capture/death per general
  for (const rec of Object.values(outcome.summaryByGeneral)) {
    const gen = state.generals[rec.generalId];
    if (!gen) continue;

    const isAllyGen = allySquad && allySquad.generalIds.includes(gen.id);
    const lostSoldiers = Math.max(0, gen.soldiers - rec.survivingSoldiers);
    gen.soldiers = Math.max(0, rec.survivingSoldiers);
    gen.kills = (gen.kills || 0) + rec.kills;

    if (isAllyGen) report.casualtiesAlly += lostSoldiers;
    else report.casualtiesEnemy += lostSoldiers;

    // Persist in-battle level-ups, 5-stat growths, and remaining XP back to world state
    if (typeof rec.level === 'number') {
      gen.level = rec.level;
      gen.xp = rec.xp ?? gen.xp;
      gen.nextXp = rec.nextXp ?? gen.nextXp;
      gen.unspentStatPoints = rec.unspentStatPoints ?? gen.unspentStatPoints ?? 0;
      if (rec.stats) {
        gen.might = rec.stats.might;
        gen.leadership = rec.stats.leadership;
        gen.intelligence = rec.stats.intelligence;
        gen.charm = rec.stats.charm;
        gen.vitality = rec.stats.vitality;
      }
      syncGeneralDerivedStats(gen, { keepHpRatio: false });
      for (const lvEv of rec.levelUpsInBattle || []) {
        pushLog(
          state,
          `【合戦中成長】${gen.name} が Lv.${lvEv.level} へ到達！（${lvEv.gainsText}）`,
          'good'
        );
      }
    }

    // Post-battle participation & victory bonus XP (kill/assist XP was already granted live!)
    const won = (isAllyGen && outcome.winner === 'ally') || (!isAllyGen && outcome.winner === 'enemy');
    const postXpGain =
      TUNING.growth.xpPerBattleParticipation +
      (won ? TUNING.growth.xpPerWinBonus : 0);
    grantGeneralXp(state, gen, postXpGain);

    // Mid-battle defection persistence (still fall through to handle fallen status/HP!)
    let finalIsAlly = isAllyGen;
    if (rec.defected && allySquad && enemySquad) {
      finalIsAlly = rec.finalSide === 'ally';
      const targetSquad = finalIsAlly ? allySquad : enemySquad;
      const fromSquad = finalIsAlly ? enemySquad : allySquad;
      fromSquad.generalIds = fromSquad.generalIds.filter((id) => id !== gen.id);
      if (targetSquad.generalIds.length < TUNING.battle.maxGeneralsPerSquad && !targetSquad.generalIds.includes(gen.id)) {
        targetSquad.generalIds.push(gen.id);
      }
      gen.factionId = targetSquad.factionId;
      gen.squadId = targetSquad.id;
      gen.loyalty = 58;
      report.defected.push(gen.name);
      pushLog(state, `【寝返り】${gen.name} が ${state.factions[gen.factionId].name} へ寝返った！`, 'warn');
    }

    // General fell in battle -> Injury / Capture / Protagonist Death
    if (!rec.aliveGeneral) {
      if (gen.isProtagonist) {
        const roll = Math.random();
        if (roll < TUNING.growth.protagonistDeathHpChance) {
          gen.status = 'dead';
          gen.hp = 0;
          report.protagonistDead = true;
          pushLog(state, `【戦死】主人公 ${gen.name} は激戦の果てに命を落とした…。`, 'danger');
        } else if (roll < TUNING.growth.protagonistDeathHpChance + TUNING.growth.protagonistCaptureChance) {
          gen.status = 'captured';
          gen.capturedBy = enemySquad ? enemySquad.factionId : 'crimson';
          gen.hp = Math.round(gen.maxHp * 0.25);
          report.captured.push(gen.name);
          pushLog(state, `【捕縛】主人公 ${gen.name} は敵軍に捕らえられた！`, 'danger');
        } else {
          gen.status = 'injured';
          gen.injuryDays = TUNING.growth.protagonistInjuryDays;
          gen.hp = Math.round(gen.maxHp * 0.3);
          report.injured.push(gen.name);
          pushLog(state, `【負傷】主人公 ${gen.name} は重傷を負いつつも辛うじて生還した（療養${gen.injuryDays}日）。`, 'warn');
        }
      } else {
        const finalWon = (finalIsAlly && outcome.winner === 'ally') || (!finalIsAlly && outcome.winner === 'enemy');
        const opponentWon = !finalWon;
        if (opponentWon && !gen.isRuler && Math.random() < 0.32) {
          gen.status = 'captured';
          gen.capturedBy = finalIsAlly ? enemySquad?.factionId : allySquad?.factionId;
          gen.hp = Math.round(gen.maxHp * 0.3);
          report.captured.push(gen.name);
          pushLog(state, `【捕縛】${gen.name} が捕縛された！`, finalIsAlly ? 'danger' : 'good');
        } else {
          gen.status = 'injured';
          gen.injuryDays = TUNING.growth.protagonistInjuryDays;
          gen.hp = Math.round(gen.maxHp * 0.35);
          report.injured.push(gen.name);
          pushLog(state, `【負傷】${gen.name} が負傷離脱（療養${gen.injuryDays}日）。`, 'warn');
        }
      }
    } else {
      gen.hp = Math.max(20, Math.round(gen.maxHp * Math.max(0.3, rec.hpRatio)));
    }
  }

  // 2) RS-0004 Req 2 & 3: Billiard push & Base defense push resolution
  if (allySquad && enemySquad) {
    const isAllyRetreat =
      outcome.reason === 'retreat' ||
      outcome.reason === 'rearguard_retreat' ||
      outcome.reason === 'solo_escape';
    const isEnemyRetreat = outcome.reason === 'enemy_retreat';
    const intentA = battle.fieldIntentAlly ?? captureSquadPushIntent(state, allySquad, enemySquad);
    const intentB = battle.fieldIntentEnemy ?? captureSquadPushIntent(state, enemySquad, allySquad);
    report.knockback = applyFieldPush(state, allySquad, enemySquad, {
      aliveA: outcome.allyAlive,
      aliveB: outcome.enemyAlive,
      intentA,
      intentB,
      retreatA: isAllyRetreat,
      retreatB: isEnemyRetreat,
    });
  }

  // 3) Personal spoils, Merit, decoupled Evaluation, and Retreat/Escape Consequences
  const protagRec = outcome.summaryByGeneral[state.protagonist.generalId];
  const protagKills = protagRec ? protagRec.kills : 0;
  const retreatConseq = computeRetreatConsequences(outcome);
  report.retreatConsequences = retreatConseq;

  if (retreatConseq) {
    state.protagonist.merit = Math.max(0, state.protagonist.merit + retreatConseq.meritDelta);
    state.protagonist.evaluation = Math.max(0, state.protagonist.evaluation + retreatConseq.evalDelta);
    // Apply loyalty shift to protagonist & allied squad generals
    if (allySquad) {
      for (const gid of allySquad.generalIds) {
        const g = state.generals[gid];
        if (!g || g.status === 'dead') continue;
        g.loyalty = Math.max(0, Math.min(100, (g.loyalty ?? 60) + retreatConseq.loyaltyDelta));
      }
    }
    pushLog(
      state,
      `【${retreatConseq.label}】功績${retreatConseq.meritDelta >= 0 ? '+' : ''}${retreatConseq.meritDelta} / 評価${retreatConseq.evalDelta >= 0 ? '+' : ''}${retreatConseq.evalDelta} / 忠誠${retreatConseq.loyaltyDelta >= 0 ? '+' : ''}${retreatConseq.loyaltyDelta}`,
      retreatConseq.kind === 'rearguard_retreat' ? 'good' : 'danger'
    );
  } else {
    const meritGain = (outcome.winner === 'ally' ? 28 : outcome.winner === 'draw' ? 12 : 6) + protagKills * 6;
    state.protagonist.merit += meritGain;

    // Evaluation intentionally diverges from raw merit (politics/luck/order compliance)
    const noise = 1 + (Math.random() * 2 - 1) * TUNING.growth.meritEvaluationNoise;
    const evalGain = Math.max(1, Math.round(meritGain * noise * 0.78));
    state.protagonist.evaluation += evalGain;
  }

  const goldBonus = computeBattleGoldBonus(state, battle);
  report.personalGoldEarned = goldBonus.personalBonus;
  report.factionGoldEarned = goldBonus.factionBonus;
  if (goldBonus.personalBonus > 0) {
    state.protagonist.personalGold += goldBonus.personalBonus;
    pushLog(
      state,
      `【勝利ボーナス】個人金 +${goldBonus.personalBonus}G（基本${goldBonus.basePersonal}G + 撃破${goldBonus.killBonus}G）`,
      'good'
    );
  }
  if (goldBonus.factionBonus > 0 && allySquad && state.factions[allySquad.factionId]) {
    state.factions[allySquad.factionId].treasury += goldBonus.factionBonus;
    pushLog(
      state,
      `【戦果報奨】勢力資金 +${goldBonus.factionBonus}G`,
      'good'
    );
  }

  // If a squad has zero alive generals left (all injured/captured), regroup at friendly capital (or owned base)
  for (const sq of [allySquad, enemySquad]) {
    if (!sq) continue;
    if (getSquadAliveCount(state, sq).generals === 0) {
      sq.targetX = null;
      sq.targetY = null;
      sq.targetBaseId = null;
      sq.targetSquadId = null;
      sq.vx = 0;
      sq.vy = 0;
      const cap = findFactionRegroupBase(state, sq.factionId);
      if (cap) {
        sq.x = cap.x;
        sq.y = cap.y;
        sq.stationedBaseId = cap.id;
      } else {
        sq.stationedBaseId = null;
      }
    }
  }

  const label =
    outcome.reason === 'enemy_retreat'
      ? '敵守備撤退'
      : outcome.winner === 'ally'
      ? '勝利'
      : outcome.winner === 'enemy'
      ? '敗北'
      : '引き分け';
  const fmtPush = (d) => (d > 0.5 ? `${Math.round(d)}px押出` : '0維持');
  const modeTag = report.knockback.mode === 'base_defense' ? '拠点防衛' : '押し合い';
  pushLog(
    state,
    `【合戦結果:${label}】味方損耗${report.casualtiesAlly}兵 / 敵損耗${report.casualtiesEnemy}兵 / ${modeTag}(味方${fmtPush(report.knockback.distA ?? 0)}・敵${fmtPush(report.knockback.distB ?? 0)})`,
    outcome.winner === 'ally' ? 'good' : 'warn'
  );

  state.lastBattleReport = report;

  // 4) Check Protagonist Death ending
  let ending = null;
  if (report.protagonistDead) {
    ending = {
      type: 'protagonist_dead',
      title: '名もなき武将の戦死',
      summary: `第${state.day}日、主人公レンは戦場の露と消えた。勢力同士の戦争はなおも続くが、一人の兵士の物語はここで幕を閉じる。`,
      day: state.day,
    };
  }

  return { ending, report };
}
