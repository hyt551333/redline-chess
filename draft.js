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
    TERRAIN_TREASURE,
    TERRAIN_BUNKER,
    TERRAIN_PORTAL,
    TERRAIN_INIT_HILLS,
    TERRAIN_INIT_MINES,
    TERRAIN_INIT_TREASURES,
    TERRAIN_INIT_BUNKERS,
    TERRAIN_INIT_PORTALS,
    TERRAIN_PRESETS,
    TERRAIN_DEFAULT_SETTINGS,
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
   * 解析開局軍費上限設定（預設回退至 Config.DICE_MAX_TOTAL / DICE_BUST_LOCK）
   */
  function resolveBudget(budgetOpts) {
    if (budgetOpts && typeof budgetOpts === 'object') {
      const maxTotal = (typeof budgetOpts.maxTotal === 'number' && budgetOpts.maxTotal > 0)
        ? budgetOpts.maxTotal
        : DICE_MAX_TOTAL;
      const bustLock = (typeof budgetOpts.bustLock === 'number' && budgetOpts.bustLock >= 0)
        ? budgetOpts.bustLock
        : DICE_BUST_LOCK;
      return { maxTotal, bustLock };
    }
    return { maxTotal: DICE_MAX_TOTAL, bustLock: DICE_BUST_LOCK };
  }

  /**
   * [M5] 動態計算目前累計點數 rawTotal 再加擲 1 顆六面骰的精確數學期望值與爆牌率
   *   - 預設 18 上限／10 爆牌鎖定時：
   *       13 分 -> EV 15.00 (+2.00, 爆牌率 16.7%)
   *       14 分 -> EV 14.33 (+0.33, 爆牌率 33.3%)
   *       15 分 -> EV 13.50 (-1.50, 爆牌率 50.0%)
   */
  function calcNextRollStats(rawTotal, maxTotal = DICE_MAX_TOTAL, bustLock = DICE_BUST_LOCK) {
    let sum = 0;
    let bustFaces = 0;
    for (let d = 1; d <= DICE_SIDES; d++) {
      if (rawTotal + d > maxTotal) {
        sum += bustLock;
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
   * [M1 / M5] AI 開局貪婪骰（支援 18 / 24 / 30 動態開局軍費上限）
   *   - Lv.1（直覺亂賭型）：依距上限差值憑直覺亂賭
   *   - Lv.2（穩健期望值型）：要求明顯正期望緩衝（evDelta >= 0.5）
   *   - Lv.3（精算雙勝型）：依最優期望值停手（evDelta > 0），並參考先手對手已公開的開局點數微調
   */
  function rollGreedyDiceForAi(level, opponentPublicPts = null, budgetOpts = null) {
    const profile = AI_PROFILES[level] || AI_PROFILES[2];
    const { maxTotal, bustLock } = resolveBudget(budgetOpts);
    const rolls = [];
    let rawTotal = 0;
    let busted = false;
    let policyNote = `${profile.name}·${profile.styleTag}`;

    while (true) {
      const val = rollOneDie();
      rolls.push(val);
      rawTotal += val;

      if (rawTotal > maxTotal) {
        busted = true;
        policyNote = `${profile.name}·冒險爆牌`;
        break;
      }
      if (rawTotal === maxTotal) {
        policyNote = `${profile.name}·完美${maxTotal}分`;
        break;
      }

      const nextStats = calcNextRollStats(rawTotal, maxTotal, bustLock);
      const distToCap = maxTotal - rawTotal;

      if (level <= 1) {
        // Lv.1 亂賭：依距上限差值決定停手機率（距上限 <=3 高機率收手、<=5 五五波、<=8 低機率提早停手）
        if (distToCap <= 3) {
          if (Math.random() < 0.65) break;
        } else if (distToCap <= 5) {
          if (Math.random() < 0.45) break;
        } else if (distToCap <= 8) {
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
          if (opponentPublicPts <= bustLock && distToCap <= 5) {
            policyNote = 'Lv.3·見敵爆牌穩收';
            break;
          }
          if (opponentPublicPts >= maxTotal - 1 && distToCap === 4) {
            // 對手高分時在距上限 4 分果斷續拚追分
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

    const total = busted ? bustLock : rawTotal;
    return { rolls, rawTotal, total, busted, policyNote };
  }

  /**
   * 判斷該列是否屬於 color 的合法佈陣半場（支援 8 / 10 / 12 動態尺寸）
   *   白方：row half ~ size - 1
   *   黑方：row 0 ~ half - 1
   */
  function isOwnHalfRow(r, color, size = BOARD_SIZE) {
    const half = size / 2;
    return color === 'w' ? (r >= half && r < size) : (r >= 0 && r < half);
  }

  function getHalfRows(color, size = BOARD_SIZE) {
    const half = size / 2;
    const rows = [];
    const start = color === 'w' ? half : 0;
    const end = color === 'w' ? size : half;
    for (let r = start; r < end; r++) {
      rows.push(r);
    }
    return rows;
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
   * 依檔位與五種地形開關計算實際生成數量（傳送門固定上限 1 對）
   */
  function resolveTerrainCounts(settings = TERRAIN_DEFAULT_SETTINGS) {
    const presetKey = (settings && settings.preset && TERRAIN_PRESETS[settings.preset])
      ? settings.preset
      : TERRAIN_DEFAULT_SETTINGS.preset;
    const preset = TERRAIN_PRESETS[presetKey] || TERRAIN_PRESETS.standard;
    const en = (settings && settings.enabled) ? settings.enabled : TERRAIN_DEFAULT_SETTINGS.enabled;

    if (presetKey === 'none') {
      return { hills: 0, mines: 0, portals: 0, bunkers: 0, treasures: 0 };
    }

    return {
      hills: en.hill !== false ? preset.hills : 0,
      mines: en.mine !== false ? preset.mines : 0,
      portals: en.portal !== false ? Math.min(1, preset.portals) : 0,
      bunkers: en.bunker !== false ? preset.bunkers : 0,
      treasures: en.treasure !== false ? preset.treasures : 0,
    };
  }

  /**
   * 依自訂地形設定（或直接傳入數量參數）與棋盤邊長生成分散且雙半場均衡的中立地形：
   *   1. 傳送門：白底線 row = size - 1 與黑底線 row = 0 各 1 格（最多 1 對）
   *   2. 碉堡：盡量靠近中線（row = half 與 row = half - 1，4 座時各 2 座且左右錯開）
   *   3. 寶藏：保持奇數（第 1 顆放中線 [half - 1, half]；多顆時成對補在雙半場內側）
   *   4. 山丘與地雷：雙半場均衡且盡量分散，嚴格避開已佔地形格
   */
  function generateScatteredTerrain(
    settingsOrHills = TERRAIN_DEFAULT_SETTINGS,
    mineCountArg = TERRAIN_INIT_MINES,
    treasureCountArg = TERRAIN_INIT_TREASURES,
    bunkerCountArg = TERRAIN_INIT_BUNKERS,
    portalPairsArg = TERRAIN_INIT_PORTALS,
    boardSizeArg = BOARD_SIZE
  ) {
    let hillCount;
    let mineCount;
    let treasureCount;
    let bunkerCount;
    let portalPairs;
    let size;

    if (settingsOrHills && typeof settingsOrHills === 'object') {
      const counts = resolveTerrainCounts(settingsOrHills);
      hillCount = counts.hills;
      mineCount = counts.mines;
      treasureCount = counts.treasures;
      bunkerCount = counts.bunkers;
      portalPairs = counts.portals;
      if (typeof settingsOrHills.boardSize === 'number' && settingsOrHills.boardSize > 0) {
        size = settingsOrHills.boardSize;
      } else if (arguments.length >= 2 && typeof mineCountArg === 'number' && mineCountArg >= 8) {
        size = mineCountArg;
      } else {
        size = boardSizeArg || BOARD_SIZE;
      }
    } else {
      hillCount = typeof settingsOrHills === 'number' ? settingsOrHills : TERRAIN_INIT_HILLS;
      mineCount = mineCountArg;
      treasureCount = treasureCountArg;
      bunkerCount = bunkerCountArg;
      portalPairs = Math.min(1, portalPairsArg);
      size = (typeof boardSizeArg === 'number' && boardSizeArg > 0) ? boardSizeArg : BOARD_SIZE;
    }

    const terrain = Rules.createEmptyTerrain(size);
    const totalObstacles = hillCount + mineCount;
    if (totalObstacles + treasureCount + bunkerCount + portalPairs <= 0) return terrain;

    const half = size / 2;
    const allCols = [];
    const leftCols = [];
    const rightCols = [];
    for (let c = 0; c < size; c++) {
      allCols.push(c);
      if (c < half) leftCols.push(c);
      else rightCols.push(c);
    }

    const blackHalfRows = getHalfRows('b', size);
    const whiteHalfRows = getHalfRows('w', size);
    const blackCenterRow = half - 1;
    const whiteCenterRow = half;

    const getEmptyInRows = (rows, cols = allCols) => {
      const list = [];
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i];
        for (let j = 0; j < cols.length; j++) {
          const c = cols[j];
          if (!terrain[r][c]) list.push({ r, c });
        }
      }
      return list;
    };

    const pickEmptyColInRow = (row, cols) => {
      const avail = [];
      for (let i = 0; i < cols.length; i++) {
        if (!terrain[row][cols[i]]) avail.push(cols[i]);
      }
      if (avail.length === 0) return null;
      return avail[Math.floor(Math.random() * avail.length)];
    };

    // 1. 傳送門：白底線 row = size - 1 與黑底線 row = 0 各 1 格
    const placeBackRankPortals = (pairs) => {
      if (pairs <= 0) return;
      const wCol = pickEmptyColInRow(size - 1, allCols);
      const bCol = pickEmptyColInRow(0, allCols);
      if (wCol !== null && bCol !== null) {
        terrain[size - 1][wCol] = TERRAIN_PORTAL;
        terrain[0][bCol] = TERRAIN_PORTAL;
      }
    };

    // 2. 碉堡：靠近中線（row = half 與 row = half - 1 優先；4 座時每列 2 座且左右錯開）
    const placeCenterBunkers = (count) => {
      if (count <= 0) return;

      if (count === 1) {
        const row = Math.random() < 0.5 ? whiteCenterRow : blackCenterRow;
        let col = pickEmptyColInRow(row, allCols);
        if (col !== null) {
          terrain[row][col] = TERRAIN_BUNKER;
        } else {
          const altRow = row === whiteCenterRow ? blackCenterRow : whiteCenterRow;
          col = pickEmptyColInRow(altRow, allCols);
          if (col !== null) terrain[altRow][col] = TERRAIN_BUNKER;
        }
        return;
      }

      if (count === 2) {
        const whiteOnLeft = Math.random() < 0.5;
        const wPreferred = whiteOnLeft ? leftCols : rightCols;
        const bPreferred = whiteOnLeft ? rightCols : leftCols;

        let wCol = pickEmptyColInRow(whiteCenterRow, wPreferred);
        if (wCol === null) wCol = pickEmptyColInRow(whiteCenterRow, allCols);
        if (wCol !== null) terrain[whiteCenterRow][wCol] = TERRAIN_BUNKER;

        let bCol = pickEmptyColInRow(blackCenterRow, bPreferred);
        if (bCol === null && wCol !== null) {
          bCol = pickEmptyColInRow(blackCenterRow, allCols.filter((c) => Math.abs(c - wCol) >= 2));
        }
        if (bCol === null) bCol = pickEmptyColInRow(blackCenterRow, allCols);
        if (bCol !== null) terrain[blackCenterRow][bCol] = TERRAIN_BUNKER;
        return;
      }

      if (count === 4) {
        // 白側中線（row = half）左／右半場各 1 座
        const wL = pickEmptyColInRow(whiteCenterRow, leftCols);
        const wR = pickEmptyColInRow(whiteCenterRow, rightCols);
        if (wL !== null) terrain[whiteCenterRow][wL] = TERRAIN_BUNKER;
        if (wR !== null) terrain[whiteCenterRow][wR] = TERRAIN_BUNKER;

        // 黑側中線（row = half - 1）左／右半場各 1 座，優先避開與白側中線同欄以形成錯開陣型
        const bLPref = wL !== null ? leftCols.filter((c) => c !== wL) : leftCols;
        const bRPref = wR !== null ? rightCols.filter((c) => c !== wR) : rightCols;
        const bL = pickEmptyColInRow(blackCenterRow, bLPref) ?? pickEmptyColInRow(blackCenterRow, leftCols);
        const bR = pickEmptyColInRow(blackCenterRow, bRPref) ?? pickEmptyColInRow(blackCenterRow, rightCols);
        if (bL !== null) terrain[blackCenterRow][bL] = TERRAIN_BUNKER;
        if (bR !== null) terrain[blackCenterRow][bR] = TERRAIN_BUNKER;
        return;
      }

      // 通用數量後備：於白側中線與黑側中線交替並左右錯開放置
      let startLeft = Math.random() < 0.5;
      for (let i = 0; i < count; i++) {
        const row = i % 2 === 0 ? whiteCenterRow : blackCenterRow;
        const pref = startLeft ? leftCols : rightCols;
        const col = pickEmptyColInRow(row, pref) ?? pickEmptyColInRow(row, allCols);
        if (col !== null) terrain[row][col] = TERRAIN_BUNKER;
        startLeft = !startLeft;
      }
    };

    // 3. 寶藏：保持奇數（第 1 顆放中線 [half - 1, half]；多顆時成對補在黑半場 [1..half-1] 與白半場 [half..size-2]）
    const placeTreasures = (count) => {
      if (count <= 0) return;

      const pickSpacedCell = (candidates, refs, minDist = 2.5) => {
        if (candidates.length === 0) return null;
        if (refs.length === 0) {
          return candidates[Math.floor(Math.random() * candidates.length)];
        }
        const farPool = candidates.filter((cand) =>
          refs.every((ref) => Math.hypot(cand.r - ref.r, cand.c - ref.c) >= minDist)
        );
        const pool = farPool.length > 0 ? farPool : candidates;
        return pool[Math.floor(Math.random() * pool.length)];
      };

      const placed = [];

      // 第 1 顆固定放中線（row = half - 1 或 row = half）
      const centerEmpties = getEmptyInRows([blackCenterRow, whiteCenterRow]);
      const first = pickSpacedCell(centerEmpties, placed, 0);
      if (first) {
        terrain[first.r][first.c] = TERRAIN_TREASURE;
        placed.push(first);
      }

      const blackInnerRows = [];
      for (let r = 1; r < half; r++) blackInnerRows.push(r);
      const whiteInnerRows = [];
      for (let r = half; r <= size - 2; r++) whiteInnerRows.push(r);
      const treasureMinDist = size >= 10 ? 3.0 : 2.5;

      // 若為 3 顆（或更多）：雙半場成對各補 1 顆（避開已佔格並與中線寶藏拉開距離）
      let remaining = count - placed.length;
      while (remaining >= 2) {
        const blackPref = getEmptyInRows(blackInnerRows);
        const blackPool = blackPref.length > 0 ? blackPref : getEmptyInRows(blackHalfRows);
        const bPick = pickSpacedCell(blackPool, placed, treasureMinDist);
        if (bPick) {
          terrain[bPick.r][bPick.c] = TERRAIN_TREASURE;
          placed.push(bPick);
        }

        const whitePref = getEmptyInRows(whiteInnerRows);
        const whitePool = whitePref.length > 0 ? whitePref : getEmptyInRows(whiteHalfRows);
        const wPick = pickSpacedCell(whitePool, placed, treasureMinDist);
        if (wPick) {
          terrain[wPick.r][wPick.c] = TERRAIN_TREASURE;
          placed.push(wPick);
        }

        if (!bPick && !wPick) break;
        remaining = count - placed.length;
      }

      if (remaining > 0) {
        const outwardRows = [];
        for (let offset = 0; offset < half; offset++) {
          outwardRows.push(blackCenterRow - offset);
          outwardRows.push(whiteCenterRow + offset);
        }
        const extraPool = shuffleArray(getEmptyInRows(outwardRows));
        for (let i = 0; i < remaining && i < extraPool.length; i++) {
          terrain[extraPool[i].r][extraPool[i].c] = TERRAIN_TREASURE;
        }
      }
    };

    placeBackRankPortals(portalPairs);
    placeCenterBunkers(bunkerCount);
    placeTreasures(treasureCount);

    if (totalObstacles <= 0) return terrain;

    // 4. 山丘與地雷：雙半場數量均衡且盡量分散，避開所有已佔地形格
    const minPairDist = (pts) => {
      if (pts.length <= 1) return Infinity;
      let minD = Infinity;
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const d = Math.hypot(pts[i].r - pts[j].r, pts[i].c - pts[j].c);
          if (d < minD) minD = d;
        }
      }
      return minD;
    };

    // 計算雙半場各自應分得的山丘與地雷數（奇偶互補，確保雙半場障礙總數差 <= 1）
    let bHills = Math.floor(hillCount / 2);
    let wHills = Math.floor(hillCount / 2);
    let bMines = Math.floor(mineCount / 2);
    let wMines = Math.floor(mineCount / 2);

    if (hillCount % 2 === 1 && mineCount % 2 === 1) {
      if (Math.random() < 0.5) {
        bHills++;
        wMines++;
      } else {
        wHills++;
        bMines++;
      }
    } else if (hillCount % 2 === 1) {
      if (Math.random() < 0.5) bHills++;
      else wHills++;
    } else if (mineCount % 2 === 1) {
      if (Math.random() < 0.5) bMines++;
      else wMines++;
    }

    const blackTypes = shuffleArray(
      Array(bHills).fill(TERRAIN_HILL).concat(Array(bMines).fill(TERRAIN_MINE))
    );
    const whiteTypes = shuffleArray(
      Array(wHills).fill(TERRAIN_HILL).concat(Array(wMines).fill(TERRAIN_MINE))
    );

    const sampleHalfCells = (rows, count) => {
      if (count <= 0) return [];
      const leftPool = getEmptyInRows(rows, leftCols);
      const rightPool = getEmptyInRows(rows, rightCols);
      const leftNeed = Math.floor(count / 2) + (count % 2 === 1 && Math.random() < 0.5 ? 1 : 0);
      const rightNeed = count - leftNeed;

      const picks = [];
      const lShuf = shuffleArray(leftPool);
      const rShuf = shuffleArray(rightPool);
      for (let i = 0; i < leftNeed && i < lShuf.length; i++) picks.push(lShuf[i]);
      for (let i = 0; i < rightNeed && i < rShuf.length; i++) picks.push(rShuf[i]);

      if (picks.length < count) {
        const used = new Set(picks.map((p) => `${p.r},${p.c}`));
        const rest = shuffleArray(getEmptyInRows(rows)).filter((p) => !used.has(`${p.r},${p.c}`));
        for (let i = 0; picks.length < count && i < rest.length; i++) {
          picks.push(rest[i]);
        }
      }
      return picks;
    };

    const existingTerrains = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (terrain[r][c]) existingTerrains.push({ r, c });
      }
    }

    const baseTargetDist = totalObstacles >= 5 ? 2.8 : 3.5;
    const targetDist = size >= 12
      ? baseTargetDist + 0.9
      : (size >= 10 ? baseTargetDist + 0.45 : baseTargetDist);
    const goodCandidates = [];
    let fallbackBest = null;
    let fallbackBestDist = -1;

    for (let trial = 0; trial < 140; trial++) {
      const bPicks = sampleHalfCells(blackHalfRows, blackTypes.length);
      const wPicks = sampleHalfCells(whiteHalfRows, whiteTypes.length);
      const allPicks = bPicks.concat(wPicks);
      if (allPicks.length === 0) break;

      let scoreDist = minPairDist(allPicks);
      if (allPicks.length === 1 && existingTerrains.length > 0) {
        scoreDist = Math.min(...existingTerrains.map((t) => Math.hypot(allPicks[0].r - t.r, allPicks[0].c - t.c)));
      } else if (allPicks.length === 1) {
        scoreDist = 10;
      }

      if (scoreDist > fallbackBestDist) {
        fallbackBestDist = scoreDist;
        fallbackBest = { bPicks, wPicks };
      }
      if (scoreDist >= targetDist) {
        goodCandidates.push({ bPicks, wPicks });
      }
    }

    const chosen = goodCandidates.length > 0
      ? goodCandidates[Math.floor(Math.random() * goodCandidates.length)]
      : fallbackBest;

    if (chosen) {
      for (let i = 0; i < chosen.bPicks.length && i < blackTypes.length; i++) {
        terrain[chosen.bPicks[i].r][chosen.bPicks[i].c] = blackTypes[i];
      }
      for (let i = 0; i < chosen.wPicks.length && i < whiteTypes.length; i++) {
        terrain[chosen.wPicks[i].r][chosen.wPicks[i].c] = whiteTypes[i];
      }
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
   * 隨機將棋子清單放入指定陣營半場的空位（自動避開特殊地形，支援多尺寸棋盤）
   */
  function placePiecesRandomly(board, pieceTypes, color, terrain = null) {
    const size = Rules.getBoardSize(board);
    const rows = getHalfRows(color, size);
    const empties = [];
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      for (let c = 0; c < size; c++) {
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
   * [魔改入口：調整 AI 佈陣邏輯（支援 8 / 10 / 12 多尺寸棋盤）]
   *   - Lv.1：己方半場完全隨機擺放
   *   - Lv.2 / Lv.3：
   *       1. 國王躲在底線偏側邊（避開中路開局直接被車/后射死！）
   *       2. 士兵優先擋在國王正前方形成王盾，其餘佔中路
   *       3. 騎士／主教站中前排控制中心
   *       4. 車／皇后站穩固後排或中排開放線
   */
  function generateAiBoard(cart, color, level, terrain = null, boardSize = BOARD_SIZE) {
    const size = terrain ? Rules.getBoardSize(terrain) : boardSize;
    const board = Rules.createEmptyBoard(size);
    const roster = buildRosterList(cart);

    if (level <= 1) {
      placePiecesRandomly(board, roster, color, terrain);
      return board;
    }

    // 定義相對己方的列索引：back = 底線、r1 = 次底線、r2 = 中排、front = 最前排（接壤敵半場）
    const back = color === 'w' ? size - 1 : 0;
    const r1 = color === 'w' ? size - 2 : 1;
    const r2 = color === 'w' ? size - 3 : 2;
    const front = color === 'w' ? size / 2 : size / 2 - 1;
    const midL = size / 2 - 1;
    const midR = size / 2;

    const placeFirstEmpty = (candidates, pieceType) => {
      for (let i = 0; i < candidates.length; i++) {
        const pos = candidates[i];
        if (
          Rules.inBounds(pos.r, pos.c, size) &&
          !board[pos.r][pos.c] &&
          (!terrain || !terrain[pos.r][pos.c])
        ) {
          board[pos.r][pos.c] = color + pieceType;
          return pos;
        }
      }
      return null;
    };

    // 1. 放國王：優先躲在底線側翼安全位，其次角落與中路
    const flankSafeCols = [];
    const fallbackKingCols = [];
    for (let c = 0; c < size; c++) {
      if (c === 0 || c === size - 1 || c === midL || c === midR) {
        fallbackKingCols.push(c);
      } else {
        flankSafeCols.push(c);
      }
    }
    const kingCols = shuffleArray(flankSafeCols).concat(shuffleArray(fallbackKingCols));
    const kingPos = placeFirstEmpty(kingCols.map((c) => ({ r: back, c })), 'K');

    // 2. 放士兵：優先 2~3 隻擋在國王前方 r1 列，剩餘佔中路 r1 / r2 / front
    const pawnShield = [];
    if (kingPos) {
      for (let dc = -1; dc <= 1; dc++) {
        const nc = kingPos.c + dc;
        if (nc >= 0 && nc < size) pawnShield.push({ r: r1, c: nc });
      }
    }
    const pawnCenter = shuffleArray([
      { r: r1, c: midL }, { r: r1, c: midR }, { r: r2, c: midL }, { r: r2, c: midR },
      { r: r1, c: midL - 1 }, { r: r1, c: midR + 1 }, { r: r2, c: midL - 1 }, { r: r2, c: midR + 1 },
      { r: front, c: midL }, { r: front, c: midR },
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
      { r: r2, c: midL - 1 }, { r: r2, c: midR + 1 }, { r: r2, c: midL }, { r: r2, c: midR },
      { r: front, c: midL - 1 }, { r: front, c: midR + 1 }, { r: r1, c: 1 }, { r: r1, c: size - 2 },
    ]);
    for (let i = 0; i < knights.length; i++) {
      if (!placeFirstEmpty(knightSpots, 'N')) remainingPieces.push('N');
    }

    // 4. 放主教：佔長對角線格
    const bishopSpots = shuffleArray([
      { r: r1, c: 1 }, { r: r1, c: size - 2 }, { r: r2, c: midL - 1 }, { r: r2, c: midR + 1 },
      { r: back, c: midL - 1 }, { r: back, c: midR + 1 }, { r: r2, c: midL }, { r: r2, c: midR },
    ]);
    for (let i = 0; i < bishops.length; i++) {
      if (!placeFirstEmpty(bishopSpots, 'B')) remainingPieces.push('B');
    }

    // 5. 放皇后與城堡：佔強大開放中路 / 後排（避免站在最前排送吃）
    const queenSpots = shuffleArray([
      { r: r1, c: midL }, { r: r1, c: midR }, { r: r2, c: midL }, { r: r2, c: midR },
      { r: back, c: midL }, { r: back, c: midR }, { r: r1, c: midL - 1 }, { r: r1, c: midR + 1 },
    ]);
    for (let i = 0; i < queens.length; i++) {
      if (!placeFirstEmpty(queenSpots, 'Q')) remainingPieces.push('Q');
    }

    const rookSpots = shuffleArray([
      { r: back, c: midL }, { r: back, c: midR }, { r: back, c: 0 }, { r: back, c: size - 1 },
      { r: r1, c: midL }, { r: r1, c: midR }, { r: r1, c: 0 }, { r: r1, c: size - 1 },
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
   * 合併白方半場與黑方半場成一張完整的 N×N 開戰棋盤
   */
  function mergeDraftBoards(whiteBoard, blackBoard) {
    const size = Rules.getBoardSize(whiteBoard);
    const half = size / 2;
    const merged = Rules.createEmptyBoard(size);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (r >= half && whiteBoard[r][c]) merged[r][c] = whiteBoard[r][c];
        if (r < half && blackBoard[r][c]) merged[r][c] = blackBoard[r][c];
      }
    }
    return merged;
  }

  /**
   * 一次產生 AI 完整的組軍結果（貪婪骰 -> 依分數購棋 -> 留存零頭 -> 佈陣）
   */
  function buildAiFullDraft(color, level, terrain = null, opponentPublicPts = null, budgetOpts = null) {
    const { rolls, rawTotal, total, busted, policyNote } = rollGreedyDiceForAi(level, opponentPublicPts, budgetOpts);
    const cart = generateAiCart(total, level);
    const spent = calcCartSpent(cart);
    const leftover = Math.max(0, total - spent);
    const boardSize = terrain ? Rules.getBoardSize(terrain) : BOARD_SIZE;
    const board = generateAiBoard(cart, color, level, terrain, boardSize);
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
    resolveBudget,
    calcNextRollStats,
    rollGreedyDiceForAi,
    resolveTerrainCounts,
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
