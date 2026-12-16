/**
 * ============================================================================
 * rules.js — 純棋規邏輯層（完全不碰網頁畫面 DOM）
 * ============================================================================
 * v3 新增重點：
 *   - createStateFromBoard(board, turn)：供骰子組軍合併雙方盲擺盤面後直接開戰
 *   - [規則 2.B 保底]：若盲擺揭曉時，白方先手直接射到黑王，允許直接吃掉敵王
 *     並立即以 endReason = 'king-captured' 判勝（其餘對局維持標準將死與和棋規則）
 */

window.ChessApp = window.ChessApp || {};

window.ChessApp.Rules = (function () {
  const {
    BOARD_SIZE,
    FILES,
    INITIAL_BOARD,
    PIECE_SYMBOLS,
    PROMOTION_TYPES,
    TERRAIN_HILL,
    TERRAIN_MINE,
    TERRAIN_TREASURE,
    TERRAIN_BUNKER,
    TERRAIN_PORTAL,
    DICE_SIDES,
    COMP_DICE_PER_LOSS,
    WAR_LOSS_LIMIT,
    WAR_LOSS_VALUES,
    SHOP_ITEMS,
  } = window.ChessApp.Config;

  function getBoardSize(grid) {
    return (Array.isArray(grid) && grid.length > 0) ? grid.length : BOARD_SIZE;
  }

  function inBounds(r, c, size = BOARD_SIZE) {
    return r >= 0 && r < size && c >= 0 && c < size;
  }

  function getColor(piece) {
    return piece ? piece[0] : null;
  }

  function getType(piece) {
    return piece ? piece[1] : null;
  }

  function oppositeColor(color) {
    return color === 'w' ? 'b' : 'w';
  }

  function toAlgebraic(r, c, size = BOARD_SIZE) {
    return FILES[c] + (size - r);
  }

  function fromAlgebraic(sq, size = BOARD_SIZE) {
    if (!sq || typeof sq !== 'string') return null;
    const m = /^([a-l])(\d{1,2})$/.exec(sq.trim());
    if (!m) return null;
    const c = FILES.indexOf(m[1]);
    const rank = parseInt(m[2], 10);
    if (c < 0 || c >= size || isNaN(rank) || rank < 1 || rank > size) return null;
    return { r: size - rank, c };
  }

  function cloneBoard(board) {
    return board.map((row) => row.slice());
  }

  function createEmptyBoard(size = BOARD_SIZE) {
    return Array.from({ length: size }, () => Array(size).fill(null));
  }

  function createEmptyTerrain(size = BOARD_SIZE) {
    return Array.from({ length: size }, () => Array(size).fill(null));
  }

  /**
   * [M4] 取得單顆棋子的戰損分值（兵 1／馬 3／象 3／車 5／后 9；升變後棋子直接依盤面升變後棋種計分）
   */
  function getPieceLossValue(piece) {
    const type = getType(piece);
    return type ? (WAR_LOSS_VALUES[type] || 0) : 0;
  }

  function cloneTerrain(terrain, size = BOARD_SIZE) {
    if (!terrain) return createEmptyTerrain(size);
    const tSize = getBoardSize(terrain);
    if (tSize !== size) {
      const next = createEmptyTerrain(size);
      const copyLen = Math.min(tSize, size);
      for (let r = 0; r < copyLen; r++) {
        for (let c = 0; c < copyLen; c++) {
          next[r][c] = terrain[r][c] || null;
        }
      }
      return next;
    }
    return terrain.map((row) => row.slice());
  }

  function getTerrainAt(terrain, r, c) {
    if (!terrain) return null;
    const size = getBoardSize(terrain);
    if (!inBounds(r, c, size)) return null;
    return terrain[r][c] || null;
  }

  function isHill(terrain, r, c) {
    return getTerrainAt(terrain, r, c) === TERRAIN_HILL;
  }

  function isMine(terrain, r, c) {
    return getTerrainAt(terrain, r, c) === TERRAIN_MINE;
  }

  function isTreasure(terrain, r, c) {
    return getTerrainAt(terrain, r, c) === TERRAIN_TREASURE;
  }

  function isBunker(terrain, r, c) {
    return getTerrainAt(terrain, r, c) === TERRAIN_BUNKER;
  }

  function isPortal(terrain, r, c) {
    return getTerrainAt(terrain, r, c) === TERRAIN_PORTAL;
  }

  function findOtherPortal(terrain, r, c) {
    if (!terrain) return null;
    const size = getBoardSize(terrain);
    for (let pr = 0; pr < size; pr++) {
      for (let pc = 0; pc < size; pc++) {
        if ((pr !== r || pc !== c) && terrain[pr][pc] === TERRAIN_PORTAL) {
          return { r: pr, c: pc };
        }
      }
    }
    return null;
  }

  /**
   * 判斷目標格是否觸發碉堡免死護盾（綁定完好碉堡格、且國王例外）
   */
  function isBunkerProtected(terrain, r, c, targetPiece) {
    return Boolean(targetPiece && getType(targetPiece) !== 'K' && isBunker(terrain, r, c));
  }

  function countTerrain(terrain) {
    let hills = 0;
    let mines = 0;
    let treasures = 0;
    let bunkers = 0;
    let portalCells = 0;
    if (!terrain) return { hills, mines, treasures, bunkers, portals: 0 };
    const size = getBoardSize(terrain);
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const t = terrain[r][c];
        if (t === TERRAIN_HILL) hills++;
        else if (t === TERRAIN_MINE) mines++;
        else if (t === TERRAIN_TREASURE) treasures++;
        else if (t === TERRAIN_BUNKER) bunkers++;
        else if (t === TERRAIN_PORTAL) portalCells++;
      }
    }
    return { hills, mines, treasures, bunkers, portals: Math.floor(portalCells / 2) };
  }

  function cloneEp(ep) {
    return ep ? { r: ep.r, c: ep.c } : null;
  }

  function getPositionKey(board, turn, epTarget, terrain = null) {
    const size = getBoardSize(board);
    let rows = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        rows += board[r][c] || '..';
      }
    }
    let terr = '';
    if (terrain) {
      for (let r = 0; r < size; r++) {
        for (let c = 0; c < size; c++) {
          const t = terrain[r][c];
          terr += t === TERRAIN_HILL
            ? 'H'
            : (t === TERRAIN_MINE
                ? 'M'
                : (t === TERRAIN_TREASURE
                    ? 'T'
                    : (t === TERRAIN_BUNKER ? 'B' : (t === TERRAIN_PORTAL ? 'P' : '.'))));
        }
      }
    }
    const epStr = epTarget ? `${epTarget.r},${epTarget.c}` : '-';
    return `${rows}|${turn}|${epStr}|${terr}`;
  }

  /**
   * 從任意 8x8 盤面建立正式對局狀態（標準開局與骰子組軍共用）
   */
  function isOwnHalfRow(r, color, size = BOARD_SIZE) {
    const half = size / 2;
    return color === 'w' ? (r >= half && r < size) : (r >= 0 && r < half);
  }

  function createStateFromBoard(
    board,
    turn = 'w',
    epTarget = null,
    halfmoveClock = 0,
    fullmoveNumber = 1,
    terrain = null,
    options = null
  ) {
    const cloned = cloneBoard(board);
    const boardSize = getBoardSize(cloned);
    const clonedTerrain = cloneTerrain(terrain, boardSize);
    const ep = cloneEp(epTarget);
    const opts = options || {};
    const economyEnabled = Boolean(opts.economyEnabled);
    const attritionEnabled = opts.attritionEnabled !== undefined
      ? Boolean(opts.attritionEnabled)
      : economyEnabled;
    const warLossLimit = opts.warLossLimit || WAR_LOSS_LIMIT;
    const initWallet = opts.wallet
      ? { w: opts.wallet.w || 0, b: opts.wallet.b || 0 }
      : { w: 0, b: 0 };
    const initCompDice = opts.compDice
      ? { w: opts.compDice.w || 0, b: opts.compDice.b || 0 }
      : { w: 0, b: 0 };
    const initWarLoss = opts.warLoss
      ? { w: opts.warLoss.w || 0, b: opts.warLoss.b || 0 }
      : { w: 0, b: 0 };

    // [M1 公開經濟帳本] 全程追蹤雙方公開點數（開局骰點／軍費／開局花費／零頭／盤中入帳與花費）
    const ecoInit = opts.economyLedger || {};
    const initEconomy = {
      openingRolls: {
        w: Array.isArray(ecoInit.openingRolls && ecoInit.openingRolls.w) ? ecoInit.openingRolls.w.slice() : [],
        b: Array.isArray(ecoInit.openingRolls && ecoInit.openingRolls.b) ? ecoInit.openingRolls.b.slice() : [],
      },
      openingRawTotal: {
        w: (ecoInit.openingRawTotal && ecoInit.openingRawTotal.w) || 0,
        b: (ecoInit.openingRawTotal && ecoInit.openingRawTotal.b) || 0,
      },
      openingBudget: {
        w: (ecoInit.openingBudget && ecoInit.openingBudget.w) || 0,
        b: (ecoInit.openingBudget && ecoInit.openingBudget.b) || 0,
      },
      openingBusted: {
        w: Boolean(ecoInit.openingBusted && ecoInit.openingBusted.w),
        b: Boolean(ecoInit.openingBusted && ecoInit.openingBusted.b),
      },
      openingSpent: {
        w: (ecoInit.openingSpent && ecoInit.openingSpent.w) || 0,
        b: (ecoInit.openingSpent && ecoInit.openingSpent.b) || 0,
      },
      openingLeftover: {
        w: (ecoInit.openingLeftover && ecoInit.openingLeftover.w) ?? initWallet.w,
        b: (ecoInit.openingLeftover && ecoInit.openingLeftover.b) ?? initWallet.b,
      },
      earnedMidgame: { w: 0, b: 0 },
      spentMidgame: { w: 0, b: 0 },
    };

    // 僅在開局盲擺（或驗收快照）原本就將敵王暴露在射程內時，允許第一步直吃敵王；
    // 盤中空降增援不得利用吃王捷徑在同回合直接狙殺敵王。
    const oppKingExposedAtStart = isInCheck(cloned, oppositeColor(turn), clonedTerrain);

    const state = {
      boardSize,
      board: cloned,
      terrain: clonedTerrain, // [M2] N×N 中立地形陣列（null | 'hill' | 'mine' | 'treasure' | 'bunker' | 'portal'）
      turn,
      enPassantTarget: ep,
      halfmoveClock,
      fullmoveNumber,
      history: [],
      positionHistory: [getPositionKey(cloned, turn, ep, clonedTerrain)],
      captured: { w: [], b: [] },
      totalTimeMs: { w: 0, b: 0 },
      economyEnabled,           // [M3] 是否啟用盤中經濟（補償骰／錢包／空降）
      attritionEnabled,         // [M4] 是否啟用戰損上限（達標後每回合倒戈）
      warLossLimit,             // [M4] 戰損上限（20／30／40）
      warLoss: initWarLoss,     // [M4] 雙方累計戰損值（w：白方戰損、b：黑方戰損）
      wallet: initWallet,       // [M1/M3] 雙方對局積分錢包
      compDice: initCompDice,   // [M3] 雙方累積補償骰次數
      economy: initEconomy,     // [M1] 雙方公開經濟帳本（全程公開點數明細）
      pendingActions: [],       // [M3] 本回合移子前已執行的自由行動（補償骰／空降）
      allowOpeningKingCapture: oppKingExposedAtStart,
      rescueRequired: false,    // [M3] 無合法步但可透過空降增援解圍
      inCheck: false,
      gameOver: false,
      winner: null,
      endReason: null, // 'king-captured' | 'checkmate' | 'stalemate' | 'insufficient' | 'repetition' | 'fifty-move'
    };

    evaluateGameStatus(state);
    return state;
  }

  function createInitialState() {
    return createStateFromBoard(INITIAL_BOARD, 'w', null, 0, 1);
  }

  // --- 方向常數表 -----------------------------------------------------------

  const ORTHOGONAL_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const DIAGONAL_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const ALL_DIRS = ORTHOGONAL_DIRS.concat(DIAGONAL_DIRS);
  const KNIGHT_OFFSETS = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2],  [1, 2],  [2, -1],  [2, 1],
  ];

  // --- 受攻擊判定 & 將軍檢查 ------------------------------------------------

  function findKing(board, color) {
    const size = getBoardSize(board);
    const target = color + 'K';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (board[r][c] === target) return { r, c };
      }
    }
    return null;
  }

  function isSquareDirectlyAttacked(board, r, c, byColor, terrain = null) {
    const size = getBoardSize(board);
    const pawnSourceRow = byColor === 'w' ? r + 1 : r - 1;
    if (inBounds(pawnSourceRow, c - 1, size) && board[pawnSourceRow][c - 1] === byColor + 'P') return true;
    if (inBounds(pawnSourceRow, c + 1, size) && board[pawnSourceRow][c + 1] === byColor + 'P') return true;

    const enemyN = byColor + 'N';
    for (let i = 0; i < KNIGHT_OFFSETS.length; i++) {
      const nr = r + KNIGHT_OFFSETS[i][0];
      const nc = c + KNIGHT_OFFSETS[i][1];
      if (inBounds(nr, nc, size) && board[nr][nc] === enemyN) return true;
    }

    const enemyK = byColor + 'K';
    for (let i = 0; i < ALL_DIRS.length; i++) {
      const nr = r + ALL_DIRS[i][0];
      const nc = c + ALL_DIRS[i][1];
      if (inBounds(nr, nc, size) && board[nr][nc] === enemyK) return true;
    }

    // [M2] 僅山丘阻擋射線；地雷、寶藏、碉堡與傳送門皆不阻擋射線
    const enemyR = byColor + 'R';
    const enemyQ = byColor + 'Q';
    for (let i = 0; i < ORTHOGONAL_DIRS.length; i++) {
      const dr = ORTHOGONAL_DIRS[i][0];
      const dc = ORTHOGONAL_DIRS[i][1];
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc, size)) {
        if (isHill(terrain, nr, nc)) break;
        const p = board[nr][nc];
        if (p) {
          if (p === enemyR || p === enemyQ) return true;
          break;
        }
        nr += dr;
        nc += dc;
      }
    }

    const enemyB = byColor + 'B';
    for (let i = 0; i < DIAGONAL_DIRS.length; i++) {
      const dr = DIAGONAL_DIRS[i][0];
      const dc = DIAGONAL_DIRS[i][1];
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc, size)) {
        if (isHill(terrain, nr, nc)) break;
        const p = board[nr][nc];
        if (p) {
          if (p === enemyB || p === enemyQ) return true;
          break;
        }
        nr += dr;
        nc += dc;
      }
    }

    return false;
  }

  /**
   * 判斷 byColor 是否有任何棋子能合法（偽合法）走進空目標格 (r, c)
   * 用於傳送門攻擊判定：特別區分「兵直走 1/2 步進空門」，不計入無法走空格的斜吃
   */
  function canColorMoveIntoEmptySquare(board, r, c, byColor, terrain = null) {
    const size = getBoardSize(board);
    // 1. 兵直走 1 步或起始列直走 2 步
    const pawnOneBackR = byColor === 'w' ? r + 1 : r - 1;
    const pawnStartRow = byColor === 'w' ? (size - 2) : 1;
    if (inBounds(pawnOneBackR, c, size)) {
      if (board[pawnOneBackR][c] === byColor + 'P') return true;
      const pawnTwoBackR = byColor === 'w' ? r + 2 : r - 2;
      if (
        pawnTwoBackR === pawnStartRow &&
        inBounds(pawnTwoBackR, c, size) &&
        !board[pawnOneBackR][c] &&
        !isHill(terrain, pawnOneBackR, c) &&
        board[pawnTwoBackR][c] === byColor + 'P'
      ) {
        return true;
      }
    }

    // 2. 騎士、國王、車／象／后（進空格的幾何與攻擊一致）
    const enemyN = byColor + 'N';
    for (let i = 0; i < KNIGHT_OFFSETS.length; i++) {
      const nr = r + KNIGHT_OFFSETS[i][0];
      const nc = c + KNIGHT_OFFSETS[i][1];
      if (inBounds(nr, nc, size) && board[nr][nc] === enemyN) return true;
    }

    const enemyK = byColor + 'K';
    for (let i = 0; i < ALL_DIRS.length; i++) {
      const nr = r + ALL_DIRS[i][0];
      const nc = c + ALL_DIRS[i][1];
      if (inBounds(nr, nc, size) && board[nr][nc] === enemyK) return true;
    }

    const enemyR = byColor + 'R';
    const enemyQ = byColor + 'Q';
    for (let i = 0; i < ORTHOGONAL_DIRS.length; i++) {
      const dr = ORTHOGONAL_DIRS[i][0];
      const dc = ORTHOGONAL_DIRS[i][1];
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc, size)) {
        if (isHill(terrain, nr, nc)) break;
        const p = board[nr][nc];
        if (p) {
          if (p === enemyR || p === enemyQ) return true;
          break;
        }
        nr += dr;
        nc += dc;
      }
    }

    const enemyB = byColor + 'B';
    for (let i = 0; i < DIAGONAL_DIRS.length; i++) {
      const dr = DIAGONAL_DIRS[i][0];
      const dc = DIAGONAL_DIRS[i][1];
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc, size)) {
        if (isHill(terrain, nr, nc)) break;
        const p = board[nr][nc];
        if (p) {
          if (p === enemyB || p === enemyQ) return true;
          break;
        }
        nr += dr;
        nc += dc;
      }
    }

    return false;
  }

  function isSquareAttacked(board, r, c, byColor, terrain = null) {
    if (isSquareDirectlyAttacked(board, r, c, byColor, terrain)) return true;

    if (isPortal(terrain, r, c)) {
      const other = findOtherPortal(terrain, r, c);
      if (other) {
        const otherOcc = board[other.r][other.c];
        if (!otherOcc) {
          // 對端傳送門為空：凡能走進對端空門的敵子（含直走 1/2 步的敵兵）皆攻擊此門
          if (canColorMoveIntoEmptySquare(board, other.r, other.c, byColor, terrain)) {
            return true;
          }
        } else if (getColor(otherOcc) !== byColor && !board[r][c]) {
          // 對端門有守方棋子且此門為空：能直接吃掉對端門守方棋子的敵子會順勢傳到此門
          if (isSquareDirectlyAttacked(board, other.r, other.c, byColor, terrain)) {
            return true;
          }
        }
      }
    }

    return false;
  }

  function isInCheck(board, color, terrain = null) {
    const kingPos = findKing(board, color);
    if (!kingPos) return false;
    return isSquareAttacked(board, kingPos.r, kingPos.c, oppositeColor(color), terrain);
  }

  // --- 輕量級原地走法（支援 M2 地雷同歸於盡、寶藏、碉堡破盾與傳送門撤銷還原） --

  function applyMoveFast(board, move, terrain = null) {
    if (move.bunkerBreak) {
      if (terrain) {
        const bPos = move.bunkerPos || move.to;
        terrain[bPos.r][bPos.c] = null;
      }
      return;
    }

    board[move.from.r][move.from.c] = null;
    if (move.captured) {
      const capPos = move.capturedPos || move.to;
      board[capPos.r][capPos.c] = null;
    }

    const dest = move.teleportTo || move.to;
    if (move.triggeredMine) {
      board[dest.r][dest.c] = null;
      if (terrain) terrain[move.to.r][move.to.c] = null;
    } else {
      board[dest.r][dest.c] = move.promotedTo || move.piece;
      if (move.collectedTreasure && terrain) {
        terrain[move.to.r][move.to.c] = null;
      }
    }
  }

  function revertMoveFast(board, move, terrain = null) {
    if (move.bunkerBreak) {
      if (terrain) {
        const bPos = move.bunkerPos || move.to;
        terrain[bPos.r][bPos.c] = TERRAIN_BUNKER;
      }
      return;
    }

    const dest = move.teleportTo || move.to;
    board[dest.r][dest.c] = null;
    if (move.captured) {
      const capPos = move.capturedPos || move.to;
      board[capPos.r][capPos.c] = move.captured;
    }
    board[move.from.r][move.from.c] = move.piece;

    if (move.triggeredMine && terrain) {
      terrain[move.to.r][move.to.c] = TERRAIN_MINE;
    } else if (move.collectedTreasure && terrain) {
      terrain[move.to.r][move.to.c] = TERRAIN_TREASURE;
    }
  }

  function getNextEnPassantTarget(move) {
    // 踩雷、破盾或觸發傳送皆不產生吃過路兵目標
    if (move.triggeredMine || move.bunkerBreak || move.teleportTo) return null;
    if (getType(move.piece) === 'P' && Math.abs(move.to.r - move.from.r) === 2) {
      return { r: (move.from.r + move.to.r) / 2, c: move.from.c };
    }
    return null;
  }

  // --- 偽合法走法產生器 -----------------------------------------------------

  /**
   * 結算走進目標格 to 時的傳送門規則：
   *   - 出口有友軍棋子（含棋子自身站於出口）→ 禁止進入入口門
   *   - 入口為空、出口有敵子 → 傳送並吃掉出口敵子（capturedPos = exit）
   *   - 入口有敵子、出口為空 → 吃掉入口敵子並順勢傳送至出口（capturedPos = to）
   */
  function resolvePortalDestination(board, color, to, targetAtEntry, terrain) {
    if (!isPortal(terrain, to.r, to.c)) {
      return {
        allowed: true,
        teleportTo: null,
        captured: targetAtEntry || null,
        capturedPos: targetAtEntry ? { r: to.r, c: to.c } : null,
      };
    }

    const exit = findOtherPortal(terrain, to.r, to.c);
    if (!exit) {
      return {
        allowed: true,
        teleportTo: null,
        captured: targetAtEntry || null,
        capturedPos: targetAtEntry ? { r: to.r, c: to.c } : null,
      };
    }

    const targetAtExit = board[exit.r][exit.c];
    if (targetAtExit && getColor(targetAtExit) === color) {
      return { allowed: false };
    }
    if (targetAtEntry && targetAtExit) {
      return { allowed: false };
    }

    if (targetAtExit) {
      return {
        allowed: true,
        teleportTo: { r: exit.r, c: exit.c },
        captured: targetAtExit,
        capturedPos: { r: exit.r, c: exit.c },
      };
    }

    return {
      allowed: true,
      teleportTo: { r: exit.r, c: exit.c },
      captured: targetAtEntry || null,
      capturedPos: targetAtEntry ? { r: to.r, c: to.c } : null,
    };
  }

  function generateRayMoves(board, r, c, color, directions, moves, terrain) {
    const size = getBoardSize(board);
    const piece = board[r][c];
    for (let i = 0; i < directions.length; i++) {
      const dr = directions[i][0];
      const dc = directions[i][1];
      let nr = r + dr;
      let nc = c + dc;

      while (inBounds(nr, nc, size)) {
        // 僅山丘阻擋射線；地雷、寶藏、碉堡與傳送門皆可跨過
        if (isHill(terrain, nr, nc)) break;

        const target = board[nr][nc];
        const hitMine = isMine(terrain, nr, nc);
        const hitTreasure = isTreasure(terrain, nr, nc);
        if (!target) {
          const portalRes = resolvePortalDestination(board, color, { r: nr, c: nc }, null, terrain);
          if (portalRes.allowed) {
            moves.push({
              from: { r, c }, to: { r: nr, c: nc },
              piece,
              captured: portalRes.captured,
              promotedTo: null,
              isEnPassant: false,
              capturedPos: portalRes.capturedPos,
              triggeredMine: hitMine,
              collectedTreasure: hitTreasure,
              bunkerBreak: false,
              teleportTo: portalRes.teleportTo,
            });
          }
          // 即使此格傳送門因出口有友軍而不可停留，滑行棋子仍可繼續跨過往前搜尋
        } else {
          if (getColor(target) !== color) {
            const breaksBunker = isBunkerProtected(terrain, nr, nc, target);
            if (breaksBunker) {
              moves.push({
                from: { r, c }, to: { r: nr, c: nc },
                piece,
                captured: null,
                promotedTo: null,
                isEnPassant: false,
                capturedPos: null,
                triggeredMine: false,
                collectedTreasure: false,
                bunkerBreak: true,
                teleportTo: null,
              });
            } else {
              const portalRes = resolvePortalDestination(board, color, { r: nr, c: nc }, target, terrain);
              if (portalRes.allowed) {
                moves.push({
                  from: { r, c }, to: { r: nr, c: nc },
                  piece,
                  captured: portalRes.captured,
                  promotedTo: null,
                  isEnPassant: false,
                  capturedPos: portalRes.capturedPos,
                  triggeredMine: hitMine,
                  collectedTreasure: hitTreasure,
                  bunkerBreak: false,
                  teleportTo: portalRes.teleportTo,
                });
              }
            }
          }
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
  }

  function generateOffsetMoves(board, r, c, color, offsets, moves, terrain) {
    const size = getBoardSize(board);
    const piece = board[r][c];
    const isKing = getType(piece) === 'K';
    for (let i = 0; i < offsets.length; i++) {
      const nr = r + offsets[i][0];
      const nc = c + offsets[i][1];
      if (!inBounds(nr, nc, size)) continue;

      if (isHill(terrain, nr, nc)) continue;
      const hitMine = isMine(terrain, nr, nc);
      if (isKing && hitMine) continue;
      const hitTreasure = isTreasure(terrain, nr, nc);

      const target = board[nr][nc];
      if (!target || getColor(target) !== color) {
        const breaksBunker = Boolean(target && isBunkerProtected(terrain, nr, nc, target));
        if (breaksBunker) {
          moves.push({
            from: { r, c }, to: { r: nr, c: nc },
            piece,
            captured: null,
            promotedTo: null,
            isEnPassant: false,
            capturedPos: null,
            triggeredMine: false,
            collectedTreasure: false,
            bunkerBreak: true,
            teleportTo: null,
          });
          continue;
        }

        const portalRes = resolvePortalDestination(board, color, { r: nr, c: nc }, target || null, terrain);
        if (!portalRes.allowed) continue;

        moves.push({
          from: { r, c }, to: { r: nr, c: nc },
          piece,
          captured: portalRes.captured,
          promotedTo: null,
          isEnPassant: false,
          capturedPos: portalRes.capturedPos,
          triggeredMine: hitMine,
          collectedTreasure: hitTreasure,
          bunkerBreak: false,
          teleportTo: portalRes.teleportTo,
        });
      }
    }
  }

  function pushPawnMoveWithPromo(
    moves, from, to, piece, captured, color, promoRow,
    triggeredMine, collectedTreasure = false, bunkerBreak = false,
    teleportTo = null, capturedPos = null
  ) {
    if (bunkerBreak) {
      moves.push({
        from, to, piece,
        captured: null,
        promotedTo: null,
        isEnPassant: false, capturedPos: null,
        triggeredMine: false,
        collectedTreasure: false,
        bunkerBreak: true,
        teleportTo: null,
      });
      return;
    }

    if (triggeredMine) {
      moves.push({
        from, to, piece, captured,
        promotedTo: null,
        isEnPassant: false,
        capturedPos: captured ? (capturedPos || { r: to.r, c: to.c }) : null,
        triggeredMine: true,
        collectedTreasure: false,
        bunkerBreak: false,
        teleportTo: null,
      });
      return;
    }

    // 入口格或出口格任一端位於升變底線即觸發四選一升變
    const shouldPromote = to.r === promoRow || Boolean(teleportTo && teleportTo.r === promoRow);
    const resolvedCapPos = captured ? (capturedPos || { r: to.r, c: to.c }) : null;

    if (shouldPromote) {
      for (let i = 0; i < PROMOTION_TYPES.length; i++) {
        moves.push({
          from, to, piece, captured,
          promotedTo: color + PROMOTION_TYPES[i].type,
          isEnPassant: false,
          capturedPos: resolvedCapPos,
          triggeredMine: false,
          collectedTreasure: Boolean(collectedTreasure),
          bunkerBreak: false,
          teleportTo: teleportTo ? { r: teleportTo.r, c: teleportTo.c } : null,
        });
      }
    } else {
      moves.push({
        from, to, piece, captured,
        promotedTo: null,
        isEnPassant: false,
        capturedPos: resolvedCapPos,
        triggeredMine: false,
        collectedTreasure: Boolean(collectedTreasure),
        bunkerBreak: false,
        teleportTo: teleportTo ? { r: teleportTo.r, c: teleportTo.c } : null,
      });
    }
  }

  function generatePawnMoves(board, r, c, color, epTarget, moves, terrain) {
    const size = getBoardSize(board);
    const piece = board[r][c];
    const dir = color === 'w' ? -1 : 1;
    const startRow = color === 'w' ? (size - 2) : 1;
    const promoRow = color === 'w' ? 0 : (size - 1);

    const oneR = r + dir;
    if (inBounds(oneR, c, size) && !board[oneR][c] && !isHill(terrain, oneR, c)) {
      const portalOne = resolvePortalDestination(board, color, { r: oneR, c }, null, terrain);
      if (portalOne.allowed) {
        pushPawnMoveWithPromo(
          moves,
          { r, c },
          { r: oneR, c },
          piece,
          portalOne.captured,
          color,
          promoRow,
          isMine(terrain, oneR, c),
          isTreasure(terrain, oneR, c),
          false,
          portalOne.teleportTo,
          portalOne.capturedPos
        );
      }

      // 雙步前進：前方 1 格若為地雷／寶藏／傳送門可跨過不觸發
      const twoR = r + dir * 2;
      if (r === startRow && inBounds(twoR, c, size) && !board[twoR][c] && !isHill(terrain, twoR, c)) {
        const portalTwo = resolvePortalDestination(board, color, { r: twoR, c }, null, terrain);
        if (portalTwo.allowed) {
          pushPawnMoveWithPromo(
            moves,
            { r, c },
            { r: twoR, c },
            piece,
            portalTwo.captured,
            color,
            promoRow,
            isMine(terrain, twoR, c),
            isTreasure(terrain, twoR, c),
            false,
            portalTwo.teleportTo,
            portalTwo.capturedPos
          );
        }
      }
    }

    const captureCols = [c - 1, c + 1];
    for (let i = 0; i < captureCols.length; i++) {
      const nc = captureCols[i];
      if (!inBounds(oneR, nc, size) || isHill(terrain, oneR, nc)) continue;

      const target = board[oneR][nc];
      const hitMine = isMine(terrain, oneR, nc);
      const hitTreasure = isTreasure(terrain, oneR, nc);
      if (target && getColor(target) !== color) {
        const breaksBunker = isBunkerProtected(terrain, oneR, nc, target);
        if (breaksBunker) {
          pushPawnMoveWithPromo(
            moves, { r, c }, { r: oneR, c: nc }, piece,
            null, color, promoRow, false, false, true, null, null
          );
        } else {
          const portalCap = resolvePortalDestination(board, color, { r: oneR, c: nc }, target, terrain);
          if (portalCap.allowed) {
            pushPawnMoveWithPromo(
              moves, { r, c }, { r: oneR, c: nc }, piece,
              portalCap.captured, color, promoRow,
              hitMine, hitTreasure, false,
              portalCap.teleportTo, portalCap.capturedPos
            );
          }
        }
      } else if (
        epTarget &&
        epTarget.r === oneR &&
        epTarget.c === nc &&
        board[r][nc] === oppositeColor(color) + 'P'
      ) {
        const epVictim = board[r][nc];
        const epBreaksBunker = isBunkerProtected(terrain, r, nc, epVictim);
        moves.push({
          from: { r, c },
          to: { r: oneR, c: nc },
          piece,
          captured: epBreaksBunker ? null : epVictim,
          promotedTo: null,
          isEnPassant: !epBreaksBunker,
          capturedPos: epBreaksBunker ? null : { r, c: nc },
          triggeredMine: epBreaksBunker ? false : hitMine,
          collectedTreasure: epBreaksBunker ? false : hitTreasure,
          bunkerBreak: epBreaksBunker,
          bunkerPos: epBreaksBunker ? { r, c: nc } : null,
          teleportTo: null,
        });
      }
    }
  }

  function getPseudoMovesForSquare(board, r, c, epTarget, terrain = null) {
    const piece = board[r][c];
    if (!piece) return [];

    const color = getColor(piece);
    const type = getType(piece);
    const moves = [];

    switch (type) {
      case 'P': generatePawnMoves(board, r, c, color, epTarget, moves, terrain); break;
      case 'N': generateOffsetMoves(board, r, c, color, KNIGHT_OFFSETS, moves, terrain); break;
      case 'B': generateRayMoves(board, r, c, color, DIAGONAL_DIRS, moves, terrain); break;
      case 'R': generateRayMoves(board, r, c, color, ORTHOGONAL_DIRS, moves, terrain); break;
      case 'Q': generateRayMoves(board, r, c, color, ALL_DIRS, moves, terrain); break;
      case 'K': generateOffsetMoves(board, r, c, color, ALL_DIRS, moves, terrain); break;
      default: break;
    }
    return moves;
  }

  /**
   * 取得單格的嚴格合法步
   * [規則 2.B / M3] 僅在盲擺開局原本就暴露敵王（allowKingCapture = true）時允許直吃敵王，
   * 避免盤中空降增援在同回合內直接狙殺敵王。
   */
  function getLegalMovesForSquare(board, r, c, epTarget, terrain = null, allowKingCapture = false) {
    const piece = board[r][c];
    if (!piece) return [];
    const color = getColor(piece);
    const pseudo = getPseudoMovesForSquare(board, r, c, epTarget, terrain);
    const legal = [];

    for (let i = 0; i < pseudo.length; i++) {
      const m = pseudo[i];
      if (m.captured && getType(m.captured) === 'K') {
        if (allowKingCapture) {
          legal.push(m);
        }
        continue;
      }
      applyMoveFast(board, m, terrain);
      const stillInCheck = isInCheck(board, color, terrain);
      revertMoveFast(board, m, terrain);
      if (!stillInCheck) {
        legal.push(m);
      }
    }
    return legal;
  }

  function getAllLegalMoves(board, color, epTarget, terrain = null, allowKingCapture = false) {
    const size = getBoardSize(board);
    const legalMoves = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const piece = board[r][c];
        if (piece && getColor(piece) === color) {
          const sqMoves = getLegalMovesForSquare(board, r, c, epTarget, terrain, allowKingCapture);
          for (let i = 0; i < sqMoves.length; i++) {
            legalMoves.push(sqMoves[i]);
          }
        }
      }
    }
    return legalMoves;
  }

  // --- 和棋與終局判定 -------------------------------------------------------

  function isInsufficientMaterial(board) {
    const size = getBoardSize(board);
    const minors = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const p = board[r][c];
        if (!p) continue;
        const type = p[1];
        if (type === 'K') continue;
        if (type === 'P' || type === 'R' || type === 'Q') return false;
        minors.push({ color: p[0], type, sqColor: (r + c) % 2 });
      }
    }

    if (minors.length <= 1) return true;
    if (
      minors.length === 2 &&
      minors[0].color !== minors[1].color &&
      minors[0].type === 'B' &&
      minors[1].type === 'B' &&
      minors[0].sqColor === minors[1].sqColor
    ) {
      return true;
    }
    return false;
  }

  function countPositionRepetitions(positionHistory, key) {
    let count = 0;
    for (let i = 0; i < positionHistory.length; i++) {
      if (positionHistory[i] === key) count++;
    }
    return count;
  }

  /**
   * [M3] 取得 color 目前合法的空降空格（己方半場、無棋子、無山丘／地雷／寶藏／碉堡／傳送門）
   */
  function getValidAirdropSquares(board, color, terrain = null) {
    const size = getBoardSize(board);
    const half = size / 2;
    const rStart = color === 'w' ? half : 0;
    const rEnd = color === 'w' ? size : half;
    const squares = [];
    for (let r = rStart; r < rEnd; r++) {
      for (let c = 0; c < size; c++) {
        if (!board[r][c] && (!terrain || !terrain[r][c])) {
          squares.push({ r, c });
        }
      }
    }
    return squares;
  }

  function isValidAirdropSquare(board, r, c, color, terrain = null) {
    const size = getBoardSize(board);
    if (!inBounds(r, c, size) || !isOwnHalfRow(r, color, size)) return false;
    if (board[r][c]) return false;
    if (terrain && terrain[r][c]) return false;
    return true;
  }

  /**
   * [M3] 判斷無合法步時，行動方是否仍有機會透過錢包／補償骰空降棋子解圍
   */
  function canRescueByAirdrop(state, color) {
    const maxPts = (state.wallet[color] || 0) + (state.compDice[color] || 0) * DICE_SIDES;
    if (maxPts < 1) return false;

    const empties = getValidAirdropSquares(state.board, color, state.terrain);
    if (empties.length === 0) return false;

    const affordableTypes = [];
    for (let i = 0; i < SHOP_ITEMS.length; i++) {
      if (SHOP_ITEMS[i].cost <= maxPts) {
        affordableTypes.push(SHOP_ITEMS[i].type);
      }
    }
    if (affordableTypes.length === 0) return false;

    for (let i = 0; i < empties.length; i++) {
      const sq = empties[i];
      for (let t = 0; t < affordableTypes.length; t++) {
        state.board[sq.r][sq.c] = color + affordableTypes[t];
        const moves = getAllLegalMoves(
          state.board,
          color,
          state.enPassantTarget,
          state.terrain,
          false
        );
        state.board[sq.r][sq.c] = null;
        if (moves.length > 0) return true;
      }
    }
    return false;
  }

  function evaluateGameStatus(state) {
    const currentTurn = state.turn;
    state.rescueRequired = false;

    // 勝利條件 1：吃掉對方國王（直接判勝）
    if (!findKing(state.board, 'w')) {
      state.inCheck = false;
      state.gameOver = true;
      state.winner = 'b';
      state.endReason = 'king-captured';
      return;
    }
    if (!findKing(state.board, 'b')) {
      state.inCheck = false;
      state.gameOver = true;
      state.winner = 'w';
      state.endReason = 'king-captured';
      return;
    }

    const legalMoves = getAllLegalMoves(
      state.board,
      currentTurn,
      state.enPassantTarget,
      state.terrain,
      state.allowOpeningKingCapture
    );
    const checked = isInCheck(state.board, currentTurn, state.terrain);

    state.inCheck = checked;
    state.gameOver = false;
    state.winner = null;
    state.endReason = null;

    if (legalMoves.length === 0) {
      if (state.economyEnabled && canRescueByAirdrop(state, currentTurn)) {
        state.rescueRequired = true;
        return;
      }
      state.gameOver = true;
      if (checked) {
        state.winner = oppositeColor(currentTurn);
        state.endReason = 'checkmate';
      } else {
        state.winner = null;
        state.endReason = 'stalemate';
      }
      return;
    }

    const hasRemainingEconomy = state.economyEnabled && (
      (state.wallet.w || 0) >= 1 ||
      (state.wallet.b || 0) >= 1 ||
      (state.compDice.w || 0) >= 1 ||
      (state.compDice.b || 0) >= 1
    );

    if (isInsufficientMaterial(state.board) && !hasRemainingEconomy) {
      state.gameOver = true;
      state.winner = null;
      state.endReason = 'insufficient';
      return;
    }

    const currentKey = state.positionHistory[state.positionHistory.length - 1];
    if (countPositionRepetitions(state.positionHistory, currentKey) >= 3) {
      state.gameOver = true;
      state.winner = null;
      state.endReason = 'repetition';
      return;
    }

    if (state.halfmoveClock >= 100) {
      state.gameOver = true;
      state.winner = null;
      state.endReason = 'fifty-move';
    }
  }

  /**
   * [M3] 盤中擲 1 次補償骰（1d6，直接加入錢包、不爆牌、不結束回合）
   */
  function applyCompDiceRoll(state, color, rolledValue) {
    if (!state.economyEnabled || state.gameOver || state.turn !== color) return null;
    if ((state.compDice[color] || 0) <= 0) return null;

    state.compDice[color] -= 1;
    state.wallet[color] = (state.wallet[color] || 0) + rolledValue;
    if (state.economy && state.economy.earnedMidgame) {
      state.economy.earnedMidgame[color] = (state.economy.earnedMidgame[color] || 0) + rolledValue;
    }

    const action = {
      type: 'comp-roll',
      color,
      value: rolledValue,
    };
    state.pendingActions.push(action);
    evaluateGameStatus(state);
    return action;
  }

  /**
   * [M3] 盤中花積分購買新棋並空降至己方半場空格（不結束回合）
   */
  function applyAirdrop(state, color, pieceType, r, c) {
    if (!state.economyEnabled || state.gameOver || state.turn !== color) return null;
    const item = SHOP_ITEMS.find((it) => it.type === pieceType);
    if (!item) return null;
    if ((state.wallet[color] || 0) < item.cost) return null;
    if (!isValidAirdropSquare(state.board, r, c, color, state.terrain)) return null;

    state.wallet[color] -= item.cost;
    if (state.economy && state.economy.spentMidgame) {
      state.economy.spentMidgame[color] = (state.economy.spentMidgame[color] || 0) + item.cost;
    }
    const piece = color + pieceType;
    state.board[r][c] = piece;

    const size = state.boardSize || getBoardSize(state.board);
    const sqStr = toAlgebraic(r, c, size);
    const action = {
      type: 'airdrop',
      color,
      piece,
      pieceType,
      r,
      c,
      cost: item.cost,
      sq: sqStr,
      notation: `${PIECE_SYMBOLS[pieceType]}${sqStr}`,
    };
    state.pendingActions.push(action);
    evaluateGameStatus(state);
    return action;
  }

  /**
   * [M3/M4] 撤銷本回合尚未移子前的最後一筆自由行動（空降／補償骰）
   */
  function undoPendingAction(state) {
    if (!state.pendingActions || state.pendingActions.length === 0) return null;
    const act = state.pendingActions.pop();
    if (act.type === 'airdrop') {
      state.board[act.r][act.c] = null;
      state.wallet[act.color] = (state.wallet[act.color] || 0) + act.cost;
      if (state.economy && state.economy.spentMidgame) {
        state.economy.spentMidgame[act.color] = Math.max(0, (state.economy.spentMidgame[act.color] || 0) - act.cost);
      }
    } else if (act.type === 'comp-roll') {
      state.wallet[act.color] = Math.max(0, (state.wallet[act.color] || 0) - act.value);
      state.compDice[act.color] = (state.compDice[act.color] || 0) + 1;
      if (state.economy && state.economy.earnedMidgame) {
        state.economy.earnedMidgame[act.color] = Math.max(0, (state.economy.earnedMidgame[act.color] || 0) - act.value);
      }
    }
    evaluateGameStatus(state);
    return act;
  }

  /**
   * [M3] 若處於無合法步但可救援狀態，玩家選擇放棄救援時立即結算將死／逼和
   */
  function concedeRescue(state) {
    if (!state.rescueRequired) return false;
    state.rescueRequired = false;
    state.gameOver = true;
    if (state.inCheck) {
      state.winner = oppositeColor(state.turn);
      state.endReason = 'checkmate';
    } else {
      state.winner = null;
      state.endReason = 'stalemate';
    }
    return true;
  }

  function formatMoveNotation(move, isCheck, isMate, isKingCapture, size = BOARD_SIZE) {
    const sym = PIECE_SYMBOLS[getType(move.piece)] || '';
    const fromStr = toAlgebraic(move.from.r, move.from.c, size);
    const dest = move.teleportTo || move.to;
    const toStr = toAlgebraic(dest.r, dest.c, size);
    const sep = (move.captured || move.bunkerBreak) ? '×' : '→';
    const epTag = move.isEnPassant ? ' e.p.' : '';
    const promoTag = move.promotedTo ? `=${PIECE_SYMBOLS[getType(move.promotedTo)]}` : '';
    const portalTag = move.teleportTo ? '🌀' : '';
    const mineTag = move.triggeredMine ? '💥' : '';
    const bunkerTag = move.bunkerBreak ? '🛡💥' : '';
    const treasureTag = move.collectedTreasure ? '💎' : '';
    const endTag = isKingCapture ? '★' : (isMate ? '#' : (isCheck ? '+' : ''));
    return `${sym}${fromStr}${sep}${toStr}${promoTag}${epTag}${portalTag}${mineTag}${bunkerTag}${treasureTag}${endTag}`;
  }

  // --- 倒戈（戰損達上限） ---------------------------------------------------

  /**
   * 讓 loserColor 的 1 顆非王棋子倒向對方：戰損分最低者優先，同分由 rng 抽選。
   * 棋子原地換色；兵若剛好站在新主人的升變底線（會永遠動不了）則改編為騎士。
   */
  function applyDefection(board, loserColor, rng = Math.random) {
    const size = getBoardSize(board);
    let lowest = Infinity;
    let pool = [];
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const p = board[r][c];
        if (!p || p[0] !== loserColor || p[1] === 'K') continue;
        const v = getPieceLossValue(p);
        if (v < lowest) {
          lowest = v;
          pool = [{ r, c }];
        } else if (v === lowest) {
          pool.push({ r, c });
        }
      }
    }
    if (pool.length === 0) return null;

    const { r, c } = pool[Math.floor(rng() * pool.length)];
    const from = board[r][c];
    const newColor = oppositeColor(loserColor);
    const promoRow = newColor === 'w' ? 0 : size - 1;
    const newType = from[1] === 'P' && r === promoRow ? 'N' : from[1];
    board[r][c] = newColor + newType;
    return { r, c, from, to: newColor + newType };
  }

  function revertDefection(board, defection) {
    if (defection) board[defection.r][defection.c] = defection.from;
  }

  // --- 正式盤面操作 ---------------------------------------------------------

  function applyMove(state, move, thinkMs = 0) {
    const mover = state.turn;
    const prevEnPassant = cloneEp(state.enPassantTarget);
    const prevHalfmoveClock = state.halfmoveClock;
    const prevFullmoveNumber = state.fullmoveNumber;
    const prevAllowOpeningKingCapture = Boolean(state.allowOpeningKingCapture);
    const safeThinkMs = Math.max(0, Math.round(thinkMs));

    const preMoveActions = state.pendingActions.slice();
    state.pendingActions = [];

    applyMoveFast(state.board, move, state.terrain);

    const compDiceAwarded = { w: 0, b: 0 };
    const warLossAdded = { w: 0, b: 0 };

    if (move.captured) {
      const victimColor = getColor(move.captured);
      state.captured[victimColor].push(move.captured);
      if (getType(move.captured) !== 'K') {
        if (state.economyEnabled) {
          state.compDice[victimColor] = (state.compDice[victimColor] || 0) + COMP_DICE_PER_LOSS;
          compDiceAwarded[victimColor] += COMP_DICE_PER_LOSS;
        }
        if (state.attritionEnabled) {
          const lossVal = getPieceLossValue(move.captured);
          state.warLoss[victimColor] = (state.warLoss[victimColor] || 0) + lossVal;
          warLossAdded[victimColor] += lossVal;
        }
      }
    }

    if (move.triggeredMine) {
      state.captured[mover].push(move.piece);
      if (getType(move.piece) !== 'K') {
        if (state.economyEnabled) {
          state.compDice[mover] = (state.compDice[mover] || 0) + COMP_DICE_PER_LOSS;
          compDiceAwarded[mover] += COMP_DICE_PER_LOSS;
        }
        if (state.attritionEnabled) {
          const lossVal = getPieceLossValue(move.piece);
          state.warLoss[mover] = (state.warLoss[mover] || 0) + lossVal;
          warLossAdded[mover] += lossVal;
        }
      }
    }

    if (move.collectedTreasure) {
      if (state.economyEnabled) {
        state.compDice[mover] = (state.compDice[mover] || 0) + 1;
        compDiceAwarded[mover] += 1;
      }
    }

    state.totalTimeMs[mover] += safeThinkMs;
    state.enPassantTarget = getNextEnPassantTarget(move);
    const hadAirdrop = preMoveActions.some((a) => a.type === 'airdrop');
    if (
      getType(move.piece) === 'P' ||
      move.captured ||
      move.triggeredMine ||
      move.collectedTreasure ||
      move.bunkerBreak ||
      hadAirdrop
    ) {
      state.halfmoveClock = 0;
    } else {
      state.halfmoveClock += 1;
    }
    if (mover === 'b') {
      state.fullmoveNumber += 1;
    }
    state.allowOpeningKingCapture = false;
    state.turn = oppositeColor(mover);

    const isKingCapture = Boolean(move.captured && getType(move.captured) === 'K');

    // 新回合開始：行動方戰損已達上限時，1 顆棋子倒戈
    let defection = null;
    const lossLimit = state.warLossLimit || WAR_LOSS_LIMIT;
    if (!isKingCapture && state.attritionEnabled && (state.warLoss[state.turn] || 0) >= lossLimit) {
      defection = applyDefection(state.board, state.turn);
      if (defection) state.halfmoveClock = 0;
    }

    const nextKey = getPositionKey(state.board, state.turn, state.enPassantTarget, state.terrain);
    state.positionHistory.push(nextKey);

    if (isKingCapture) {
      state.inCheck = false;
      state.rescueRequired = false;
      state.gameOver = true;
      state.winner = mover;
      state.endReason = 'king-captured';
    } else {
      evaluateGameStatus(state);
    }

    const isMate = state.endReason === 'checkmate';
    const boardSize = state.boardSize || getBoardSize(state.board);
    const notation = formatMoveNotation(move, state.inCheck, isMate, isKingCapture, boardSize);

    const record = {
      from: { r: move.from.r, c: move.from.c },
      to: { r: move.to.r, c: move.to.c },
      piece: move.piece,
      captured: move.captured || null,
      promotedTo: move.promotedTo || null,
      isEnPassant: Boolean(move.isEnPassant),
      capturedPos: move.capturedPos
        ? { r: move.capturedPos.r, c: move.capturedPos.c }
        : (move.captured ? { r: move.to.r, c: move.to.c } : null),
      teleportTo: move.teleportTo ? { r: move.teleportTo.r, c: move.teleportTo.c } : null,
      triggeredMine: Boolean(move.triggeredMine),
      collectedTreasure: Boolean(move.collectedTreasure),
      bunkerBreak: Boolean(move.bunkerBreak),
      bunkerPos: move.bunkerPos ? { r: move.bunkerPos.r, c: move.bunkerPos.c } : null,
      preMoveActions,
      compDiceAwarded,
      warLossAdded,
      defection,
      prevTurn: mover,
      prevEnPassant,
      prevHalfmoveClock,
      prevFullmoveNumber,
      prevAllowOpeningKingCapture,
      thinkMs: safeThinkMs,
      notation,
      causedCheck: state.inCheck,
      causedMate: isMate,
      causedKingCapture: isKingCapture,
    };
    state.history.push(record);

    return record;
  }

  function undoLastMove(state) {
    if (state.history.length === 0) return null;

    // 先還原目前回合尚未結束的自由行動（補償骰／空降）
    while (state.pendingActions && state.pendingActions.length > 0) {
      undoPendingAction(state);
    }

    const record = state.history.pop();
    // 倒戈發生在走子之後，須最先還原
    revertDefection(state.board, record.defection);
    // 完整還原棋盤棋子與被引爆的地雷／寶藏／碉堡／傳送狀態
    revertMoveFast(state.board, record, state.terrain);

    // [M4] 完整回退雙方戰損分數
    if (record.warLossAdded && state.warLoss) {
      state.warLoss.w = Math.max(0, (state.warLoss.w || 0) - (record.warLossAdded.w || 0));
      state.warLoss.b = Math.max(0, (state.warLoss.b || 0) - (record.warLossAdded.b || 0));
    }

    // 回退因陣亡獲得的補償骰次數
    if (record.compDiceAwarded) {
      state.compDice.w = Math.max(0, (state.compDice.w || 0) - (record.compDiceAwarded.w || 0));
      state.compDice.b = Math.max(0, (state.compDice.b || 0) - (record.compDiceAwarded.b || 0));
    }

    if (record.triggeredMine) {
      state.captured[record.prevTurn].pop();
    }
    if (record.captured) {
      const victimColor = getColor(record.captured);
      state.captured[victimColor].pop();
    }

    // 逆序還原該回合移子前執行的自由行動（空降退錢／補償骰退點數與次數）
    if (Array.isArray(record.preMoveActions)) {
      for (let i = record.preMoveActions.length - 1; i >= 0; i--) {
        const act = record.preMoveActions[i];
        if (act.type === 'airdrop') {
          state.board[act.r][act.c] = null;
          state.wallet[act.color] = (state.wallet[act.color] || 0) + act.cost;
          if (state.economy && state.economy.spentMidgame) {
            state.economy.spentMidgame[act.color] = Math.max(0, (state.economy.spentMidgame[act.color] || 0) - act.cost);
          }
        } else if (act.type === 'comp-roll') {
          state.wallet[act.color] = Math.max(0, (state.wallet[act.color] || 0) - act.value);
          state.compDice[act.color] = (state.compDice[act.color] || 0) + 1;
          if (state.economy && state.economy.earnedMidgame) {
            state.economy.earnedMidgame[act.color] = Math.max(0, (state.economy.earnedMidgame[act.color] || 0) - act.value);
          }
        }
      }
    }

    state.totalTimeMs[record.prevTurn] = Math.max(
      0,
      state.totalTimeMs[record.prevTurn] - (record.thinkMs || 0)
    );

    state.turn = record.prevTurn;
    state.enPassantTarget = record.prevEnPassant;
    state.halfmoveClock = record.prevHalfmoveClock;
    state.fullmoveNumber = record.prevFullmoveNumber;
    state.allowOpeningKingCapture = Boolean(record.prevAllowOpeningKingCapture);
    if (state.positionHistory.length > 1) {
      state.positionHistory.pop();
    }

    evaluateGameStatus(state);
    return record;
  }

  // --- 標準 FEN 匯出 / 匯入 -------------------------------------------------

  const PIECE_TO_FEN = {
    wP: 'P', wN: 'N', wB: 'B', wR: 'R', wQ: 'Q', wK: 'K',
    bP: 'p', bN: 'n', bB: 'b', bR: 'r', bQ: 'q', bK: 'k',
  };

  const FEN_TO_PIECE = {
    P: 'wP', N: 'wN', B: 'wB', R: 'wR', Q: 'wQ', K: 'wK',
    p: 'bP', n: 'bN', b: 'bB', r: 'bR', q: 'bQ', k: 'bK',
  };

  function exportFEN(state) {
    const size = (state && state.boardSize) || getBoardSize(state && state.board);
    if (size !== 8) return '';
    const rows = [];
    for (let r = 0; r < 8; r++) {
      let rowStr = '';
      let empty = 0;
      for (let c = 0; c < 8; c++) {
        const p = state.board[r][c];
        if (!p) {
          empty++;
        } else {
          if (empty > 0) {
            rowStr += String(empty);
            empty = 0;
          }
          rowStr += PIECE_TO_FEN[p] || '';
        }
      }
      if (empty > 0) rowStr += String(empty);
      rows.push(rowStr);
    }

    const epStr = state.enPassantTarget
      ? toAlgebraic(state.enPassantTarget.r, state.enPassantTarget.c)
      : '-';

    return `${rows.join('/')} ${state.turn} - ${epStr} ${state.halfmoveClock} ${state.fullmoveNumber}`;
  }

  function importFEN(fenStr) {
    if (!fenStr || typeof fenStr !== 'string') {
      return { ok: false, error: '請輸入 FEN 盤面碼' };
    }
    const parts = fenStr.trim().split(/\s+/);
    if (parts.length < 2) {
      return { ok: false, error: 'FEN 格式不完整（至少需包含棋盤與行動方）' };
    }

    const rankParts = parts[0].split('/');
    if (rankParts.length !== 8) {
      return { ok: false, error: '棋盤列數錯誤（必須剛好 8 列，以 / 分隔）' };
    }

    const board = [];
    let whiteKings = 0;
    let blackKings = 0;

    for (let r = 0; r < 8; r++) {
      const row = [];
      const line = rankParts[r];
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch >= '1' && ch <= '8') {
          const count = parseInt(ch, 10);
          for (let k = 0; k < count; k++) row.push(null);
        } else if (FEN_TO_PIECE[ch]) {
          const piece = FEN_TO_PIECE[ch];
          if (piece === 'wK') whiteKings++;
          if (piece === 'bK') blackKings++;
          row.push(piece);
        } else {
          return { ok: false, error: `第 ${8 - r} 列出現不合法字元「${ch}」` };
        }
      }
      if (row.length !== 8) {
        return { ok: false, error: `第 ${8 - r} 列格數不為 8 格（實際 ${row.length} 格）` };
      }
      board.push(row);
    }

    if (whiteKings !== 1 || blackKings !== 1) {
      return { ok: false, error: `雙方都必須剛好各有 1 隻國王（目前白王 ${whiteKings}、黑王 ${blackKings}）` };
    }

    const turn = parts[1];
    if (turn !== 'w' && turn !== 'b') {
      return { ok: false, error: '行動方必須是 w（白）或 b（黑）' };
    }

    let epTarget = null;
    if (parts[3] && parts[3] !== '-') {
      epTarget = fromAlgebraic(parts[3]);
      if (!epTarget) {
        return { ok: false, error: `吃過路兵座標「${parts[3]}」格式無效` };
      }
    }

    const halfmoveClock = parts[4] ? Math.max(0, parseInt(parts[4], 10) || 0) : 0;
    const fullmoveNumber = parts[5] ? Math.max(1, parseInt(parts[5], 10) || 1) : 1;

    // v3 支援盲擺開局直接吃王保底，因此允許匯入「非行動方國王已在射程內」的快照
    const state = createStateFromBoard(board, turn, epTarget, halfmoveClock, fullmoveNumber);
    return { ok: true, state };
  }

  return {
    getBoardSize,
    inBounds,
    getColor,
    getType,
    oppositeColor,
    toAlgebraic,
    fromAlgebraic,
    cloneBoard,
    createEmptyBoard,
    createEmptyTerrain,
    cloneTerrain,
    getPieceLossValue,
    getTerrainAt,
    isHill,
    isMine,
    isTreasure,
    isBunker,
    isPortal,
    findOtherPortal,
    countTerrain,
    isOwnHalfRow,
    getValidAirdropSquares,
    isValidAirdropSquare,
    canRescueByAirdrop,
    createStateFromBoard,
    createInitialState,
    findKing,
    isSquareAttacked,
    isInCheck,
    getNextEnPassantTarget,
    getLegalMovesForSquare,
    getAllLegalMoves,
    isInsufficientMaterial,
    evaluateGameStatus,
    applyCompDiceRoll,
    applyAirdrop,
    undoPendingAction,
    concedeRescue,
    applyMove,
    undoLastMove,
    applyMoveFast,
    revertMoveFast,
    applyDefection,
    revertDefection,
    exportFEN,
    importFEN,
  };
})();
