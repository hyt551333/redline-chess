/**
 * ============================================================================
 * draft.js — 骰子組軍邏輯層（擲骰、積分換棋、己方半場驗證與 AI 自動組軍佈陣）
 * ============================================================================
 * 【給初學者的說明】
 * 這個檔案專門負責「開局博弈與組軍階段」，未來想加押注、牌型倍率、重骰機制，
 * 直接改這裡就好，完全不會影響 rules.js 和 ai.js 的對弈邏輯。
 */

window.ChessApp = window.ChessApp || {};

window.ChessApp.Draft = (function () {
  const {
    BOARD_SIZE,
    DICE_SIDES,
    DICE_MAX_TOTAL,
    DICE_BUST_LOCK,
    TERRAIN_HILL,
    TERRAIN_MINE,
    TERRAIN_INIT_HILLS,
    TERRAIN_INIT_MINES,
    SHOP_ITEMS,
    AI_PROFILES,
  } = window.ChessApp.Config;
  const Rules = window.ChessApp.Rules;

  /**
   * 擲 1 顆六面骰（1 ~ 6）
   */
  function rollOneDie() {
    return Math.floor(Math.random() * DICE_SIDES) + 1;
  }

  /**
   * [M5] 動態計算目前累計點數 rawTotal 再加擲 1 顆六面骰的精確數學期望值與爆牌率
   *   - 預設 18 上限／10 爆牌鎖定時：
   *       13 分 -> EV 15.00 (+2.00, 爆牌率 16.7%)
   *       14 分 -> EV 14.33 (+0.33, 爆牌率 33.3%)
   *       15 分 -> EV 13.50 (-1.50, 爆牌率 50.0%)
   */
  function calcNextRollStats(rawTotal) {
    let sum = 0;
    let bustFaces = 0;
    for (let d = 1; d <= DICE_SIDES; d++) {
      if (rawTotal + d > DICE_MAX_TOTAL) {
        sum += DICE_BUST_LOCK;
        bustFaces++;
      } else {
        sum += rawTotal + d;
      }
    }
    const ev = sum / DICE_SIDES;
    return {
      ev,
      evDelta: ev - rawTotal,
      bustProb: bustFaces / DICE_SIDES,
    };
  }

  /**
   * [M1 / M5] AI 開局貪婪骰（與玩家完全同規則：1d6 自由加骰，>18 爆牌鎖定 10 分）
   *   - Lv.1（直覺亂賭型）：忽視期望值，10 分後憑直覺亂賭（可能提早停手，也可能 15~17 硬拚爆牌）
   *   - Lv.2（穩健期望值型）：要求明顯正期望緩衝（evDelta >= 0.5，預設 14 分即穩健收手）
   *   - Lv.3（精算雙勝型）：依最優期望值停手（evDelta > 0），並參考先手對手已公開的開局點數微調：
   *       · 若對手爆牌鎖 10 分且 AI 已達 13～14 分：直接鎖定領先不冒爆牌風險
   *       · 若對手公開高分（17～18 分）且 AI 在 14～15 分：適度提高冒險意願追平差距
   */
  function rollGreedyDiceForAi(level, opponentPublicPts = null) {
    const profile = AI_PROFILES[level] || AI_PROFILES[2];
    const rolls = [];
    let rawTotal = 0;
    let busted = false;
    let policyNote = `${profile.name}·${profile.styleTag}`;

    while (true) {
      const val = rollOneDie();
      rolls.push(val);
      rawTotal += val;

      if (rawTotal > DICE_MAX_TOTAL) {
        busted = true;
        policyNote = `${profile.name}·冒險爆牌`;
        break;
      }
      if (rawTotal === DICE_MAX_TOTAL) {
        policyNote = `${profile.name}·完美18分`;
        break;
      }

      const nextStats = calcNextRollStats(rawTotal);

      if (level <= 1) {
        // Lv.1 亂賭：10~12 有 20% 提早停手；13~14 隨機五五波；15~17 仍有 35% 頭鐵加骰
        if (rawTotal >= 15) {
          if (Math.random() < 0.65) break;
        } else if (rawTotal >= 13) {
          if (Math.random() < 0.45) break;
        } else if (rawTotal >= 10) {
          if (Math.random() < 0.2) break;
        }
      } else if (level === 2) {
        // Lv.2 穩健算期望值：要求明顯正期望收益（>= +0.5 分）才繼續冒險
        if (nextStats.evDelta < profile.greedyEvDeltaMin) {
          policyNote = 'Lv.2·穩健停手';
          break;
        }
      } else {
        // Lv.3 精算最優期望值＋參考先手公開點數（只用 M1 公開資訊）
        if (profile.adaptToOppDraft && typeof opponentPublicPts === 'number') {
          if (opponentPublicPts <= DICE_BUST_LOCK && rawTotal >= 13) {
            policyNote = 'Lv.3·見敵爆牌穩收';
            break;
          }
          if (opponentPublicPts >= 17 && rawTotal === 14) {
            // 對手高分時在 14 分果斷續拚追分
            policyNote = 'Lv.3·追高拚骰';
            continue;
          }
        }
        if (nextStats.evDelta <= profile.greedyEvDeltaMin) {
          policyNote = 'Lv.3·最優期望收手';
          break;
        }
      }
    }

    const total = busted ? DICE_BUST_LOCK : rawTotal;
    return { rolls, rawTotal, total, busted, policyNote };
  }

  /**
   * 判斷該列是否屬於 color 的合法佈陣半場
   *   白方：row 4 ~ 7（棋盤第 4 ~ 1 列）
   *   黑方：row 0 ~ 3（棋盤第 8 ~ 5 列）
   */
  function isOwnHalfRow(r, color) {
    return color === 'w' ? (r >= 4 && r <= 7) : (r >= 0 && r <= 3);
  }

  function getHalfRows(color) {
    return color === 'w' ? [4, 5, 6, 7] : [0, 1, 2, 3];
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  /**
   * [M2] 在全盤盡可能分散地隨機生成中立地形（預設 2 山丘 + 2 地雷）
   * 規則設計：
   *   - 四象限各佔 1 格，確保黑半場與白半場各分到 1 山丘 + 1 地雷（對稱公平）
   *   - 要求任兩地形歐氏距離 >= 3.5 格（避免扎堆），並在符合條件的大量隨機組合中抽樣
   *     （避免單純全域最大化導致每次都固定出現在 a1/a8/h1/h8 四角落）
   */
  function generateScatteredTerrain(hillCount = TERRAIN_INIT_HILLS, mineCount = TERRAIN_INIT_MINES) {
    const terrain = Rules.createEmptyTerrain();
    const totalNeeded = hillCount + mineCount;
    if (totalNeeded <= 0) return terrain;

    const minPairDist = (pts) => {
      let minD = Infinity;
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const dr = pts[i].r - pts[j].r;
          const dc = pts[i].c - pts[j].c;
          const d = Math.hypot(dr, dc);
          if (d < minD) minD = d;
        }
      }
      return minD;
    };

    if (hillCount === 2 && mineCount === 2) {
      const quadrants = [
        { rMin: 0, rMax: 3, cMin: 0, cMax: 3 }, // 黑方左半
        { rMin: 0, rMax: 3, cMin: 4, cMax: 7 }, // 黑方右半
        { rMin: 4, rMax: 7, cMin: 0, cMax: 3 }, // 白方左半
        { rMin: 4, rMax: 7, cMin: 4, cMax: 7 }, // 白方右半
      ];

      const goodCandidates = [];
      let fallbackBest = null;
      let fallbackBestDist = -1;

      for (let trial = 0; trial < 100; trial++) {
        const pts = quadrants.map((q) => ({
          r: q.rMin + Math.floor(Math.random() * (q.rMax - q.rMin + 1)),
          c: q.cMin + Math.floor(Math.random() * (q.cMax - q.cMin + 1)),
        }));
        const d = minPairDist(pts);
        if (d > fallbackBestDist) {
          fallbackBestDist = d;
          fallbackBest = pts;
        }
        if (d >= 3.5) {
          goodCandidates.push(pts);
        }
      }

      const chosen = goodCandidates.length > 0
        ? goodCandidates[Math.floor(Math.random() * goodCandidates.length)]
        : fallbackBest;

      // 黑半場（Q0/Q1）隨機指派 1 山丘 + 1 地雷；白半場（Q2/Q3）亦隨機指派 1 山丘 + 1 地雷
      const topTypes = Math.random() < 0.5 ? [TERRAIN_HILL, TERRAIN_MINE] : [TERRAIN_MINE, TERRAIN_HILL];
      const botTypes = Math.random() < 0.5 ? [TERRAIN_HILL, TERRAIN_MINE] : [TERRAIN_MINE, TERRAIN_HILL];
      const assignedTypes = [topTypes[0], topTypes[1], botTypes[0], botTypes[1]];

      for (let i = 0; i < 4; i++) {
        terrain[chosen[i].r][chosen[i].c] = assignedTypes[i];
      }
      return terrain;
    }

    // 通用後備演算法（若未來魔改 config 調整地形數量）：最遠點抽樣
    const allCells = [];
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        allCells.push({ r, c });
      }
    }
    const chosen = [allCells[Math.floor(Math.random() * allCells.length)]];
    while (chosen.length < totalNeeded && chosen.length < allCells.length) {
      let bestDist = -1;
      let bestPool = [];
      for (let i = 0; i < allCells.length; i++) {
        const cand = allCells[i];
        if (chosen.some((p) => p.r === cand.r && p.c === cand.c)) continue;
        let nearest = Infinity;
        for (let k = 0; k < chosen.length; k++) {
          const d = Math.hypot(cand.r - chosen[k].r, cand.c - chosen[k].c);
          if (d < nearest) nearest = d;
        }
        if (nearest > bestDist + 0.01) {
          bestDist = nearest;
          bestPool = [cand];
        } else if (Math.abs(nearest - bestDist) <= 0.5) {
          bestPool.push(cand);
        }
      }
      chosen.push(bestPool[Math.floor(Math.random() * bestPool.length)]);
    }

    const typeBag = shuffleArray(
      Array(hillCount).fill(TERRAIN_HILL).concat(Array(mineCount).fill(TERRAIN_MINE))
    );
    for (let i = 0; i < chosen.length && i < typeBag.length; i++) {
      terrain[chosen[i].r][chosen[i].c] = typeBag[i];
    }
    return terrain;
  }

  /**
   * 計算目前購物車總花費
   * cart 格式：{ P: 2, N: 1, B: 0, R: 1, Q: 0 }
   */
  function calcCartSpent(cart) {
    let spent = 0;
    for (let i = 0; i < SHOP_ITEMS.length; i++) {
      const item = SHOP_ITEMS[i];
      spent += (cart[item.type] || 0) * item.cost;
    }
    return spent;
  }

  /**
   * [魔改入口：調整 AI 積分購棋策略]
   *   - Lv.1：完全隨機挑選買得起的棋子直到花完積分
   *   - Lv.2：偏好均衡中堅配置（帶一點隨機性）
   *   - Lv.3：優先堆疊高戰力主力（后／車／輕子）並保留適量兵護王
   */
  function generateAiCart(points, level) {
    const cart = { P: 0, N: 0, B: 0, R: 0, Q: 0 };
    let rem = points;

    if (level <= 1) {
      // Lv.1：純隨機購棋
      while (rem > 0) {
        const affordable = SHOP_ITEMS.filter((it) => it.cost <= rem);
        if (affordable.length === 0) break;
        const pick = affordable[Math.floor(Math.random() * affordable.length)];
        cart[pick.type]++;
        rem -= pick.cost;
      }
      return cart;
    }

    // Lv.2 / Lv.3：加權策略購棋
    // Lv.3 偏好保留 1~3 隻兵當王盾，其餘盡量買高效率主力（后 / 車 / 馬 / 象）
    const targetPawns = level >= 3
      ? Math.min(rem, Math.max(1, Math.min(3, Math.floor(points / 5))))
      : Math.min(rem, Math.floor(Math.random() * 4));

    if (rem >= targetPawns && points >= 6) {
      cart.P += targetPawns;
      rem -= targetPawns;
    }

    while (rem > 0) {
      const candidates = [];
      if (rem >= 9) candidates.push({ type: 'Q', cost: 9, weight: level >= 3 ? 42 : 24 });
      if (rem >= 5) candidates.push({ type: 'R', cost: 5, weight: level >= 3 ? 30 : 26 });
      if (rem >= 3) {
        candidates.push({ type: 'N', cost: 3, weight: 22 });
        candidates.push({ type: 'B', cost: 3, weight: 20 });
      }
      if (rem >= 1) {
        // 如果還買得起大子，降低 Lv.3 一直買兵的機率
        candidates.push({ type: 'P', cost: 1, weight: rem >= 3 ? (level >= 3 ? 5 : 14) : 100 });
      }

      const totalWeight = candidates.reduce((s, c) => s + c.weight, 0);
      let roll = Math.random() * totalWeight;
      let chosen = candidates[candidates.length - 1];
      for (let i = 0; i < candidates.length; i++) {
        roll -= candidates[i].weight;
        if (roll <= 0) {
          chosen = candidates[i];
          break;
        }
      }
      cart[chosen.type]++;
      rem -= chosen.cost;
    }

    return cart;
  }

  /**
   * 將購物車轉為完整棋子清單（必定包含 1 隻免費國王 'K'）
   */
  function buildRosterList(cart) {
    const list = ['K'];
    const order = ['Q', 'R', 'B', 'N', 'P'];
    for (let i = 0; i < order.length; i++) {
      const type = order[i];
      const qty = cart[type] || 0;
      for (let k = 0; k < qty; k++) {
        list.push(type);
      }
    }
    return list;
  }

  /**
   * 隨機將棋子清單放入指定陣營半場的空位（自動避開 M2 山丘與地雷）
   */
  function placePiecesRandomly(board, pieceTypes, color, terrain = null) {
    const rows = getHalfRows(color);
    const empties = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (!board[r][c] && (!terrain || !terrain[r][c])) {
          empties.push({ r, c });
        }
      }
    }
    const shuffled = shuffleArray(empties);
    for (let i = 0; i < pieceTypes.length && i < shuffled.length; i++) {
      const pos = shuffled[i];
      board[pos.r][pos.c] = color + pieceTypes[i];
    }
  }

  /**
   * [魔改入口：調整 AI 佈陣邏輯]
   *   - Lv.1：己方半場完全隨機擺放
   *   - Lv.2 / Lv.3：
   *       1. 國王躲在底線偏側邊（避開中路開局直接被車/后射死！）
   *       2. 士兵優先擋在國王正前方形成王盾，其餘佔中路
   *       3. 騎士／主教站中前排控制中心
   *       4. 車／皇后站穩固後排或中排開放線
   */
  function generateAiBoard(cart, color, level, terrain = null) {
    const board = Rules.createEmptyBoard();
    const roster = buildRosterList(cart);

    if (level <= 1) {
      placePiecesRandomly(board, roster, color, terrain);
      return board;
    }

    // 定義相對己方的列索引：back = 底線、r1 = 次底線、r2 = 中排、front = 最前排（接壤敵半場）
    const back = color === 'w' ? 7 : 0;
    const r1 = color === 'w' ? 6 : 1;
    const r2 = color === 'w' ? 5 : 2;
    const front = color === 'w' ? 4 : 3;

    const placeFirstEmpty = (candidates, pieceType) => {
      for (let i = 0; i < candidates.length; i++) {
        const pos = candidates[i];
        if (
          Rules.inBounds(pos.r, pos.c) &&
          !board[pos.r][pos.c] &&
          (!terrain || !terrain[pos.r][pos.c])
        ) {
          board[pos.r][pos.c] = color + pieceType;
          return pos;
        }
      }
      return null;
    };

    // 1. 放國王：優先躲在底線 b/c/f/g 側翼安全位
    const kingCols = shuffleArray([1, 2, 5, 6]).concat(shuffleArray([0, 7, 3, 4]));
    const kingPos = placeFirstEmpty(kingCols.map((c) => ({ r: back, c })), 'K');

    // 2. 放士兵：優先 2~3 隻擋在國王前方 r1 列，剩餘佔中路 r1 / r2
    const pawnShield = [];
    if (kingPos) {
      for (let dc = -1; dc <= 1; dc++) {
        const nc = kingPos.c + dc;
        if (nc >= 0 && nc < BOARD_SIZE) pawnShield.push({ r: r1, c: nc });
      }
    }
    const pawnCenter = shuffleArray([
      { r: r1, c: 3 }, { r: r1, c: 4 }, { r: r2, c: 3 }, { r: r2, c: 4 },
      { r: r1, c: 2 }, { r: r1, c: 5 }, { r: r2, c: 2 }, { r: r2, c: 5 },
      { r: front, c: 3 }, { r: front, c: 4 },
    ]);
    const pawnOrder = pawnShield.concat(pawnCenter);

    const remainingPieces = [];
    const pawns = roster.filter((t) => t === 'P');
    const knights = roster.filter((t) => t === 'N');
    const bishops = roster.filter((t) => t === 'B');
    const rooks = roster.filter((t) => t === 'R');
    const queens = roster.filter((t) => t === 'Q');

    for (let i = 0; i < pawns.length; i++) {
      if (!placeFirstEmpty(pawnOrder, 'P')) remainingPieces.push('P');
    }

    // 3. 放騎士：佔中前排活躍格
    const knightSpots = shuffleArray([
      { r: r2, c: 2 }, { r: r2, c: 5 }, { r: r2, c: 3 }, { r: r2, c: 4 },
      { r: front, c: 2 }, { r: front, c: 5 }, { r: r1, c: 1 }, { r: r1, c: 6 },
    ]);
    for (let i = 0; i < knights.length; i++) {
      if (!placeFirstEmpty(knightSpots, 'N')) remainingPieces.push('N');
    }

    // 4. 放主教：佔長對角線格
    const bishopSpots = shuffleArray([
      { r: r1, c: 1 }, { r: r1, c: 6 }, { r: r2, c: 2 }, { r: r2, c: 5 },
      { r: back, c: 2 }, { r: back, c: 5 }, { r: r2, c: 3 }, { r: r2, c: 4 },
    ]);
    for (let i = 0; i < bishops.length; i++) {
      if (!placeFirstEmpty(bishopSpots, 'B')) remainingPieces.push('B');
    }

    // 5. 放皇后與城堡：佔強大開放中路 / 後排（避免站在最前排送吃）
    const queenSpots = shuffleArray([
      { r: r1, c: 3 }, { r: r1, c: 4 }, { r: r2, c: 3 }, { r: r2, c: 4 },
      { r: back, c: 3 }, { r: back, c: 4 }, { r: r1, c: 2 }, { r: r1, c: 5 },
    ]);
    for (let i = 0; i < queens.length; i++) {
      if (!placeFirstEmpty(queenSpots, 'Q')) remainingPieces.push('Q');
    }

    const rookSpots = shuffleArray([
      { r: back, c: 3 }, { r: back, c: 4 }, { r: back, c: 0 }, { r: back, c: 7 },
      { r: r1, c: 3 }, { r: r1, c: 4 }, { r: r1, c: 0 }, { r: r1, c: 7 },
    ]);
    for (let i = 0; i < rooks.length; i++) {
      if (!placeFirstEmpty(rookSpots, 'R')) remainingPieces.push('R');
    }

    // 任何還沒放下的棋子隨機補進己方半場空位（避開地形）
    if (remainingPieces.length > 0) {
      placePiecesRandomly(board, remainingPieces, color, terrain);
    }

    return board;
  }

  /**
   * 合併白方半場與黑方半場成一張完整的 8x8 開戰棋盤
   */
  function mergeDraftBoards(whiteBoard, blackBoard) {
    const merged = Rules.createEmptyBoard();
    for (let r = 0; r < BOARD_SIZE; r++) {
      for (let c = 0; c < BOARD_SIZE; c++) {
        if (r >= 4 && whiteBoard[r][c]) merged[r][c] = whiteBoard[r][c];
        if (r <= 3 && blackBoard[r][c]) merged[r][c] = blackBoard[r][c];
      }
    }
    return merged;
  }

  /**
   * 一次產生 AI 完整的組軍結果（貪婪骰 -> 依分數購棋 -> 留存零頭 -> 佈陣）
   */
  function buildAiFullDraft(color, level, terrain = null, opponentPublicPts = null) {
    const { rolls, rawTotal, total, busted, policyNote } = rollGreedyDiceForAi(level, opponentPublicPts);
    const cart = generateAiCart(total, level);
    const spent = calcCartSpent(cart);
    const leftover = Math.max(0, total - spent);
    const board = generateAiBoard(cart, color, level, terrain);
    return {
      rolls,
      rawTotal,
      total,
      busted,
      policyNote,
      cart,
      spent,
      leftover,
      board,
    };
  }

  return {
    rollOneDie,
    calcNextRollStats,
    rollGreedyDiceForAi,
    generateScatteredTerrain,
    isOwnHalfRow,
    getHalfRows,
    calcCartSpent,
    generateAiCart,
    buildRosterList,
    placePiecesRandomly,
    generateAiBoard,
    mergeDraftBoards,
    buildAiFullDraft,
  };
})();
