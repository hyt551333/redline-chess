/**
 * ============================================================================
 * ai.js — M5 西洋棋 AI 引擎（吃王斬殺・戰損破線倒戈・防破線生存・分級經濟決策）
 * ============================================================================
 */

window.ChessApp = window.ChessApp || {};

window.ChessApp.AI = (function () {
  const {
    BOARD_SIZE,
    PIECE_VALUES,
    PST,
    SHOP_ITEMS,
    WAR_LOSS_LIMIT,
    WAR_LOSS_VALUES,
    TERRAIN_HILL,
    AI_TIME_LIMITS_MS,
    AI_PROFILES,
    AI_EVAL_WEIGHTS,
  } = window.ChessApp.Config;
  const Rules = window.ChessApp.Rules;

  const MATE_SCORE = 100000;
  const INF = 9999999;
  const DEFAULT_TIME_LIMIT_MS = 3000;

  const KING_DIRS = [
    [-1, -1], [-1, 0], [-1, 1],
    [0, -1],           [0, 1],
    [1, -1],  [1, 0],  [1, 1],
  ];

  const ORTHO_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const DIAG_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

  function getProfile(level) {
    return AI_PROFILES[level] || AI_PROFILES[2];
  }

  function getTimeLimitForSize(size) {
    return (AI_TIME_LIMITS_MS && AI_TIME_LIMITS_MS[size]) || DEFAULT_TIME_LIMIT_MS;
  }

  function getPstValue(type, color, r, c, size) {
    if (!PST[type]) return 0;
    const pstRow = color === 'w' ? r : (size - 1 - r);
    if (size === 8) return PST[type][pstRow][c];
    const mr = Math.round((pstRow * 7) / (size - 1));
    const mc = Math.round((c * 7) / (size - 1));
    return PST[type][mr][mc];
  }

  function getLossPoints(piece) {
    if (!piece) return 0;
    return WAR_LOSS_VALUES[piece[1]] || 0;
  }

  /**
   * [M5] 計算單方戰損逼近上限的非線性壓力值（越高代表該方越接近倒戈）
   *   - 一般進度：每點 +22 cp
   *   - 進入后殺警戒區（剩餘 <= 9）：每點額外 +24 cp
   *   - 進入車殺紅區（剩餘 <= 5）：每點額外 +65 cp
   *   - 進入收頭臨界（剩餘 <= 3）：每點額外 +110 cp
   */
  function calcAttritionPressure(loss, limit) {
    const safeLimit = limit || WAR_LOSS_LIMIT;
    const clamped = Math.max(0, Math.min(safeLimit, loss || 0));
    const rem = safeLimit - clamped;

    let pressure = clamped * AI_EVAL_WEIGHTS.ATTRITION_BASE_PER_PT;
    if (rem <= 9) pressure += (10 - rem) * AI_EVAL_WEIGHTS.ATTRITION_WARN_PER_PT;
    if (rem <= 5) pressure += (6 - rem) * AI_EVAL_WEIGHTS.ATTRITION_CRIT_PER_PT;
    if (rem <= 3) pressure += (4 - rem) * AI_EVAL_WEIGHTS.ATTRITION_EXEC_PER_PT;
    return pressure;
  }

  function applyAttritionStep(attr, move, mover) {
    if (!attr || !attr.enabled) return null;
    const opp = Rules.oppositeColor(mover);
    const capLoss = (move.captured && move.captured[1] !== 'K') ? getLossPoints(move.captured) : 0;
    const selfLoss = (move.triggeredMine && move.piece[1] !== 'K') ? getLossPoints(move.piece) : 0;

    attr[opp] += capLoss;
    attr[mover] += selfLoss;

    return { opp, capLoss, selfLoss };
  }

  function revertAttritionStep(attr, mover, delta) {
    if (!attr || !delta) return;
    attr[delta.opp] -= delta.capLoss;
    attr[mover] -= delta.selfLoss;
  }

  function applyTreasureStep(stats, move, mover) {
    if (!stats || !move.collectedTreasure) return 0;
    const delta = mover === 'w'
      ? AI_EVAL_WEIGHTS.TREASURE_PICKUP_CP
      : -AI_EVAL_WEIGHTS.TREASURE_PICKUP_CP;
    stats.treasureCp += delta;
    return delta;
  }

  function revertTreasureStep(stats, delta) {
    if (stats && delta) stats.treasureCp -= delta;
  }

  /** 這一步是否會讓 color 方戰損「剛好跨過」上限 */
  function breaches(attr, color, added) {
    if (!attr || !attr.enabled) return false;
    const before = attr[color] || 0;
    return before < attr.limit && before + added >= attr.limit;
  }

  /**
   * 搜尋用：套用走法後，若輪到的一方已達上限就模擬倒戈。
   * 同分時固定取第一顆，避免搜尋結果被隨機雜訊干擾。
   */
  function enterNode(board, terrain, attr, move, nextColor) {
    Rules.applyMoveFast(board, move, terrain);
    if (attr && attr.enabled && attr[nextColor] >= attr.limit) {
      return Rules.applyDefection(board, nextColor, () => 0);
    }
    return null;
  }

  function leaveNode(board, terrain, move, defection) {
    Rules.revertDefection(board, defection);
    Rules.revertMoveFast(board, move, terrain);
  }

  /** 已破線方的劣勢分：固定分 + 即將倒戈的兩顆最低分棋子 */
  function defectionPenalty(board, color) {
    const size = Rules.getBoardSize(board);
    const vals = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const p = board[r][c];
        if (p && p[0] === color && p[1] !== 'K') vals.push(PIECE_VALUES[p[1]] || 0);
      }
    }
    if (vals.length === 0) return 0;
    vals.sort((a, b) => a - b);
    return AI_EVAL_WEIGHTS.DEFECTION_ACTIVE_CP + vals[0] + (vals[1] || 0) * 0.5;
  }

  /**
   * [M5 吃王斬殺壓制評估] 計算雙方國王安全與獵王壓迫（壓縮敵王逃生格 + 將軍壓制）
   */
  function evaluateKingHunt(board, terrain, wKing, bKing) {
    const size = Rules.getBoardSize(board);
    let bonus = 0;

    const evalKingVulnerability = (kingPos, victimColor) => {
      if (!kingPos) return 0;
      const attackerColor = Rules.oppositeColor(victimColor);
      let vuln = 0;

      if (Rules.isSquareAttacked(board, kingPos.r, kingPos.c, attackerColor, terrain)) {
        vuln += AI_EVAL_WEIGHTS.KING_CHECK_BONUS;
      }

      let safeEscapes = 0;
      let totalAdjacent = 0;
      for (let i = 0; i < KING_DIRS.length; i++) {
        const nr = kingPos.r + KING_DIRS[i][0];
        const nc = kingPos.c + KING_DIRS[i][1];
        if (!Rules.inBounds(nr, nc, size)) continue;
        totalAdjacent++;
        if (Rules.isHill(terrain, nr, nc) || Rules.isMine(terrain, nr, nc)) continue;
        const occ = board[nr][nc];
        if (occ && occ[0] === victimColor) continue;

        if (Rules.isPortal(terrain, nr, nc)) {
          const exit = Rules.findOtherPortal(terrain, nr, nc);
          if (exit) {
            const exitOcc = board[exit.r][exit.c];
            if (exitOcc && exitOcc[0] === victimColor) continue;
            if (occ && exitOcc) continue;
            if (!Rules.isSquareAttacked(board, exit.r, exit.c, attackerColor, terrain)) {
              safeEscapes++;
            }
            continue;
          }
        }

        if (!Rules.isSquareAttacked(board, nr, nc, attackerColor, terrain)) {
          safeEscapes++;
        }
      }

      // 逃生格越少，被吃王／將死的風險越高
      if (totalAdjacent > 0 && safeEscapes <= 2) {
        vuln += (3 - safeEscapes) * AI_EVAL_WEIGHTS.KING_LOW_MOBILITY_BONUS;
      }
      return vuln;
    };

    // 黑王越危險對白方越有利；白王越危險對黑方越有利
    bonus += evalKingVulnerability(bKing, 'b');
    bonus -= evalKingVulnerability(wKing, 'w');
    return bonus;
  }

  /**
   * [M5 推進戰損 20 臨界 & 防己方破 20 生存評估]
   *   - 當某方戰損已進入危險區（剩餘容錯 <= 9），立即掃描盤面：
   *     若該方有單顆價值 >= 剩餘容錯的棋子正處於敵方火力覆蓋下，給予高額生存懲罰
   *     （逼使 AI 立即撤退、保護或反吃，絕不輕易送掉關鍵棋子導致破 20 落敗）。
   */
  function evaluateCriticalAttritionThreats(board, terrain, attrition) {
    if (!attrition || !attrition.enabled) return 0;
    const limit = attrition.limit || WAR_LOSS_LIMIT;
    const wRem = Math.max(0, limit - (attrition.w || 0));
    const bRem = Math.max(0, limit - (attrition.b || 0));
    if (wRem > 9 && bRem > 9) return 0;

    const size = Rules.getBoardSize(board);
    let score = 0;
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const p = board[r][c];
        if (!p || p[1] === 'K') continue;
        const pColor = p[0];
        const lossVal = WAR_LOSS_VALUES[p[1]] || 0;
        const sideRem = pColor === 'w' ? wRem : bRem;

        if (sideRem > 0 && sideRem <= 9 && lossVal >= sideRem) {
          if (Rules.isBunker(terrain, r, c)) continue;
          const opp = Rules.oppositeColor(pColor);
          const underAttack = Rules.isSquareAttacked(board, r, c, opp, terrain);
          if (underAttack) {
            const defended = Rules.isSquareAttacked(board, r, c, pColor, terrain);
            // 若敵方只需吃掉這顆棋子就能讓該方戰損 >= 20，即使有保護也無法換回敗局！
            const penalty = defended
              ? AI_EVAL_WEIGHTS.SELF_BUST_DEFENDED
              : AI_EVAL_WEIGHTS.SELF_BUST_UNDEFENDED;
            score += pColor === 'w' ? -penalty : penalty;
          }
        }
      }
    }
    return score;
  }

  /**
   * [M5 核心靜態評分] 同時整合：
   *   1. 子力價值 + 位置權重（PST）
   *   2. 吃王斬殺壓迫（將軍＋壓縮逃生格）
   *   3. 推進敵方戰損至 20 分的非線性臨界獎勵
   *   4. 避免己方戰損破 20 的高危生存懲罰
   *   5. 公開經濟勢差（選配，僅供參考不壓過戰術）
   */
  function evaluateBoard(board, usePST, attrition = null, terrain = null, economy = null) {
    const size = Rules.getBoardSize(board);
    let score = 0;
    let wKing = null;
    let bKing = null;

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const piece = board[r][c];
        if (!piece) continue;

        const color = piece[0];
        const type = piece[1];
        if (type === 'K') {
          if (color === 'w') wKing = { r, c };
          else bKing = { r, c };
        }

        let val = PIECE_VALUES[type] || 0;
        if (usePST) {
          val += getPstValue(type, color, r, c, size);
        }
        if (type !== 'K' && Rules.isBunker(terrain, r, c)) {
          val += AI_EVAL_WEIGHTS.BUNKER_OCCUPY_CP + Math.round((PIECE_VALUES[type] || 0) * 0.05);
        }

        score += color === 'w' ? val : -val;
      }
    }

    // 1. 吃王斬殺壓迫（Lv.2 / Lv.3 啟用）
    if (usePST) {
      score += evaluateKingHunt(board, terrain, wKing, bKing);
    }

    // 2. 戰損 20 臨界曲線 + 避免己方破 20 高危懲罰
    if (attrition && attrition.enabled) {
      const limit = attrition.limit || WAR_LOSS_LIMIT;
      const wPress = calcAttritionPressure(attrition.w || 0, limit);
      const bPress = calcAttritionPressure(attrition.b || 0, limit);
      score += (bPress - wPress);
      if ((attrition.w || 0) >= limit) score -= defectionPenalty(board, 'w');
      if ((attrition.b || 0) >= limit) score += defectionPenalty(board, 'b');

      if (usePST) {
        score += evaluateCriticalAttritionThreats(board, terrain, attrition);
      }
    }

    // 3. 公開經濟勢差微調（錢包 + 補償骰期望潛力）
    if (economy && economy.enabled) {
      const wEco = (economy.walletW || 0) * AI_EVAL_WEIGHTS.ECONOMY_WALLET_CP
        + (economy.compW || 0) * AI_EVAL_WEIGHTS.ECONOMY_COMP_DICE_CP;
      const bEco = (economy.walletB || 0) * AI_EVAL_WEIGHTS.ECONOMY_WALLET_CP
        + (economy.compB || 0) * AI_EVAL_WEIGHTS.ECONOMY_COMP_DICE_CP;
      score += (wEco - bEco);
    }

    return score;
  }

  /**
   * [M5] 雙勝利感知走法排序：優先嘗試吃王、戰損 20 收頭步，排斥踩雷自爆破 20
   */
  function scoreMoveForOrdering(move, attrition, mover) {
    let s = 0;

    if (move.captured) {
      if (move.captured[1] === 'K') return 1000000;
      const victimVal = PIECE_VALUES[move.captured[1]] || 0;
      const attackerVal = PIECE_VALUES[move.piece[1]] || 0;
      s += 10000 + victimVal * 10 - attackerVal;

      if (attrition && attrition.enabled && mover) {
        const opp = Rules.oppositeColor(mover);
        const capLoss = getLossPoints(move.captured);
        const oppAfter = (attrition[opp] || 0) + capLoss;
        if (breaches(attrition, opp, capLoss)) {
          s += 20000; // 打破對方上限，啟動倒戈
        } else if (oppAfter >= attrition.limit - 4) {
          s += 4500 + capLoss * 300;
        }
      }
    }

    if (move.promotedTo) {
      s += 8000 + (PIECE_VALUES[move.promotedTo[1]] || 0);
    }

    if (move.bunkerBreak) {
      s += AI_EVAL_WEIGHTS.BUNKER_BREAK_ORDER_BONUS;
    }

    if (move.collectedTreasure) {
      s += 3500;
    }

    if (move.teleportTo && !move.captured) {
      s += 350;
    }

    if (move.triggeredMine) {
      s -= 6000 + (PIECE_VALUES[move.piece[1]] || 0) * 4;
      if (attrition && attrition.enabled && mover) {
        if (breaches(attrition, mover, getLossPoints(move.piece))) {
          s -= 20000; // 踩雷讓自己破線，排到最後
        }
      }
    }
    return s;
  }

  function sortMoves(moves, attrition = null, mover = null) {
    moves.sort((a, b) => scoreMoveForOrdering(b, attrition, mover) - scoreMoveForOrdering(a, attrition, mover));
  }

  function checkTimeout(stats) {
    if ((stats.nodes & 255) === 0) {
      if (performance.now() - stats.startTime >= stats.timeLimitMs) {
        stats.timedOut = true;
      }
    }
    return stats.timedOut;
  }

  function quiescence(board, terrain, attrition, alpha, beta, color, epTarget, qDepth, ply, stats) {
    stats.nodes++;
    if (checkTimeout(stats)) return 0;

    const standPat = evaluateBoard(board, true, attrition, terrain) + (stats.treasureCp || 0);
    const isMax = color === 'w';

    if (qDepth <= 0) return standPat;

    if (isMax) {
      if (standPat >= beta) return beta;
      if (standPat > alpha) alpha = standPat;
    } else {
      if (standPat <= alpha) return alpha;
      if (standPat < beta) beta = standPat;
    }

    const allMoves = Rules.getAllLegalMoves(board, color, epTarget, terrain);
    if (allMoves.length === 0) {
      if (Rules.isInCheck(board, color, terrain)) {
        return isMax ? -(MATE_SCORE - ply) : (MATE_SCORE - ply);
      }
      return 0;
    }

    const tacticalMoves = [];
    for (let i = 0; i < allMoves.length; i++) {
      if (
        allMoves[i].captured ||
        allMoves[i].promotedTo ||
        allMoves[i].collectedTreasure ||
        allMoves[i].bunkerBreak
      ) {
        tacticalMoves.push(allMoves[i]);
      }
    }
    if (tacticalMoves.length === 0) return standPat;

    sortMoves(tacticalMoves, attrition, color);
    const nextColor = Rules.oppositeColor(color);

    if (isMax) {
      let best = standPat;
      for (let i = 0; i < tacticalMoves.length; i++) {
        const m = tacticalMoves[i];
        if (m.captured && m.captured[1] === 'K') return MATE_SCORE - ply;

        const delta = applyAttritionStep(attrition, m, color);
        const tDelta = applyTreasureStep(stats, m, color);
        const nextEp = Rules.getNextEnPassantTarget(m);
        const turned = enterNode(board, terrain, attrition, m, nextColor);
        const val = quiescence(board, terrain, attrition, alpha, beta, nextColor, nextEp, qDepth - 1, ply + 1, stats);
        leaveNode(board, terrain, m, turned);
        revertTreasureStep(stats, tDelta);
        revertAttritionStep(attrition, color, delta);

        if (stats.timedOut) return best;
        if (val > best) best = val;
        if (val > alpha) alpha = val;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = standPat;
      for (let i = 0; i < tacticalMoves.length; i++) {
        const m = tacticalMoves[i];
        if (m.captured && m.captured[1] === 'K') return -(MATE_SCORE - ply);

        const delta = applyAttritionStep(attrition, m, color);
        const tDelta = applyTreasureStep(stats, m, color);
        const nextEp = Rules.getNextEnPassantTarget(m);
        const turned = enterNode(board, terrain, attrition, m, nextColor);
        const val = quiescence(board, terrain, attrition, alpha, beta, nextColor, nextEp, qDepth - 1, ply + 1, stats);
        leaveNode(board, terrain, m, turned);
        revertTreasureStep(stats, tDelta);
        revertAttritionStep(attrition, color, delta);

        if (stats.timedOut) return best;
        if (val < best) best = val;
        if (val < beta) beta = val;
        if (beta <= alpha) break;
      }
      return best;
    }
  }

  function alphaBeta(board, terrain, attrition, depth, alpha, beta, color, epTarget, ply, options, stats) {
    stats.nodes++;
    if (checkTimeout(stats)) return 0;

    if (depth === 0) {
      if (options.useQuiescence) {
        return quiescence(board, terrain, attrition, alpha, beta, color, epTarget, 2, ply, stats);
      }
      return evaluateBoard(board, options.usePST, attrition, terrain) + (stats.treasureCp || 0);
    }

    const moves = Rules.getAllLegalMoves(board, color, epTarget, terrain);
    const isMax = color === 'w';

    if (moves.length === 0) {
      if (Rules.isInCheck(board, color, terrain)) {
        return isMax ? -(MATE_SCORE - ply) : (MATE_SCORE - ply);
      }
      return 0;
    }

    if (options.useOrdering) sortMoves(moves, attrition, color);

    const nextColor = Rules.oppositeColor(color);

    if (isMax) {
      let best = -INF;
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        if (m.captured && m.captured[1] === 'K') return MATE_SCORE - ply;

        const delta = applyAttritionStep(attrition, m, color);
        const tDelta = applyTreasureStep(stats, m, color);
        const nextEp = Rules.getNextEnPassantTarget(m);
        const turned = enterNode(board, terrain, attrition, m, nextColor);
        const val = alphaBeta(board, terrain, attrition, depth - 1, alpha, beta, nextColor, nextEp, ply + 1, options, stats);
        leaveNode(board, terrain, m, turned);
        revertTreasureStep(stats, tDelta);
        revertAttritionStep(attrition, color, delta);

        if (stats.timedOut) return best;
        if (val > best) best = val;
        if (val > alpha) alpha = val;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = INF;
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        if (m.captured && m.captured[1] === 'K') return -(MATE_SCORE - ply);

        const delta = applyAttritionStep(attrition, m, color);
        const tDelta = applyTreasureStep(stats, m, color);
        const nextEp = Rules.getNextEnPassantTarget(m);
        const turned = enterNode(board, terrain, attrition, m, nextColor);
        const val = alphaBeta(board, terrain, attrition, depth - 1, alpha, beta, nextColor, nextEp, ply + 1, options, stats);
        leaveNode(board, terrain, m, turned);
        revertTreasureStep(stats, tDelta);
        revertAttritionStep(attrition, color, delta);

        if (stats.timedOut) return best;
        if (val < best) best = val;
        if (val < beta) beta = val;
        if (beta <= alpha) break;
      }
      return best;
    }
  }

  function pickLv1Move(board, terrain, attrition, color, epTarget, allowKingCapture, stats) {
    const moves = Rules.getAllLegalMoves(board, color, epTarget, terrain, allowKingCapture);
    stats.nodes = moves.length;
    if (moves.length === 0) {
      return { move: null, score: evaluateBoard(board, false, attrition, terrain), reachedDepth: 1, intentTag: '' };
    }

    // 1. 吃王即勝
    for (let i = 0; i < moves.length; i++) {
      if (moves[i].captured && moves[i].captured[1] === 'K') {
        return {
          move: moves[i],
          score: color === 'w' ? MATE_SCORE : -MATE_SCORE,
          reachedDepth: 1,
          intentTag: '吃王斬殺',
        };
      }
    }

    // 3. 一步將死
    const nextColor = Rules.oppositeColor(color);
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const nextEp = Rules.getNextEnPassantTarget(m);
      const delta = applyAttritionStep(attrition, m, color);
      const turned = enterNode(board, terrain, attrition, m, nextColor);
      const oppMoves = Rules.getAllLegalMoves(board, nextColor, nextEp, terrain);
      const isMate = oppMoves.length === 0 && Rules.isInCheck(board, nextColor, terrain);
      leaveNode(board, terrain, m, turned);
      revertAttritionStep(attrition, color, delta);
      if (isMate) {
        return {
          move: m,
          score: color === 'w' ? (MATE_SCORE - 1) : -(MATE_SCORE - 1),
          reachedDepth: 1,
          intentTag: '一步將死',
        };
      }
    }

    // 4. 避開踩雷；75% 機率優先吃子／升變／破盾，其次 75% 機率主動撿寶或進駐碉堡
    const nonSelfBust = moves.filter((m) => !m.triggeredMine);
    const pool = nonSelfBust.length > 0 ? nonSelfBust : moves;
    const captures = pool.filter((m) => m.captured || m.promotedTo || m.bunkerBreak);
    const objectives = pool.filter(
      (m) => m.collectedTreasure || (m.piece[1] !== 'K' && Rules.isBunker(terrain, m.to.r, m.to.c))
    );
    let chosen;
    let intentTag = '直覺落子';
    if (captures.length > 0 && Math.random() < 0.75) {
      chosen = captures[Math.floor(Math.random() * captures.length)];
      if (chosen.bunkerBreak) intentTag = '擊碎碉堡';
      else if (chosen.collectedTreasure) intentTag = '奪取寶藏';
    } else if (objectives.length > 0 && Math.random() < 0.75) {
      chosen = objectives[Math.floor(Math.random() * objectives.length)];
      intentTag = chosen.collectedTreasure ? '奪取寶藏' : '進駐碉堡';
    } else {
      chosen = pool[Math.floor(Math.random() * pool.length)];
    }

    const tBonus = chosen.collectedTreasure
      ? (color === 'w' ? AI_EVAL_WEIGHTS.TREASURE_PICKUP_CP : -AI_EVAL_WEIGHTS.TREASURE_PICKUP_CP)
      : 0;
    Rules.applyMoveFast(board, chosen, terrain);
    const score = evaluateBoard(board, false, attrition, terrain) + tBonus;
    Rules.revertMoveFast(board, chosen, terrain);

    return { move: chosen, score, reachedDepth: 1, intentTag };
  }

  function searchRootAtDepth(board, terrain, attrition, moves, color, depth, options, noiseRange, stats) {
    const isMax = color === 'w';
    const nextColor = Rules.oppositeColor(color);

    let bestMove = moves[0];
    let bestScore = isMax ? -INF : INF;
    let bestNoisyScore = isMax ? -INF : INF;
    let alpha = -INF;
    let beta = INF;

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      let val;

      if (m.captured && m.captured[1] === 'K') {
        val = isMax ? MATE_SCORE : -MATE_SCORE;
      } else {
        const delta = applyAttritionStep(attrition, m, color);
        const tDelta = applyTreasureStep(stats, m, color);
        const nextEp = Rules.getNextEnPassantTarget(m);
        const turned = enterNode(board, terrain, attrition, m, nextColor);
        val = alphaBeta(board, terrain, attrition, depth - 1, alpha, beta, nextColor, nextEp, 1, options, stats);
        leaveNode(board, terrain, m, turned);
        revertTreasureStep(stats, tDelta);
        revertAttritionStep(attrition, color, delta);
      }

      if (stats.timedOut) return null;

      const isMateVal = Math.abs(val) >= MATE_SCORE - 1000;
      const noise = (isMateVal || options.tightAlphaBeta) ? 0 : (Math.random() * 2 - 1) * noiseRange;
      const noisyVal = val + noise;

      if (isMax) {
        if (noisyVal > bestNoisyScore) {
          bestNoisyScore = noisyVal;
          bestScore = val;
          bestMove = m;
        }
        if (options.tightAlphaBeta && val > alpha) alpha = val;
      } else {
        if (noisyVal < bestNoisyScore) {
          bestNoisyScore = noisyVal;
          bestScore = val;
          bestMove = m;
        }
        if (options.tightAlphaBeta && val < beta) beta = val;
      }
    }

    return { move: bestMove, score: bestScore };
  }

  function classifyMoveIntent(move, score, color, attrition) {
    if (!move) return '';
    if (move.captured && move.captured[1] === 'K') return '吃王斬殺';
    if (attrition && attrition.enabled) {
      const opp = Rules.oppositeColor(color);
      const capLoss = move.captured ? getLossPoints(move.captured) : 0;
      if (breaches(attrition, opp, capLoss)) return '戰損破線';
      if ((attrition[opp] || 0) >= attrition.limit - 6 && move.captured) return '推進戰損';
      const myRem = attrition.limit - (attrition[color] || 0);
      if (myRem > 0 && myRem <= 5) return '避險守線';
    }
    const isMyWin = color === 'w' ? score >= MATE_SCORE - 1000 : score <= -(MATE_SCORE - 1000);
    if (isMyWin) return '必勝斬殺';
    if (move.bunkerBreak) return '擊碎碉堡';
    if (move.collectedTreasure) return '奪取寶藏';
    if (move.teleportTo) return '傳送突襲';
    return '';
  }

  function pickSearchMove(board, terrain, attrition, color, epTarget, level, allowKingCapture, stats) {
    const profile = getProfile(level);
    const moves = Rules.getAllLegalMoves(board, color, epTarget, terrain, allowKingCapture);
    if (moves.length === 0) {
      return { move: null, score: evaluateBoard(board, profile.usePST, attrition, terrain), reachedDepth: 0, intentTag: '' };
    }

    // 勝利條件 1：能直接吃敵王，立刻出手
    for (let i = 0; i < moves.length; i++) {
      if (moves[i].captured && moves[i].captured[1] === 'K') {
        stats.nodes = 1;
        return {
          move: moves[i],
          score: color === 'w' ? MATE_SCORE : -MATE_SCORE,
          reachedDepth: 1,
          intentTag: '吃王斬殺',
        };
      }
    }

    if (moves.length === 1) {
      const m0 = moves[0];
      const tBonus = m0.collectedTreasure
        ? (color === 'w' ? AI_EVAL_WEIGHTS.TREASURE_PICKUP_CP : -AI_EVAL_WEIGHTS.TREASURE_PICKUP_CP)
        : 0;
      Rules.applyMoveFast(board, m0, terrain);
      const score = evaluateBoard(board, profile.usePST, attrition, terrain) + tBonus;
      Rules.revertMoveFast(board, m0, terrain);
      stats.nodes = 1;
      return { move: m0, score, reachedDepth: 1, intentTag: classifyMoveIntent(m0, score, color, attrition) };
    }

    const options = {
      usePST: profile.usePST,
      useOrdering: true,
      useQuiescence: profile.useQuiescence,
      tightAlphaBeta: profile.tightAlphaBeta,
    };

    for (let i = moves.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = moves[i];
      moves[i] = moves[j];
      moves[j] = tmp;
    }
    sortMoves(moves, attrition, color);

    let bestResult = { move: moves[0], score: evaluateBoard(board, profile.usePST, attrition, terrain) };
    let reachedDepth = 0;

    for (let d = 1; d <= profile.maxDepth; d++) {
      if (bestResult.move) {
        const idx = moves.indexOf(bestResult.move);
        if (idx > 0) {
          moves.splice(idx, 1);
          moves.unshift(bestResult.move);
        }
      }

      const depthResult = searchRootAtDepth(board, terrain, attrition, moves, color, d, options, profile.noiseRange, stats);
      if (!depthResult) break;

      bestResult = depthResult;
      reachedDepth = d;

      if (Math.abs(bestResult.score) >= MATE_SCORE - 1000) break;
    }

    return {
      move: bestResult.move,
      score: bestResult.score,
      reachedDepth,
      intentTag: classifyMoveIntent(bestResult.move, bestResult.score, color, attrition),
    };
  }

  function computeBestMove(
    board,
    color,
    epTarget,
    level,
    timeLimitMs = null,
    terrain = null,
    allowKingCapture = false,
    attritionInfo = null
  ) {
    const size = Rules.getBoardSize(board);
    const resolvedTimeLimitMs = (typeof timeLimitMs === 'number' && timeLimitMs > 0)
      ? timeLimitMs
      : getTimeLimitForSize(size);
    const boardCopy = Rules.cloneBoard(board);
    const terrainCopy = Rules.cloneTerrain(terrain, size);
    const attritionCopy = (attritionInfo && attritionInfo.enabled)
      ? {
          enabled: true,
          limit: attritionInfo.limit || WAR_LOSS_LIMIT,
          w: attritionInfo.w || 0,
          b: attritionInfo.b || 0,
        }
      : null;

    const stats = {
      nodes: 0,
      startTime: performance.now(),
      timeLimitMs: resolvedTimeLimitMs,
      timedOut: false,
      treasureCp: 0,
    };

    let result;
    if (level === 1) {
      result = pickLv1Move(boardCopy, terrainCopy, attritionCopy, color, epTarget, allowKingCapture, stats);
    } else {
      result = pickSearchMove(boardCopy, terrainCopy, attritionCopy, color, epTarget, level, allowKingCapture, stats);
    }

    const elapsedMs = Math.round(performance.now() - stats.startTime);

    return {
      move: result.move,
      score: result.score,
      elapsedMs,
      nodes: stats.nodes,
      reachedDepth: result.reachedDepth,
      timedOut: stats.timedOut,
      intentTag: result.intentTag || '',
    };
  }

  /**
   * [M5] 評估空降點是否被鄰近山丘堵死（避免將車／象空降到射線受阻格）
   */
  function countAdjacentHills(terrain, r, c, dirs) {
    if (!terrain) return 0;
    const size = Rules.getBoardSize(terrain);
    let blocked = 0;
    for (let i = 0; i < dirs.length; i++) {
      const nr = r + dirs[i][0];
      const nc = c + dirs[i][1];
      if (Rules.inBounds(nr, nc, size) && terrain[nr][nc] === TERRAIN_HILL) blocked++;
    }
    return blocked;
  }

  /**
   * [M3 / M5] 精算 AI 在單格空降特定棋子的戰術價值：
   *   1. 位置權重 (PST) 與解將能力
   *   2. 是否會遭敵方白吃；若該棋子一死即令己方戰損破 20，給予禁止級重罰
   *   3. 是否直接威脅敵王或威脅可打穿敵方 20 戰損的高價值敵子
   *   4. 避開山丘封鎖車／象射線的死位
   */
  function scoreAirdropSquare(board, terrain, color, pieceType, r, c, ctx = null) {
    const size = Rules.getBoardSize(board);
    const opp = Rules.oppositeColor(color);
    const myLossRem = ctx && typeof ctx.myLossRem === 'number' ? ctx.myLossRem : 99;
    const oppLossRem = ctx && typeof ctx.oppLossRem === 'number' ? ctx.oppLossRem : 99;
    const strictGuard = Boolean(ctx && ctx.strictSurvivalGuard);
    let score = getPstValue(pieceType, color, r, c, size);

    // 避免將滑行大子空降在被山丘卡死方向的格子
    if (pieceType === 'R') score -= countAdjacentHills(terrain, r, c, ORTHO_DIRS) * 28;
    else if (pieceType === 'B') score -= countAdjacentHills(terrain, r, c, DIAG_DIRS) * 28;

    board[r][c] = color + pieceType;
    const stillInCheck = Rules.isInCheck(board, color, terrain);
    const attackedByEnemy = Rules.isSquareAttacked(board, r, c, opp, terrain);
    const defendedByFriend = Rules.isSquareAttacked(board, r, c, color, terrain);
    const myVal = PIECE_VALUES[pieceType] || 100;
    const pieceLossPts = WAR_LOSS_VALUES[pieceType] || 0;

    if (stillInCheck) {
      score -= 900;
    }

    if (attackedByEnemy) {
      // [M5 防破 20 生存保護] 若此棋一死就會讓我方戰損直接 >= 20，嚴禁送在敵方火力下
      if (strictGuard && pieceLossPts >= myLossRem) {
        score -= 2200;
      } else {
        const highLossDanger = myLossRem <= 6;
        const riskMult = highLossDanger ? 1.65 : 1.18;
        score -= defendedByFriend ? myVal * 0.42 : myVal * riskMult;
      }
    } else {
      score += 28;
    }

    // 若空降後能立即將軍或威脅可推進敵方戰損破 20 的目標，給予額外加分
    if (!attackedByEnemy) {
      if (Rules.isInCheck(board, opp, terrain)) {
        score += 55;
      }
      if (oppLossRem > 0 && oppLossRem <= 9) {
        const pseudo = Rules.getLegalMovesForSquare(board, r, c, null, terrain, false);
        let bestThreat = 0;
        for (let i = 0; i < pseudo.length; i++) {
          const cap = pseudo[i].captured;
          if (!cap || pseudo[i].triggeredMine) continue;
          const capLoss = WAR_LOSS_VALUES[cap[1]] || 0;
          if (capLoss >= oppLossRem) bestThreat = Math.max(bestThreat, 90);
          else if (capLoss >= 3) bestThreat = Math.max(bestThreat, capLoss * 10);
        }
        score += bestThreat;
      }
    }

    board[r][c] = null;
    return score;
  }

  /**
   * [M5] 依難度決定 AI 本回合是否應擲補償骰（盤中不爆牌）
   */
  function shouldAiRollCompDice(state, color, level, myAdvantage, myLossRem, oppLossRem) {
    const profile = getProfile(level);
    const compCount = state.compDice[color] || 0;
    if (compCount <= 0) return false;

    // 任何難度在無合法步救援或被將軍時必擲補償骰
    if (state.rescueRequired || state.inCheck) return true;

    const wallet = state.wallet[color] || 0;
    const opp = Rules.oppositeColor(color);
    const oppBurstMax = (state.wallet[opp] || 0) + (state.compDice[opp] || 0) * 6;

    if (level <= 1) {
      // Lv.1：非緊急時有高機率懶得擲，體驗上較像隨性玩家
      return Math.random() >= profile.compRollSkipProb;
    }

    if (level === 2) {
      // Lv.2：若錢包不足 5 分（買不起車）、落後、或任一方戰損逼近 20，積極擲骰；否則手握 >=9 分可保留威懾
      if (wallet < 5 || myAdvantage <= -100 || oppLossRem <= 6 || myLossRem <= 6) return true;
      return wallet < 9;
    }

    // Lv.3：精算節奏
    //   1. 局勢吃緊／推進敵方戰損收頭／己方瀕臨破 20／對手潛在爆發達皇后級（>=9）：立即擲骰轉換即戰力
    if (myAdvantage <= -80 || oppLossRem <= 8 || myLossRem <= 7 || oppBurstMax >= 9) return true;
    //   2. 錢包落在 0~4 或 6~8（擲一顆即有機會躍升至 3/5/9 關鍵買棋門檻）：果斷擲骰
    if (wallet < 5 || (wallet >= 6 && wallet <= 8)) return true;
    //   3. 已明顯優勢且手握 >=9 分時，暫留多餘補償骰作戰略預備
    return false;
  }

  /**
   * [M3 / M5] AI 回合移子前的分級經濟決策：
   *   1. 依難度與局勢決定何時擲補償骰（1d6，直接加入錢包、不爆牌）
   *   2. 若處於無合法步危機，優先空降棋子擋將解圍
   *   3. 依難度、戰損 20 壓力與儲蓄門檻決定空降買棋時機、棋種與落點
   */
  function performAiPreMoveEconomy(state, color, level, rollDieFn) {
    const summary = { rolls: [], drops: [], decisionTag: '' };
    if (!state.economyEnabled || state.gameOver || state.turn !== color) return summary;

    const profile = getProfile(level);
    const oppColor = Rules.oppositeColor(color);
    const limit = state.warLossLimit || WAR_LOSS_LIMIT;
    const myLoss = (state.attritionEnabled && state.warLoss) ? (state.warLoss[color] || 0) : 0;
    const oppLoss = (state.attritionEnabled && state.warLoss) ? (state.warLoss[oppColor] || 0) : 0;
    const myLossRem = state.attritionEnabled ? Math.max(0, limit - myLoss) : 99;
    const oppLossRem = state.attritionEnabled ? Math.max(0, limit - oppLoss) : 99;

    const evalAttr = state.attritionEnabled
      ? { enabled: true, limit, w: state.warLoss.w || 0, b: state.warLoss.b || 0 }
      : null;

    const getMyAdvantage = () => {
      const cp = evaluateBoard(state.board, false, evalAttr, state.terrain);
      return color === 'w' ? cp : -cp;
    };

    const dropCtx = {
      myLossRem,
      oppLossRem,
      strictSurvivalGuard: profile.strictSurvivalGuard,
    };

    // Step 1：依難度與局勢決定是否擲補償骰
    let rolledNonUrgent = 0;
    while ((state.compDice[color] || 0) > 0 && !state.gameOver) {
      if (!state.rescueRequired && !state.inCheck && rolledNonUrgent >= profile.compRollMaxNonUrgent) {
        break;
      }
      if (!shouldAiRollCompDice(state, color, level, getMyAdvantage(), myLossRem, oppLossRem)) {
        if (summary.rolls.length === 0 && (state.compDice[color] || 0) > 0) {
          summary.decisionTag = '留骰威懾';
        }
        break;
      }
      const val = rollDieFn();
      const act = Rules.applyCompDiceRoll(state, color, val);
      if (act) {
        summary.rolls.push(val);
        rolledNonUrgent++;
      } else {
        break;
      }
    }

    if (state.gameOver) return summary;

    // Step 2：無合法步空降擋將救援
    if (state.rescueRequired) {
      const empties = Rules.getValidAirdropSquares(state.board, color, state.terrain);
      const affordable = SHOP_ITEMS.filter((it) => it.cost <= (state.wallet[color] || 0));
      let bestRescue = null;

      for (let i = 0; i < affordable.length; i++) {
        const item = affordable[i];
        for (let j = 0; j < empties.length; j++) {
          const sq = empties[j];
          state.board[sq.r][sq.c] = color + item.type;
          const legal = Rules.getAllLegalMoves(
            state.board,
            color,
            state.enPassantTarget,
            state.terrain,
            false
          );
          state.board[sq.r][sq.c] = null;

          if (legal.length > 0) {
            const s = scoreAirdropSquare(state.board, state.terrain, color, item.type, sq.r, sq.c, dropCtx)
              + (PIECE_VALUES[item.type] || 0) * 0.4;
            if (!bestRescue || s > bestRescue.score) {
              bestRescue = { type: item.type, r: sq.r, c: sq.c, score: s };
            }
          }
        }
      }

      if (bestRescue) {
        const dropAct = Rules.applyAirdrop(state, color, bestRescue.type, bestRescue.r, bestRescue.c);
        if (dropAct) {
          summary.drops.push(dropAct);
          summary.decisionTag = '空降解圍';
        }
      } else {
        Rules.concedeRescue(state);
        return summary;
      }
    }

    // Step 3：一般盤中空降買棋決策（依難度、戰損臨界與儲蓄門檻）
    const maxDrops = profile.maxAirdropsPerTurn || 2;
    for (let buyIter = 0; buyIter < maxDrops; buyIter++) {
      if (state.gameOver) break;
      const wallet = state.wallet[color] || 0;
      if (wallet < 1) break;

      const empties = Rules.getValidAirdropSquares(state.board, color, state.terrain);
      if (empties.length === 0) break;

      const myAdvantage = getMyAdvantage();
      const pushKill = oppLossRem > 0 && oppLossRem <= 6;
      const selfDanger = myLossRem <= 5;
      const urgent = state.inCheck || myAdvantage <= -220 || pushKill || selfDanger;

      let chosenType = null;

      if (level <= 1) {
        // Lv.1：有錢就隨性亂買（低於 5 分有 45% 懶得買）
        if (wallet < 5 && !urgent && Math.random() < 0.45) break;
        const affordable = SHOP_ITEMS.filter((it) => it.cost <= wallet);
        if (affordable.length === 0) break;
        chosenType = affordable[Math.floor(Math.random() * affordable.length)].type;
      } else if (level === 2) {
        // Lv.2：穩健門檻制（9 分后、5 分車、3 分馬象；8 分且無危機時留存拚后）
        if (wallet >= 9) {
          chosenType = 'Q';
        } else if (wallet >= profile.saveForQueenThreshold && !urgent) {
          summary.decisionTag = summary.decisionTag || '蓄力拚后';
          break;
        } else if (wallet >= 5) {
          chosenType = Math.random() < 0.72 ? 'R' : (Math.random() < 0.5 ? 'N' : 'B');
        } else if (wallet >= 3) {
          if (!urgent && Math.random() < 0.35) break;
          chosenType = Math.random() < 0.5 ? 'N' : 'B';
        } else if (urgent && wallet >= 1) {
          chosenType = 'P';
        } else {
          break;
        }
      } else {
        // Lv.3：精算雙勝經濟
        //   - 若手握 >= 9 分：優先空降皇后（除非自身剩餘容錯 <= 9 且全盤無安全格，改買車／輕子分散風險）
        if (wallet >= 9) {
          chosenType = (selfDanger && myLossRem <= 9) ? 'R' : 'Q';
        } else if (wallet >= profile.saveForQueenThreshold && !urgent) {
          // 7～8 分且無立即危機：刻意儲蓄等待下波買皇后
          summary.decisionTag = summary.decisionTag || '蓄力拚后';
          break;
        } else if (wallet >= 5) {
          // 自身快破 20 時偏好較難被一鍋端的靈活輕子，其餘優先空降車施壓
          chosenType = (selfDanger && myLossRem <= 5) ? 'N' : 'R';
        } else if (wallet >= 3) {
          // 3～4 分：若無急迫且已小優，有機會先存至 5 分出車
          if (!urgent && myAdvantage >= 120 && Math.random() < 0.45) {
            summary.decisionTag = summary.decisionTag || '存分出車';
            break;
          }
          chosenType = Math.random() < 0.55 ? 'N' : 'B';
        } else if ((state.inCheck || (pushKill && oppLossRem === 1)) && wallet >= 1) {
          chosenType = 'P';
        } else {
          break;
        }
      }

      if (!chosenType) break;

      // 己方已破線時，新棋若是場上最低分，下回合就會倒戈送給對手
      if (level >= 2 && state.attritionEnabled && myLossRem === 0 && !state.inCheck) {
        const boardSize = state.boardSize || Rules.getBoardSize(state.board);
        let cheapest = Infinity;
        for (let r = 0; r < boardSize; r++) {
          for (let c = 0; c < boardSize; c++) {
            const p = state.board[r][c];
            if (p && p[0] === color && p[1] !== 'K') cheapest = Math.min(cheapest, getLossPoints(p));
          }
        }
        if (WAR_LOSS_VALUES[chosenType] <= cheapest) {
          summary.decisionTag = summary.decisionTag || '防倒戈緩降';
          break;
        }
      }

      let targetSq = null;
      if (level <= 1) {
        targetSq = empties[Math.floor(Math.random() * empties.length)];
      } else {
        let bestScore = -INF;
        let bestPool = [];
        for (let j = 0; j < empties.length; j++) {
          const sq = empties[j];
          const s = scoreAirdropSquare(state.board, state.terrain, color, chosenType, sq.r, sq.c, dropCtx);
          if (s > bestScore + 8) {
            bestScore = s;
            bestPool = [sq];
          } else if (Math.abs(s - bestScore) <= 8) {
            bestPool.push(sq);
          }
        }
        // Lv.2 / Lv.3：若找不到安全落點（例如強行空降會導致直接破 20），暫緩空降
        const rejectFloor = selfDanger ? -120 : -220;
        if (!state.inCheck && bestScore < rejectFloor) {
          summary.decisionTag = summary.decisionTag || '防破20緩降';
          break;
        }
        targetSq = bestPool[Math.floor(Math.random() * bestPool.length)];
      }

      if (!targetSq) break;
      const dropAct = Rules.applyAirdrop(state, color, chosenType, targetSq.r, targetSq.c);
      if (dropAct) {
        summary.drops.push(dropAct);
        if (!summary.decisionTag) {
          if (pushKill) summary.decisionTag = '增援收頭';
          else if (selfDanger) summary.decisionTag = '穩陣防線';
          else summary.decisionTag = '爆發增援';
        }
      } else {
        break;
      }
    }

    return summary;
  }

  return {
    evaluateBoard,
    calcAttritionPressure,
    computeBestMove,
    performAiPreMoveEconomy,
    getTimeLimitForSize,
    MATE_SCORE,
    DEFAULT_TIME_LIMIT_MS,
  };
})();
