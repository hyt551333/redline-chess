/**
 * ============================================================================
 * config.js — 遊戲常數、骰子組軍價目表、棋子符號、AI 權重表與內建測試盤面
 * ============================================================================
 * 【給初學者的說明】
 * 想修改棋子價格、骰子面數／次數、開局陣型或 AI 價值權重，全部改這支檔案就好。
 */

window.ChessApp = window.ChessApp || {};

window.ChessApp.Config = (function () {
  const BOARD_SIZE = 8;
  const BOARD_SIZE_OPTIONS = [8, 10, 12];
  const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l'];

  /**
   * [魔改入口：M1 貪婪骰設定]
   * 自由加骰（每次 1d6），上限 18 分；超過 18 分立即爆牌並強制鎖定為 10 分
   */
  const DICE_SIDES = 6;
  const DICE_MAX_TOTAL = 18;
  const DICE_BUST_LOCK = 10;
  const DICE_DEFAULT_BUDGET = '18';
  const DICE_BUDGET_PRESETS = {
    '18': { key: '18', label: '18 分（爆牌鎖 10）', maxTotal: 18, bustLock: 10 },
    '24': { key: '24', label: '24 分（爆牌鎖 14）', maxTotal: 24, bustLock: 14 },
    '30': { key: '30', label: '30 分（爆牌鎖 18）', maxTotal: 30, bustLock: 18 },
  };
  const DICE_FACES = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

  /**
   * [魔改入口：M2 中立地形設定]
   * 開局佈陣前依序生成：1 對傳送門（row 7 ↔ row 0）+ 2 碉堡 + 1 寶藏 + 2 山丘 + 2 地雷，雙方全程可見
   */
  const TERRAIN_HILL = 'hill';
  const TERRAIN_MINE = 'mine';
  const TERRAIN_TREASURE = 'treasure';
  const TERRAIN_BUNKER = 'bunker';
  const TERRAIN_PORTAL = 'portal';
  const TERRAIN_INIT_HILLS = 2;
  const TERRAIN_INIT_MINES = 2;
  const TERRAIN_INIT_TREASURES = 1;
  const TERRAIN_INIT_BUNKERS = 2;
  const TERRAIN_INIT_PORTALS = 1; // 對數（1 對 = 白底線 1 格 + 黑底線 1 格）

  /**
   * [魔改入口：M2 地形自訂檔位與五種開關設定]
   * 僅對已勾選啟用的地形生效；傳送門無論檔位皆固定最多 1 對
   */
  const TERRAIN_PRESETS = {
    none: { label: '無地形', hills: 0, mines: 0, portals: 0, bunkers: 0, treasures: 0 },
    light: { label: '少量', hills: 1, mines: 1, portals: 1, bunkers: 1, treasures: 1 },
    standard: {
      label: '標準',
      hills: TERRAIN_INIT_HILLS,
      mines: TERRAIN_INIT_MINES,
      portals: TERRAIN_INIT_PORTALS,
      bunkers: TERRAIN_INIT_BUNKERS,
      treasures: TERRAIN_INIT_TREASURES,
    },
    dense: { label: '密集', hills: 4, mines: 4, portals: 1, bunkers: 4, treasures: 3 },
  };

  const TERRAIN_DEFAULT_SETTINGS = {
    preset: 'standard',
    enabled: {
      hill: true,
      mine: true,
      portal: true,
      bunker: true,
      treasure: true,
    },
  };

  const TERRAIN_TOGGLE_ITEMS = [
    { key: 'hill', label: '⛰ 山丘', desc: '永久路障，阻擋車／象／后射線，僅騎士可跳越' },
    { key: 'mine', label: '💣 地雷', desc: '一般棋子停留同歸於盡，國王禁止進入' },
    { key: 'portal', label: '🌀 傳送門', desc: '白黑底線成對連通，停留即傳送至對端出口（限 1 對）' },
    { key: 'bunker', label: '🏰 碉堡', desc: '非王棋子進駐獲一次免死護盾，遭攻時擊碎並退回' },
    { key: 'treasure', label: '💎 寶藏', desc: '停留拾取立即獲得 +1 補償骰（固定奇數）' },
  ];

  /**
   * [魔改入口：M3 盤中補償骰設定]
   * 己方每陣亡 1 顆棋子固定獲得 1 次補償骰（1d6，直接入錢包、不爆牌）
   */
  const COMP_DICE_PER_LOSS = 1;

  /**
   * [魔改入口：M4 戰損上限與倒戈設定]
   * 勝利只靠吃王／將死；戰損達上限的一方，每回合開始有 1 顆棋子倒戈（低分優先、同分隨機、國王除外）
   * 依棋子價目累計戰損（兵 1／馬 3／象 3／車 5／后 9；升變後陣亡以升變後棋種計分）
   */
  const WAR_LOSS_LIMIT = 30;                 // 預設上限
  const WAR_LOSS_OPTIONS = [20, 30, 40, 0];  // 可選上限；0 = 關閉（純將死）
  const WAR_LOSS_WARN_REMAIN = 9;            // 距上限剩 9 分以內亮黃
  const WAR_LOSS_DANGER_REMAIN = 5;          // 距上限剩 5 分以內亮紅
  const WAR_LOSS_VALUES = {
    P: 1,
    N: 3,
    B: 3,
    R: 5,
    Q: 9,
    K: 0,
  };

  /**
   * [魔改入口：骰子積分兌換價目表]
   * 國王免費附贈 ×1；其餘棋種依積分無上限購買
   */
  const SHOP_ITEMS = [
    { type: 'P', label: '士兵', cost: 1 },
    { type: 'N', label: '騎士', cost: 3 },
    { type: 'B', label: '主教', cost: 3 },
    { type: 'R', label: '城堡', cost: 5 },
    { type: 'Q', label: '皇后', cost: 9 },
  ];

  const PIECE_LABELS = {
    K: '國王',
    Q: '皇后',
    R: '城堡',
    B: '主教',
    N: '騎士',
    P: '士兵',
  };

  const PIECE_SYMBOLS = {
    K: '♚',
    Q: '♛',
    R: '♜',
    B: '♝',
    N: '♞',
    P: '♟',
  };

  const PROMOTION_TYPES = [
    { type: 'Q', label: '皇后' },
    { type: 'R', label: '城堡' },
    { type: 'B', label: '主教' },
    { type: 'N', label: '騎士' },
  ];

  const INITIAL_BOARD = [
    ['bR', 'bN', 'bB', 'bQ', 'bK', 'bB', 'bN', 'bR'],
    ['bP', 'bP', 'bP', 'bP', 'bP', 'bP', 'bP', 'bP'],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    [null, null, null, null, null, null, null, null],
    ['wP', 'wP', 'wP', 'wP', 'wP', 'wP', 'wP', 'wP'],
    ['wR', 'wN', 'wB', 'wQ', 'wK', 'wB', 'wN', 'wR'],
  ];

  /**
   * [魔改入口：M5 AI 難度分級與經濟決策參數]
   *   - Lv.1：直覺亂賭開局、偶爾忘記擲補償骰、隨性買棋與淺層搜尋
   *   - Lv.2：穩健期望值停手（evDelta >= 0.5）、門檻型補償骰與安全空降、2 層搜尋
   *   - Lv.3：最優期望值＋觀察對手公開點數微調、精算補償骰與蓄力／破線空降、3 層＋靜態搜尋
   */
  const AI_TIME_LIMITS_MS = { 8: 3000, 10: 5000, 12: 7000 };

  const AI_PROFILES = {
    1: {
      name: 'Lv.1 陪練',
      styleTag: '直覺亂賭',
      maxDepth: 1,
      noiseRange: 120,
      usePST: false,
      useQuiescence: false,
      tightAlphaBeta: false,
      greedyEvDeltaMin: null, // 亂賭型不採用固定期望門檻
      adaptToOppDraft: false,
      compRollSkipProb: 0.45,
      compRollMaxNonUrgent: 1,
      maxAirdropsPerTurn: 1,
      saveForQueenThreshold: 99, // 不刻意儲蓄
      strictSurvivalGuard: false,
    },
    2: {
      name: 'Lv.2 初階',
      styleTag: '穩健期望',
      maxDepth: 2,
      noiseRange: 36,
      usePST: true,
      useQuiescence: false,
      tightAlphaBeta: false,
      greedyEvDeltaMin: 0.5, // 明顯正期望才續骰（14 分即穩健停手）
      adaptToOppDraft: false,
      compRollSkipProb: 0.0,
      compRollMaxNonUrgent: 2,
      maxAirdropsPerTurn: 2,
      saveForQueenThreshold: 8,
      strictSurvivalGuard: true,
    },
    3: {
      name: 'Lv.3 中階',
      styleTag: '精算雙勝',
      maxDepth: 3,
      noiseRange: 4,
      usePST: true,
      useQuiescence: true,
      tightAlphaBeta: true,
      greedyEvDeltaMin: 0.0, // 最優期望值停手（14 分續拚，15 分停手）
      adaptToOppDraft: true, // 參考先手對手已公開的開局點數微調風險
      compRollSkipProb: 0.0,
      compRollMaxNonUrgent: 3,
      maxAirdropsPerTurn: 2,
      saveForQueenThreshold: 7,
      strictSurvivalGuard: true,
    },
  };

  /**
   * [魔改入口：M5 AI 雙勝利評估權重（吃王斬殺 / 推進敵方戰損 20 / 避免己方破 20）]
   */
  const AI_EVAL_WEIGHTS = {
    KING_CHECK_BONUS: 45,          // 將軍壓制加分
    KING_LOW_MOBILITY_BONUS: 16,   // 壓縮敵王逃生格每格加分
    ATTRITION_BASE_PER_PT: 22,     // 每 1 點戰損差距的基礎分數
    ATTRITION_WARN_PER_PT: 24,     // 敵方剩餘容錯 <= 9（進入后殺範圍）每點額外加權
    ATTRITION_CRIT_PER_PT: 65,     // 敵方剩餘容錯 <= 5（進入車殺紅區）每點額外加權
    ATTRITION_EXEC_PER_PT: 110,    // 敵方剩餘容錯 <= 3（收頭臨界）每點額外加權
    LETHAL_TARGET_BONUS: 95,       // 正在攻擊可一擊打穿敵方 20 戰損的敵子
    SELF_BUST_UNDEFENDED: 210,     // 己方高危棋子（一死即破 20）無保護暴露懲罰
    SELF_BUST_DEFENDED: 95,        // 己方高危棋子（一死即破 20）雖有保護仍遭威脅懲罰
    DEFECTION_ACTIVE_CP: 220,      // 某方正處於倒戈狀態的固定劣勢分
    ECONOMY_WALLET_CP: 14,         // 錢包每 1 分的局勢潛力權重
    ECONOMY_COMP_DICE_CP: 40,      // 每顆補償骰（均 3.5 分）的局勢潛力權重
    TREASURE_PICKUP_CP: 40,        // 拾取寶藏（立即獲得 1 顆補償骰）的搜尋加分權重
    BUNKER_OCCUPY_CP: 45,          // 非王棋子佔據完好碉堡的基礎護盾價值
    BUNKER_BREAK_ORDER_BONUS: 6000,// 走法排序中的破盾戰術加權
  };

  const PIECE_VALUES = {
    P: 100,
    N: 320,
    B: 330,
    R: 500,
    Q: 900,
    K: 20000,
  };

  const CAPTURE_SORT_ORDER = {
    K: 6,
    Q: 5,
    R: 4,
    B: 3,
    N: 2,
    P: 1,
  };

  const PST = {
    P: [
      [  0,  0,  0,  0,  0,  0,  0,  0],
      [ 50, 50, 50, 50, 50, 50, 50, 50],
      [ 10, 10, 20, 30, 30, 20, 10, 10],
      [  5,  5, 10, 25, 25, 10,  5,  5],
      [  0,  0,  0, 22, 22,  0,  0,  0],
      [  5, -5,-10,  0,  0,-10, -5,  5],
      [  5, 10, 10,-20,-20, 10, 10,  5],
      [  0,  0,  0,  0,  0,  0,  0,  0],
    ],
    N: [
      [-50,-40,-30,-30,-30,-30,-40,-50],
      [-40,-20,  0,  0,  0,  0,-20,-40],
      [-30,  0, 10, 15, 15, 10,  0,-30],
      [-30,  5, 15, 20, 20, 15,  5,-30],
      [-30,  0, 15, 20, 20, 15,  0,-30],
      [-30,  5, 10, 15, 15, 10,  5,-30],
      [-40,-20,  0,  5,  5,  0,-20,-40],
      [-50,-40,-30,-30,-30,-30,-40,-50],
    ],
    B: [
      [-20,-10,-10,-10,-10,-10,-10,-20],
      [-10,  0,  0,  0,  0,  0,  0,-10],
      [-10,  0,  5, 10, 10,  5,  0,-10],
      [-10,  5,  5, 10, 10,  5,  5,-10],
      [-10,  0, 10, 10, 10, 10,  0,-10],
      [-10, 10, 10, 10, 10, 10, 10,-10],
      [-10,  5,  0,  0,  0,  0,  5,-10],
      [-20,-10,-10,-10,-10,-10,-10,-20],
    ],
    R: [
      [  0,  0,  0,  0,  0,  0,  0,  0],
      [  5, 10, 10, 10, 10, 10, 10,  5],
      [ -5,  0,  0,  0,  0,  0,  0, -5],
      [ -5,  0,  0,  0,  0,  0,  0, -5],
      [ -5,  0,  0,  0,  0,  0,  0, -5],
      [ -5,  0,  0,  0,  0,  0,  0, -5],
      [ -5,  0,  0,  0,  0,  0,  0, -5],
      [  0,  0,  0,  5,  5,  0,  0,  0],
    ],
    Q: [
      [-20,-10,-10, -5, -5,-10,-10,-20],
      [-10,  0,  0,  0,  0,  0,  0,-10],
      [-10,  0,  5,  5,  5,  5,  0,-10],
      [ -5,  0,  5,  5,  5,  5,  0, -5],
      [  0,  0,  5,  5,  5,  5,  0, -5],
      [-10,  5,  5,  5,  5,  5,  0,-10],
      [-10,  0,  5,  0,  0,  0,  0,-10],
      [-20,-10,-10, -5, -5,-10,-10,-20],
    ],
    K: [
      [-30,-40,-40,-50,-50,-40,-40,-30],
      [-30,-40,-40,-50,-50,-40,-40,-30],
      [-30,-40,-40,-50,-50,-40,-40,-30],
      [-30,-40,-40,-50,-50,-40,-40,-30],
      [-20,-30,-30,-40,-40,-30,-30,-20],
      [-10,-20,-20,-20,-20,-20,-20,-10],
      [ 20, 20,  0,  0,  0,  0, 20, 20],
      [ 20, 30, 10,  0,  0, 10, 30, 20],
    ],
  };

  const TEST_FENS = [
    {
      name: '🌀 傳送門傳送、出口吃子、兵進門升變、國王進出與悔棋還原驗收',
      desc: 'b8 ↔ g1 為傳送門：白兵 b7→b8 進門四選一升變並傳至 g1 吃黑車；或白車 d1×g1 吃黑車順勢傳至 b8 將軍；或白王 g2×g1 傳至 b8（後續白車可跨過空門 g1 不觸發）；悔棋 100% 還原',
      fen: '4k3/1P1p1p2/8/8/8/8/5PK1/3R2r1 w - - 0 1',
      terrain: [
        { sq: 'b8', type: 'portal' },
        { sq: 'g1', type: 'portal' },
        { sq: 'c5', type: 'hill' },
        { sq: 'f4', type: 'hill' },
        { sq: 'a4', type: 'mine' },
        { sq: 'h5', type: 'mine' },
      ],
      economy: {
        enabled: true,
        attritionEnabled: true,
        warLossLimit: 30,
        wallet: { w: 2, b: 2 },
        compDice: { w: 0, b: 0 },
        warLoss: { w: 0, b: 0 },
      },
    },
    {
      name: '🏰 碉堡破盾退回、國王例外與悔棋還原驗收',
      desc: 'd5(黑后)與 e4(黑王)皆為碉堡：白兵 c4×d5 或白車 d2×d5 僅擊碎碉堡並退回原格、黑后存活且不計戰損／補償骰；白車 e1×e4 可直接吃掉碉堡內的黑王（國王無護盾）；悔棋完整還原碉堡',
      fen: '8/3p1p2/8/3q4/2P1k3/8/1P1R4/1K2R3 w - - 0 1',
      terrain: [
        { sq: 'd5', type: 'bunker' },
        { sq: 'e4', type: 'bunker' },
        { sq: 'b6', type: 'hill' },
        { sq: 'g3', type: 'hill' },
        { sq: 'b3', type: 'mine' },
        { sq: 'g6', type: 'mine' },
      ],
      economy: {
        enabled: true,
        attritionEnabled: true,
        warLossLimit: 30,
        wallet: { w: 2, b: 2 },
        compDice: { w: 0, b: 0 },
        warLoss: { w: 0, b: 0 },
      },
    },
    {
      name: '💎 寶藏拾取與悔棋還原驗收',
      desc: 'e4 為寶藏：白車 Re1×e5 跨過不觸發，停 e4 或白王 Kd3→e4 才拾取並補償骰 +1；按悔棋完整還原寶藏與補償骰（若讓先，黑方 AI 會推兵 e5→e4 搶寶）',
      fen: '4k3/3p1p2/8/4p3/8/3K4/3P1P2/4R3 w - - 0 1',
      terrain: [
        { sq: 'e4', type: 'treasure' },
        { sq: 'b6', type: 'hill' },
        { sq: 'g3', type: 'hill' },
        { sq: 'b3', type: 'mine' },
        { sq: 'g6', type: 'mine' },
      ],
      economy: {
        enabled: true,
        attritionEnabled: true,
        warLossLimit: 30,
        wallet: { w: 2, b: 2 },
        compDice: { w: 0, b: 0 },
        warLoss: { w: 0, b: 0 },
      },
    },
    {
      name: 'M5 AI 破線與踩雷驗收',
      desc: '輪黑方(AI)行動：白戰損 15/20、黑戰損 16/20，測試 AI 吃白車(+5) 讓白方破線並避開踩雷自爆',
      fen: '4k3/4r3/8/8/8/8/3PKP2/4R3 b - - 0 1',
      terrain: [
        { sq: 'e4', type: 'mine' },
        { sq: 'b6', type: 'hill' },
        { sq: 'g3', type: 'hill' },
        { sq: 'g6', type: 'mine' },
      ],
      economy: {
        enabled: true,
        attritionEnabled: true,
        warLossLimit: 20,
        wallet: { w: 2, b: 3 },
        compDice: { w: 0, b: 1 },
        warLoss: { w: 15, b: 16 },
      },
    },
    {
      name: 'M5 AI 補償骰與空降決策驗收',
      desc: '輪黑方(AI)行動：手握 4 分錢包＋2 顆補償骰，白戰損 14/20，可切換 Lv.1～Lv.3 觀察經濟決策差異',
      fen: '3rk2r/3ppp2/8/8/8/8/3PPP2/3QK2N b - - 0 1',
      terrain: [
        { sq: 'b5', type: 'hill' },
        { sq: 'g4', type: 'hill' },
        { sq: 'g5', type: 'mine' },
        { sq: 'b4', type: 'mine' },
      ],
      economy: {
        enabled: true,
        attritionEnabled: true,
        warLossLimit: 20,
        wallet: { w: 3, b: 4 },
        compDice: { w: 1, b: 2 },
        warLoss: { w: 14, b: 10 },
      },
    },
    {
      name: '倒戈觸發與悔棋驗收',
      desc: '黑方戰損 15/20 亮紅警示：白后 Qd4×d7 吃黑后(+9) 黑方達 24/20，回合開始時 1 顆兵倒戈；注意黑王回吃會讓白方也破線。按悔棋完整回退',
      fen: '4k3/3q1p2/8/8/3Q4/8/3P1P2/4K3 w - - 0 1',
      terrain: [
        { sq: 'b5', type: 'hill' },
        { sq: 'g4', type: 'hill' },
        { sq: 'g5', type: 'mine' },
        { sq: 'b4', type: 'mine' },
      ],
      economy: {
        enabled: true,
        attritionEnabled: true,
        warLossLimit: 20,
        wallet: { w: 4, b: 3 },
        compDice: { w: 1, b: 1 },
        warLoss: { w: 12, b: 15 },
      },
    },
    {
      name: 'M4 升變棋種計分＋踩雷戰損回退測試',
      desc: '白兵 a7→a8 升變后後若被黑車吃掉計 9 分；或白車踩 e3 地雷(+5) 測試戰損與地雷悔棋還原',
      fen: '4r1k1/P7/8/8/8/8/4R3/4K3 w - - 0 1',
      terrain: [
        { sq: 'e3', type: 'mine' },
        { sq: 'b6', type: 'hill' },
        { sq: 'g3', type: 'hill' },
        { sq: 'g6', type: 'mine' },
      ],
      economy: {
        enabled: true,
        attritionEnabled: true,
        warLossLimit: 20,
        wallet: { w: 3, b: 2 },
        compDice: { w: 1, b: 0 },
        warLoss: { w: 16, b: 11 },
      },
    },
    {
      name: 'M3 補償骰與空降增援測試',
      desc: '白方錢包 6 分＋2 次補償骰，可自由擲骰、空降買棋並於同回合移子',
      fen: '4k3/3p1p2/8/8/8/8/3P1P2/4K3 w - - 0 1',
      terrain: [
        { sq: 'c6', type: 'hill' },
        { sq: 'f3', type: 'hill' },
        { sq: 'f6', type: 'mine' },
        { sq: 'c3', type: 'mine' },
      ],
      economy: { enabled: true, wallet: { w: 6, b: 3 }, compDice: { w: 2, b: 1 } },
    },
    {
      name: 'M3 空降擋將救援測試',
      desc: '白王遭黑車將軍且無路可逃，但有錢包與補償骰可空降棋子至 e2–e4 擋將解圍',
      fen: '4r1k1/8/8/8/8/8/3P1P2/3PKP2 w - - 0 1',
      terrain: [
        { sq: 'b6', type: 'hill' },
        { sq: 'g3', type: 'hill' },
        { sq: 'g6', type: 'mine' },
        { sq: 'b3', type: 'mine' },
      ],
      economy: { enabled: true, wallet: { w: 1, b: 0 }, compDice: { w: 1, b: 0 } },
    },
    {
      name: 'M2 山丘阻擋與騎士跳越',
      desc: 'd4／e5 為山丘：白車與白后射線被擋、黑王受掩護，白馬可跳越山丘',
      fen: '4k3/8/8/8/8/3N4/8/3QR1K1 w - - 0 1',
      terrain: [
        { sq: 'd4', type: 'hill' },
        { sq: 'e5', type: 'hill' },
        { sq: 'b6', type: 'mine' },
        { sq: 'g3', type: 'mine' },
      ],
    },
    {
      name: 'M2 地雷爆破與國王禁區',
      desc: 'e3／c5 為地雷：白王禁入 e3，白車可跨過 e3 吃黑兵，或踩雷同歸於盡',
      fen: '4k3/4p3/8/8/8/8/4K3/4R3 w - - 0 1',
      terrain: [
        { sq: 'e3', type: 'mine' },
        { sq: 'c5', type: 'mine' },
        { sq: 'b3', type: 'hill' },
        { sq: 'g6', type: 'hill' },
      ],
    },
    {
      name: '盲擺開局直吃敵王測試',
      desc: '白車 e4 直指黑王 e8，白先手吃王即勝 (★)',
      fen: '4k3/3p1p2/8/8/4R3/8/3P1P2/4K3 w - - 0 1',
    },
    {
      name: '一步將死測試',
      desc: '白方 Qh5→f7 直接將死 (#)',
      fen: 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w - - 0 4',
    },
    {
      name: '吃過路兵測試',
      desc: '白兵 e5 斜吃黑兵 d5 (e5→d6)',
      fen: 'rnbqkbnr/ppp1pppp/8/3pP3/8/8/PPPP1PPP/RNBQK1NR w - d6 0 3',
    },
    {
      name: '兵升變四選一測試',
      desc: '白兵 a7→a8 觸發四選一升變視窗',
      fen: '6k1/P7/8/8/8/8/6PP/6K1 w - - 0 1',
    },
    {
      name: '逼和 (Stalemate) 測試',
      desc: '白后 Qf6→g6 造成黑方逼和',
      fen: '7k/8/5QK1/8/8/8/8/8 w - - 0 1',
    },
    {
      name: '子力不足和棋測試',
      desc: '白王吃黑兵後剩雙王自動和棋',
      fen: '8/8/4k3/8/4p3/4K3/8/8 w - - 0 1',
    },
  ];

  return {
    BOARD_SIZE,
    BOARD_SIZE_OPTIONS,
    FILES,
    DICE_SIDES,
    DICE_MAX_TOTAL,
    DICE_BUST_LOCK,
    DICE_DEFAULT_BUDGET,
    DICE_BUDGET_PRESETS,
    DICE_FACES,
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
    TERRAIN_TOGGLE_ITEMS,
    COMP_DICE_PER_LOSS,
    WAR_LOSS_LIMIT,
    WAR_LOSS_OPTIONS,
    WAR_LOSS_WARN_REMAIN,
    WAR_LOSS_DANGER_REMAIN,
    WAR_LOSS_VALUES,
    SHOP_ITEMS,
    PIECE_LABELS,
    PIECE_SYMBOLS,
    PROMOTION_TYPES,
    INITIAL_BOARD,
    AI_TIME_LIMITS_MS,
    AI_PROFILES,
    AI_EVAL_WEIGHTS,
    PIECE_VALUES,
    CAPTURE_SORT_ORDER,
    PST,
    TEST_FENS,
  };
})();
