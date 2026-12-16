/**
 * ============================================================================
 * ui.js — 介面控制層（標準對弈 + 骰子組軍流程 + 左下停靠佈陣 + 拖曳縮放）
 * ============================================================================
 */

window.ChessApp = window.ChessApp || {};

window.ChessApp.UI = (function () {
  const Config = window.ChessApp.Config;
  const AudioFX = window.ChessApp.Audio;
  const Rules = window.ChessApp.Rules;
  const Draft = window.ChessApp.Draft;
  const AI = window.ChessApp.AI;

  const STORAGE_KEY_SLOTS = 'chess_sample_v3_snapshots';

  // [M2] 山丘與地雷 SVG 圖示（等比例縮放，跨平台顯示一致）
  const HILL_SVG = `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <polygon points="6,52 24,18 39,52" fill="#6f7c8e" stroke="#222833" stroke-width="2.5" stroke-linejoin="round"/>
      <polygon points="24,18 19,28 24,26 29,29" fill="#dce5f2"/>
      <polygon points="25,52 42,22 58,52" fill="#8b98ab" stroke="#222833" stroke-width="2.5" stroke-linejoin="round"/>
      <polygon points="42,22 37,31 42,29 47,32" fill="#edf3fc"/>
      <line x1="4" y1="52" x2="60" y2="52" stroke="#202530" stroke-width="3" stroke-linecap="round"/>
    </svg>
  `;

  const MINE_SVG = `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <g stroke="#2a1618" stroke-width="4" stroke-linecap="round">
        <line x1="32" y1="7" x2="32" y2="57"/>
        <line x1="7" y1="32" x2="57" y2="32"/>
        <line x1="14" y1="14" x2="50" y2="50"/>
        <line x1="50" y1="14" x2="14" y2="50"/>
      </g>
      <circle cx="32" cy="32" r="16" fill="#2c313d" stroke="#d94b4b" stroke-width="2.6"/>
      <circle cx="32" cy="32" r="6.5" fill="#ff4d4f"/>
      <circle cx="29.5" cy="29.5" r="2.2" fill="#ffd2d2"/>
    </svg>
  `;

  const TREASURE_SVG = `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <polygon points="18,14 46,14 56,28 32,54 8,28" fill="#f2b830" stroke="#472d08" stroke-width="2.6" stroke-linejoin="round"/>
      <polygon points="18,14 32,28 8,28" fill="#ffe794"/>
      <polygon points="46,14 56,28 32,28" fill="#f7cf54"/>
      <polygon points="18,14 46,14 32,28" fill="#fff4c4"/>
      <polygon points="8,28 32,28 32,54" fill="#d99416"/>
      <polygon points="56,28 32,28 32,54" fill="#b8740c"/>
      <line x1="8" y1="28" x2="56" y2="28" stroke="#6b440c" stroke-width="1.8" opacity="0.65"/>
    </svg>
  `;

  const BUNKER_SVG = `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <path d="M12,18 H22 V24 H27 V18 H37 V24 H42 V18 H52 V34 C52,45 43,52 32,56 C21,52 12,45 12,34 Z"
        fill="#4f749c" stroke="#182433" stroke-width="2.6" stroke-linejoin="round"/>
      <path d="M17,28 H47 V34 C47,42 40,47.5 32,50.5 C24,47.5 17,42 17,34 Z"
        fill="#7da8d6" opacity="0.82"/>
      <path d="M32,29 L38,34 L35.5,43 H28.5 L26,34 Z" fill="#1e3045" opacity="0.72"/>
      <line x1="12" y1="28" x2="52" y2="28" stroke="#c8e4ff" stroke-width="1.8" opacity="0.75"/>
    </svg>
  `;

  const PORTAL_SVG = `
    <svg viewBox="0 0 64 64" aria-hidden="true">
      <circle cx="32" cy="32" r="24" fill="rgba(54, 24, 98, 0.55)" stroke="#b884ff" stroke-width="2.6"/>
      <path d="M32,10 A22,22 0 1,1 13,43" fill="none" stroke="#dfc2ff" stroke-width="3" stroke-linecap="round"/>
      <path d="M32,54 A22,22 0 1,1 51,21" fill="none" stroke="#9656f2" stroke-width="3" stroke-linecap="round"/>
      <path d="M32,18 A14,14 0 1,1 20,39" fill="none" stroke="#f0e2ff" stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="32" cy="32" r="6" fill="#e9d4ff" stroke="#7d3ce8" stroke-width="2"/>
    </svg>
  `;

  // --- 核心應用程式狀態 -----------------------------------------------------
  let variant = 'draft';        // 'draft'（骰子組軍） | 'standard'（標準開局）
  let mode = 'ai-2';            // 'pvp' | 'ai-1' | 'ai-2' | 'ai-3'
  let playerSide = 'w';         // 'w' 或 'b'（自己操作的棋子永遠在下方）
  let boardSize = Config.BOARD_SIZE;          // 8 | 10 | 12
  let budgetKey = Config.DICE_DEFAULT_BUDGET; // '18' | '24' | '30'

  let state = Rules.createInitialState();
  let selectedSq = null;
  let legalMovesForSelected = [];
  let airdropType = null;       // [M3] 目前選中等待空降的棋種（'P'|'N'|'B'|'R'|'Q'|null）
  let midgameFeedback = '';     // [M3] 盤中自由行動回饋訊息
  let midgameFeedbackType = ''; // '' | 'highlight' | 'alert'
  const MOVE_ANIM_DURATION_MS = 195;
  let boardAnimLayer = null;
  let activeMoveAnim = null;    // { record, timerId, flyEl }
  let landedSquareKey = null;   // 剛落地格座標（供 95ms 微沉降視覺回饋）
  let landedClearTimerId = null;

  const DICE_ROLL_ANIM_MS = 300;
  let draftDie3d = null;        // 開局貪婪骰 3D 骰子實例 { slot, cube, rx, ry }
  let midDice3dList = [];       // 盤中補償骰迷你 3D 骰子實例陣列
  let isCompRollingAnim = false;
  let compRollTimerId = null;
  let lastLeftPaneVisible = null;
  let activeMobileSheet = null; // null | 'action' | 'economy' | 'captured'

  let aiTimerId = null;
  let isAiThinking = false;
  let rollAnimIntervalId = null;
  let rollChainTimeoutId = null;
  let pendingPromotionMoves = null;

  // --- 骰子組軍狀態機 -------------------------------------------------------
  // phase: 'idle'（正式對弈中） | 'roll'（搖骰） | 'shop'（購棋） | 'place'（左下停靠佈陣） | 'curtain'（PvP 換手遮罩）
  let draft = {
    phase: 'idle',
    activeColor: 'w',           // 目前正在組軍的陣營
    rolls: [],                  // 貪婪骰歷次點數紀錄
    rawTotal: 0,                // 實際累計點數
    totalPts: 0,                // 結算軍費積分（爆牌時鎖定為 10）
    busted: false,              // 是否爆牌（> 18）
    isRollingAnim: false,
    cart: { P: 0, N: 0, B: 0, R: 0, Q: 0 },
    hand: { K: 1, Q: 0, R: 0, B: 0, N: 0, P: 0 }, // 尚未放到棋盤上的剩餘棋子
    selectedPlaceType: 'K',
    workingBoard: Rules.createEmptyBoard(),       // 當前組軍方正在擺放的半場
    terrain: Rules.createEmptyTerrain(),          // [M2] 本局中立地形（佈陣前即生成，雙方可見）
    completed: { w: null, b: null },              // 保存雙方的 { rolls, total, cart, spent, board }
    battleSummaryVisible: false,
  };

  // --- 玩家正向思考碼表 -----------------------------------------------------
  let turnElapsedMs = 0;
  let turnLastTick = null;
  let timerPaused = false;
  let clockIntervalId = null;

  let lastEvalCp = 0;
  let lastAiStatText = 'AI 上步：-';
  let lossLimitSetting = Config.WAR_LOSS_LIMIT; // 20／30／40／0（關閉）
  let terrainSettings = {
    preset: Config.TERRAIN_DEFAULT_SETTINGS.preset,
    enabled: Object.assign({}, Config.TERRAIN_DEFAULT_SETTINGS.enabled),
  };
  let terrainModalDraft = null;

  // --- DOM 元素參考 ---------------------------------------------------------
  const el = {
    variantSelect: document.getElementById('variant-select'),
    boardSizeSelect: document.getElementById('board-size-select'),
    modeSelect: document.getElementById('mode-select'),
    budgetSelect: document.getElementById('budget-select'),
    limitSelect: document.getElementById('limit-select'),
    btnSideW: document.getElementById('btn-side-w'),
    btnSideB: document.getElementById('btn-side-b'),
    btnRules: document.getElementById('btn-rules'),
    btnSound: document.getElementById('btn-sound'),
    btnSnapshot: document.getElementById('btn-snapshot'),
    btnUndo: document.getElementById('btn-undo'),
    btnReset: document.getElementById('btn-reset'),

    statusPill: document.getElementById('status-pill'),
    statusDot: document.getElementById('status-dot'),
    statusText: document.getElementById('status-text'),

    workspace: document.getElementById('workspace'),
    leftPane: document.getElementById('left-pane'),
    leftPaneTitle: document.getElementById('left-pane-title'),
    leftPanePhase: document.getElementById('left-pane-phase'),
    resizerVLeft: document.getElementById('resizer-v-left'),
    boardPane: document.getElementById('board-pane'),
    boardStage: document.getElementById('board-stage'),
    chessBoard: document.getElementById('chess-board'),
    sidebarPane: document.getElementById('sidebar-pane'),
    panelTop: document.getElementById('panel-top'),
    panelBottom: document.getElementById('panel-bottom'),
    resizerV: document.getElementById('resizer-v'),
    resizerH: document.getElementById('resizer-h'),

    // 最左側停靠行動與戰報欄
    draftDock: document.getElementById('draft-dock'),
    dockPrepView: document.getElementById('dock-prep-view'),
    dockPrepTerrain: document.getElementById('dock-prep-terrain'),
    dockPlaceView: document.getElementById('dock-place-view'),
    dockSideBadge: document.getElementById('dock-side-badge'),
    dockDiceSummary: document.getElementById('dock-dice-summary'),
    dockHint: document.getElementById('dock-hint'),
    btnDockBackShop: document.getElementById('btn-dock-back-shop'),
    btnDockAutoPlace: document.getElementById('btn-dock-auto-place'),
    btnDockClear: document.getElementById('btn-dock-clear'),
    btnDockConfirm: document.getElementById('btn-dock-confirm'),
    dockPieceTray: document.getElementById('dock-piece-tray'),
    dockMidgameView: document.getElementById('dock-midgame-view'),
    midTurnBadge: document.getElementById('mid-turn-badge'),
    midWalletPill: document.getElementById('mid-wallet-pill'),
    midDiceArena: document.getElementById('mid-dice-arena'),
    midDiceCaption: document.getElementById('mid-dice-caption'),
    btnCompRoll: document.getElementById('btn-comp-roll'),
    btnCompRollAll: document.getElementById('btn-comp-roll-all'),
    midCompRollLog: document.getElementById('mid-comp-roll-log'),
    midOppBurstPill: document.getElementById('mid-opp-burst-pill'),
    midShopLabel: document.getElementById('mid-shop-label'),
    midFeedback: document.getElementById('mid-feedback'),
    btnAirdropCancel: document.getElementById('btn-airdrop-cancel'),
    btnConcedeRescue: document.getElementById('btn-concede-rescue'),
    midShopButtons: document.getElementById('mid-shop-buttons'),
    midBattleSummary: document.getElementById('mid-battle-summary'),
    dockSummaryView: document.getElementById('dock-summary-view'),
    dockBattleSummary: document.getElementById('dock-battle-summary'),
    btnDockHide: document.getElementById('btn-dock-hide'),

    // 骰子與商店彈窗（左骰子＋右對局設定整合）
    draftModal: document.getElementById('draft-modal'),
    draftModalCard: document.getElementById('draft-modal-card'),
    draftSidePill: document.getElementById('draft-side-pill'),
    draftModalTitle: document.getElementById('draft-modal-title'),
    btnSwitchStandard: document.getElementById('btn-switch-standard'),
    btnDraftSetupToggle: document.getElementById('btn-draft-setup-toggle'),
    draftSetupToggleArrow: document.getElementById('draft-setup-toggle-arrow'),
    draftSetupPane: document.getElementById('draft-setup-pane'),
    dVariantSelect: document.getElementById('d-variant-select'),
    dBoardSizeSelect: document.getElementById('d-board-size-select'),
    dModeSelect: document.getElementById('d-mode-select'),
    btnDSideW: document.getElementById('btn-d-side-w'),
    btnDSideB: document.getElementById('btn-d-side-b'),
    dBudgetSelect: document.getElementById('d-budget-select'),
    dLimitSelect: document.getElementById('d-limit-select'),
    dTerrainPresetGroup: document.getElementById('d-terrain-preset-group'),
    dTerrainToggleList: document.getElementById('d-terrain-toggle-list'),
    dTerrainPreview: document.getElementById('d-terrain-preview'),
    draftOppPublicBar: document.getElementById('draft-opp-public-bar'),
    diceRuleCopy: document.getElementById('dice-rule-copy'),
    diceRiskTag: document.getElementById('dice-risk-tag'),
    diceMeterWrap: document.getElementById('dice-meter-wrap'),
    diceMeterFill: document.getElementById('dice-meter-fill'),
    diceMarkLock: document.getElementById('dice-mark-lock'),
    diceMarkSafe: document.getElementById('dice-mark-safe'),
    diceLblLock: document.getElementById('dice-lbl-lock'),
    diceLblSafe: document.getElementById('dice-lbl-safe'),
    diceLblMax: document.getElementById('dice-lbl-max'),
    diceBustBanner: document.getElementById('dice-bust-banner'),
    draftDiceArena: document.getElementById('draft-dice-arena'),
    draftDiceCaption: document.getElementById('draft-dice-caption'),
    diceHistoryStrip: document.getElementById('dice-history-strip'),
    draftTotalPts: document.getElementById('draft-total-pts'),
    diceRollControls: document.getElementById('dice-roll-controls'),
    btnRollNext: document.getElementById('btn-roll-next'),
    btnRollStop: document.getElementById('btn-roll-stop'),
    diceWalletFlow: document.getElementById('dice-wallet-flow'),
    draftSpentPts: document.getElementById('draft-spent-pts'),
    diceRemBox: document.getElementById('dice-rem-box'),
    draftRemPts: document.getElementById('draft-rem-pts'),
    draftShopSection: document.getElementById('draft-shop-section'),
    btnShopRandom: document.getElementById('btn-shop-random'),
    btnShopClear: document.getElementById('btn-shop-clear'),
    shopGrid: document.getElementById('shop-grid'),
    shopRosterPreview: document.getElementById('shop-roster-preview'),
    btnEnterPlacement: document.getElementById('btn-enter-placement'),

    // PvP 開局盲擺換手遮罩（揭曉開戰後即為公開棋盤）
    curtainModal: document.getElementById('curtain-modal'),
    curtainTitle: document.getElementById('curtain-title'),
    curtainDesc: document.getElementById('curtain-desc'),
    btnCurtainContinue: document.getElementById('btn-curtain-continue'),

    // 右側數據與紀錄
    moveCountBadge: document.getElementById('move-count-badge'),
    evalValue: document.getElementById('eval-value'),
    evalSub: document.getElementById('eval-sub'),
    evalBarWhite: document.getElementById('eval-bar-white'),
    turnTimer: document.getElementById('turn-timer'),
    aiStatSub: document.getElementById('ai-stat-sub'),
    clockWBox: document.getElementById('clock-w-box'),
    clockBBox: document.getElementById('clock-b-box'),
    totalTimeW: document.getElementById('total-time-w'),
    totalTimeB: document.getElementById('total-time-b'),
    publicEconomyPanel: document.getElementById('public-economy-panel'),
    ecoPhaseTag: document.getElementById('eco-phase-tag'),
    walletWBox: document.getElementById('wallet-w-box'),
    walletBBox: document.getElementById('wallet-b-box'),
    walletW: document.getElementById('wallet-w'),
    walletB: document.getElementById('wallet-b'),
    compDiceW: document.getElementById('comp-dice-w'),
    compDiceB: document.getElementById('comp-dice-b'),
    ecoOpenW: document.getElementById('eco-open-w'),
    ecoOpenB: document.getElementById('eco-open-b'),
    ecoFlowW: document.getElementById('eco-flow-w'),
    ecoFlowB: document.getElementById('eco-flow-b'),
    ecoBurstW: document.getElementById('eco-burst-w'),
    ecoBurstB: document.getElementById('eco-burst-b'),
    lossBoxW: document.getElementById('loss-box-w'),
    lossBoxB: document.getElementById('loss-box-b'),
    lossTextW: document.getElementById('loss-text-w'),
    lossTextB: document.getElementById('loss-text-b'),
    lossBarW: document.getElementById('loss-bar-w'),
    lossBarB: document.getElementById('loss-bar-b'),
    moveHistory: document.getElementById('move-history'),

    materialDiff: document.getElementById('material-diff'),
    capturedWhite: document.getElementById('captured-white'),
    capturedBlack: document.getElementById('captured-black'),
    capWhiteCount: document.getElementById('cap-white-count'),
    capBlackCount: document.getElementById('cap-black-count'),

    // 升變彈窗
    promoModal: document.getElementById('promo-modal'),
    promoChoices: document.getElementById('promo-choices'),
    promoCancel: document.getElementById('promo-cancel'),

    // 盤面快照彈窗
    snapshotModal: document.getElementById('snapshot-modal'),
    snapshotClose: document.getElementById('snapshot-close'),
    fenInput: document.getElementById('fen-input'),
    fenFeedback: document.getElementById('fen-feedback'),
    btnFenCopy: document.getElementById('btn-fen-copy'),
    btnFenLoad: document.getElementById('btn-fen-load'),
    btnFenDownload: document.getElementById('btn-fen-download'),
    btnFenUpload: document.getElementById('btn-fen-upload'),
    fenFileInput: document.getElementById('fen-file-input'),
    slotNameInput: document.getElementById('slot-name-input'),
    btnSlotSave: document.getElementById('btn-slot-save'),
    slotList: document.getElementById('slot-list'),
    presetList: document.getElementById('preset-list'),

    // M5 規則速查彈窗
    rulesModal: document.getElementById('rules-modal'),
    rulesClose: document.getElementById('rules-close'),

    // 地形自訂設定彈窗
    btnTerrain: document.getElementById('btn-terrain'),
    btnMTerrain: document.getElementById('btn-m-terrain'),
    terrainModal: document.getElementById('terrain-modal'),
    terrainModalClose: document.getElementById('terrain-modal-close'),
    terrainPresetGroup: document.getElementById('terrain-preset-group'),
    terrainToggleList: document.getElementById('terrain-toggle-list'),
    terrainPreviewSummary: document.getElementById('terrain-preview-summary'),
    btnTerrainCancel: document.getElementById('btn-terrain-cancel'),
    btnTerrainApply: document.getElementById('btn-terrain-apply'),

    // [v6 手機單手直向版面元素]
    btnMobileMenu: document.getElementById('btn-mobile-menu'),
    btnLeftSheetClose: document.getElementById('btn-left-sheet-close'),
    btnRightSheetClose: document.getElementById('btn-right-sheet-close'),
    mobileSidebarSheetTitle: document.getElementById('mobile-sidebar-sheet-title'),
    mobileSheetBackdrop: document.getElementById('mobile-sheet-backdrop'),

    mobileHudTop: document.getElementById('mobile-hud-top'),
    mhudTopDot: document.getElementById('mhud-top-dot'),
    mhudTopName: document.getElementById('mhud-top-name'),
    mhudTopEco: document.getElementById('mhud-top-eco'),
    mhudTopWallet: document.getElementById('mhud-top-wallet'),
    mhudTopDice: document.getElementById('mhud-top-dice'),
    mhudTopLoss: document.getElementById('mhud-top-loss'),
    mhudTopClock: document.getElementById('mhud-top-clock'),

    mobileHudBottom: document.getElementById('mobile-hud-bottom'),
    mhudBotDot: document.getElementById('mhud-bot-dot'),
    mhudBotName: document.getElementById('mhud-bot-name'),
    mhudBotEco: document.getElementById('mhud-bot-eco'),
    mhudBotWallet: document.getElementById('mhud-bot-wallet'),
    mhudBotDice: document.getElementById('mhud-bot-dice'),
    mhudBotLoss: document.getElementById('mhud-bot-loss'),
    mhudBotClock: document.getElementById('mhud-bot-clock'),

    mobileActionBanner: document.getElementById('mobile-action-banner'),
    mobileBannerText: document.getElementById('mobile-banner-text'),
    btnMobileCancelAirdrop: document.getElementById('btn-mobile-cancel-airdrop'),
    btnMobileConcedeRescue: document.getElementById('btn-mobile-concede-rescue'),

    mobilePlaceBar: document.getElementById('mobile-place-bar'),
    mobilePlaceBadge: document.getElementById('mobile-place-badge'),
    btnMobilePlaceAuto: document.getElementById('btn-mobile-place-auto'),
    btnMobilePlaceClear: document.getElementById('btn-mobile-place-clear'),
    btnMobilePlaceShop: document.getElementById('btn-mobile-place-shop'),
    btnMobilePlaceConfirm: document.getElementById('btn-mobile-place-confirm'),
    mobilePlaceTray: document.getElementById('mobile-place-tray'),

    mobileBottomBar: document.getElementById('mobile-bottom-bar'),
    btnMnavAction: document.getElementById('btn-mnav-action'),
    mnavDiceBadge: document.getElementById('mnav-dice-badge'),
    btnMnavEconomy: document.getElementById('btn-mnav-economy'),
    btnMnavCaptured: document.getElementById('btn-mnav-captured'),
    btnMnavMenu: document.getElementById('btn-mnav-menu'),

    mobileMenuModal: document.getElementById('mobile-menu-modal'),
    mobileMenuClose: document.getElementById('mobile-menu-close'),
    mVariantSelect: document.getElementById('m-variant-select'),
    mBoardSizeSelect: document.getElementById('m-board-size-select'),
    mModeSelect: document.getElementById('m-mode-select'),
    mBudgetSelect: document.getElementById('m-budget-select'),
    mLimitSelect: document.getElementById('m-limit-select'),
    btnMSideW: document.getElementById('btn-m-side-w'),
    btnMSideB: document.getElementById('btn-m-side-b'),
    btnMRules: document.getElementById('btn-m-rules'),
    btnMSnapshot: document.getElementById('btn-m-snapshot'),
    btnMReset: document.getElementById('btn-m-reset'),
  };

  // --- 輔助函式 -------------------------------------------------------------

  function isAiMode() { return mode.startsWith('ai-'); }
  function getAiLevel() { return isAiMode() ? (parseInt(mode.split('-')[1], 10) || 2) : 0; }
  function isInDraft() { return draft.phase !== 'idle'; }
  function getActiveBudget() {
    return (Config.DICE_BUDGET_PRESETS && Config.DICE_BUDGET_PRESETS[budgetKey])
      || (Config.DICE_BUDGET_PRESETS && Config.DICE_BUDGET_PRESETS['18'])
      || { key: '18', label: '18 分（爆牌鎖 10）', maxTotal: Config.DICE_MAX_TOTAL, bustLock: Config.DICE_BUST_LOCK };
  }
  function getHalfRangeLabel(color, size = boardSize) {
    const half = size / 2;
    return color === 'w' ? `白 1–${half} 列` : `黑 ${half + 1}–${size} 列`;
  }
  function applyBoardDimensionCss(size) {
    document.documentElement.style.setProperty('--board-dim', String(size || Config.BOARD_SIZE));
  }
  function canShowDraftSetup() {
    if (draft.phase !== 'roll' || draft.rolls.length > 0 || draft.isRollingAnim) return false;
    if (!isAiMode() && draft.completed.w) return false;
    return true;
  }
  function lossOptions() {
    return { attritionEnabled: lossLimitSetting > 0, warLossLimit: lossLimitSetting || Config.WAR_LOSS_LIMIT };
  }
  function isDangerLoss(loss, limit) { return loss >= limit - Config.WAR_LOSS_DANGER_REMAIN; }
  function isWarnLoss(loss, limit) { return loss >= limit - Config.WAR_LOSS_WARN_REMAIN; }
  function battleRuleText() {
    return state.attritionEnabled
      ? `勝利條件：吃王或將死。戰損達 ${state.warLossLimit} 分的一方，每回合開始有 1 顆棋子倒戈`
      : '勝利條件：吃王或將死（戰損倒戈已關閉）';
  }
  function isMobileViewport() { return window.innerWidth <= 900; }

  function closeMobileSheet() {
    activeMobileSheet = null;
    document.body.removeAttribute('data-mobile-sheet');
    el.mobileSheetBackdrop.classList.add('hidden');
    syncMobileNavActiveState();
  }

  function openMobileSheet(sheetName) {
    if (activeMobileSheet === sheetName) {
      closeMobileSheet();
      return;
    }
    closeMobileMenuModal();
    activeMobileSheet = sheetName;
    document.body.setAttribute('data-mobile-sheet', sheetName);
    el.mobileSheetBackdrop.classList.remove('hidden');

    if (sheetName === 'economy') {
      el.mobileSidebarSheetTitle.textContent = '📊 公開經濟戰報';
    } else if (sheetName === 'captured') {
      el.mobileSidebarSheetTitle.textContent = '⚔️ 盤面評分與雙方陣亡';
    }
    syncMobileNavActiveState();
  }

  function syncMobileNavActiveState() {
    el.btnMnavAction.classList.toggle('active', activeMobileSheet === 'action');
    el.btnMnavEconomy.classList.toggle('active', activeMobileSheet === 'economy');
    el.btnMnavCaptured.classList.toggle('active', activeMobileSheet === 'captured');
    el.btnMnavMenu.classList.toggle('active', !el.mobileMenuModal.classList.contains('hidden'));
  }

  function openMobileMenuModal() {
    closeMobileSheet();
    pauseTimer(true);
    syncMobileMenuControls();
    el.mobileMenuModal.classList.remove('hidden');
    syncMobileNavActiveState();
  }

  function closeMobileMenuModal() {
    if (el.mobileMenuModal.classList.contains('hidden')) return;
    el.mobileMenuModal.classList.add('hidden');
    pauseTimer(false);
    syncMobileNavActiveState();
  }

  function syncMobileMenuControls() {
    const isDraft = variant === 'draft';
    const isEightByEight = boardSize === 8;
    const presetInfo = Config.TERRAIN_PRESETS[terrainSettings.preset] || Config.TERRAIN_PRESETS.standard;
    const terrainCounts = Draft.resolveTerrainCounts(terrainSettings);
    const terrainSummary = formatTerrainCountsText(terrainCounts);

    el.variantSelect.value = variant;
    el.mVariantSelect.value = variant;
    el.dVariantSelect.value = variant;

    el.boardSizeSelect.value = String(boardSize);
    el.mBoardSizeSelect.value = String(boardSize);
    el.dBoardSizeSelect.value = String(boardSize);
    el.boardSizeSelect.disabled = !isDraft;
    el.mBoardSizeSelect.disabled = !isDraft;
    el.dBoardSizeSelect.disabled = !isDraft;

    el.modeSelect.value = mode;
    el.mModeSelect.value = mode;
    el.dModeSelect.value = mode;

    el.budgetSelect.value = String(budgetKey);
    el.mBudgetSelect.value = String(budgetKey);
    el.dBudgetSelect.value = String(budgetKey);
    el.budgetSelect.disabled = !isDraft;
    el.mBudgetSelect.disabled = !isDraft;
    el.dBudgetSelect.disabled = !isDraft;

    el.limitSelect.value = String(lossLimitSetting);
    el.mLimitSelect.value = String(lossLimitSetting);
    el.dLimitSelect.value = String(lossLimitSetting);
    el.mLimitSelect.disabled = !isDraft;
    el.limitSelect.disabled = !isDraft;
    el.dLimitSelect.disabled = !isDraft;

    el.btnTerrain.disabled = !isDraft;
    el.btnTerrain.title = isDraft
      ? `地形設定：${presetInfo.label}（${terrainSummary}）`
      : '標準開局不生成特殊地形';
    el.btnMTerrain.disabled = !isDraft;
    el.btnMTerrain.textContent = isDraft
      ? `🗺 地形設定（${presetInfo.label}）`
      : '🗺 地形設定（標準開局停用）';

    el.btnSnapshot.disabled = !isEightByEight;
    el.btnMSnapshot.disabled = !isEightByEight;
    const snapTitle = isEightByEight
      ? '匯出 / 匯入盤面快照（FEN 與瀏覽器存檔）'
      : '盤面快照僅支援 8×8 棋盤';
    el.btnSnapshot.title = snapTitle;
    el.btnMSnapshot.title = snapTitle;

    el.btnSideW.classList.toggle('active', playerSide === 'w');
    el.btnSideB.classList.toggle('active', playerSide === 'b');
    el.btnMSideW.classList.toggle('active', playerSide === 'w');
    el.btnMSideB.classList.toggle('active', playerSide === 'b');
    el.btnDSideW.classList.toggle('active', playerSide === 'w');
    el.btnDSideB.classList.toggle('active', playerSide === 'b');
    const lockSideInPvpDraft = isInDraft() && !isAiMode();
    el.btnMSideW.disabled = lockSideInPvpDraft;
    el.btnMSideB.disabled = lockSideInPvpDraft;
    el.btnDSideW.disabled = lockSideInPvpDraft;
    el.btnDSideB.disabled = lockSideInPvpDraft;
  }

  /**
   * [M5 介面統合] 統一計算當前盤面靜態評分（完整納入戰損壓力、地形與公開經濟）
   */
  function evaluateCurrentStateCp() {
    const usePST = !isAiMode() || getAiLevel() >= 2;
    const attrArg = state.attritionEnabled
      ? {
          enabled: true,
          limit: state.warLossLimit || Config.WAR_LOSS_LIMIT,
          w: (state.warLoss && state.warLoss.w) || 0,
          b: (state.warLoss && state.warLoss.b) || 0,
        }
      : null;
    const ecoArg = state.economyEnabled
      ? {
          enabled: true,
          walletW: (state.wallet && state.wallet.w) || 0,
          walletB: (state.wallet && state.wallet.b) || 0,
          compW: (state.compDice && state.compDice.w) || 0,
          compB: (state.compDice && state.compDice.b) || 0,
        }
      : null;
    return AI.evaluateBoard(state.board, usePST, attrArg, state.terrain, ecoArg);
  }

  function isBoardFlipped() {
    // 佈陣階段強制把「目前正在佈陣方的半場」翻到下方
    if (draft.phase === 'place') return draft.activeColor === 'b';
    return playerSide === 'b';
  }

  function isHumanTurn() {
    if (isInDraft() || state.gameOver) return false;
    if (!isAiMode()) return true;
    return state.turn === playerSide;
  }

  function formatDurationShort(ms) {
    if (ms < 1000) return `${Math.round(ms)}ms`;
    const sec = ms / 1000;
    if (sec < 60) return `${sec.toFixed(1)}s`;
    const mins = Math.floor(sec / 60);
    const remSec = Math.floor(sec % 60);
    return `${mins}m${String(remSec).padStart(2, '0')}s`;
  }

  function formatClockTotal(ms) {
    const totalSec = Math.floor(ms / 1000);
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function formatLiveTurnTimer(ms) {
    const sec = ms / 1000;
    if (sec < 60) return `${sec.toFixed(1)} s`;
    const mins = Math.floor(sec / 60);
    const remSec = (sec % 60).toFixed(1).padStart(4, '0');
    return `${mins}:${remSec}`;
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // --- 碼表控制 -------------------------------------------------------------

  function resetTurnTimer() {
    turnElapsedMs = 0;
    turnLastTick = performance.now();
    renderTimersOnly();
  }

  function syncTurnTimer() {
    if (timerPaused || isInDraft() || state.gameOver || isAiThinking || activeMoveAnim || !isHumanTurn()) {
      turnLastTick = null;
      return;
    }
    const now = performance.now();
    if (turnLastTick !== null) {
      turnElapsedMs += Math.max(0, now - turnLastTick);
    }
    turnLastTick = now;
  }

  function startClockLoop() {
    if (clockIntervalId !== null) return;
    clockIntervalId = setInterval(() => {
      syncTurnTimer();
      renderTimersOnly();
    }, 100);
  }

  function pauseTimer(flag) {
    syncTurnTimer();
    timerPaused = flag;
    if (!flag) turnLastTick = performance.now();
  }

  function cancelPendingAi() {
    if (aiTimerId !== null) {
      clearTimeout(aiTimerId);
      aiTimerId = null;
    }
    isAiThinking = false;
  }

  function cancelCompDiceAnim() {
    if (compRollTimerId !== null) {
      clearTimeout(compRollTimerId);
      compRollTimerId = null;
    }
    isCompRollingAnim = false;
  }

  function cancelDraftTimers() {
    if (rollAnimIntervalId !== null) {
      clearInterval(rollAnimIntervalId);
      rollAnimIntervalId = null;
    }
    if (rollChainTimeoutId !== null) {
      clearTimeout(rollChainTimeoutId);
      rollChainTimeoutId = null;
    }
    draft.isRollingAnim = false;
    cancelCompDiceAnim();
  }

  // ==========================================================================
  // [v5 新增] 真實 3D 立體六面骰組件（開局貪婪骰 ＋ 盤中補償骰共用，300ms 俐落節奏）
  // ==========================================================================
  const DIE_FACE_ANGLES = {
    1: { x: 0, y: 0 },
    2: { x: 0, y: -90 },
    3: { x: -90, y: 0 },
    4: { x: 90, y: 0 },
    5: { x: 0, y: 90 },
    6: { x: 0, y: 180 },
  };

  const DIE_FACE_PIPS = {
    1: ['p-mc red'],
    2: ['p-tl', 'p-br'],
    3: ['p-tl', 'p-mc', 'p-br'],
    4: ['p-tl', 'p-tr', 'p-bl', 'p-br'],
    5: ['p-tl', 'p-tr', 'p-mc', 'p-bl', 'p-br'],
    6: ['p-tl', 'p-tr', 'p-ml', 'p-mr', 'p-bl', 'p-br'],
  };

  function create3dDieObj(initialVal = 1) {
    const slot = document.createElement('div');
    slot.className = 'die3d-slot';

    const shadow = document.createElement('div');
    shadow.className = 'die3d-shadow';

    const bounceWrap = document.createElement('div');
    bounceWrap.className = 'die3d-bounce-wrap';

    const cube = document.createElement('div');
    cube.className = 'die3d-cube no-transition';

    for (let f = 1; f <= 6; f++) {
      const face = document.createElement('div');
      face.className = `die3d-face face-${f}`;
      const pips = DIE_FACE_PIPS[f];
      for (let i = 0; i < pips.length; i++) {
        const pip = document.createElement('span');
        pip.className = `pip ${pips[i]}`;
        face.appendChild(pip);
      }
      cube.appendChild(face);
    }

    bounceWrap.appendChild(cube);
    slot.appendChild(shadow);
    slot.appendChild(bounceWrap);

    const base = DIE_FACE_ANGLES[initialVal] || DIE_FACE_ANGLES[1];
    const obj = { slot, cube, rx: base.x, ry: base.y };
    cube.style.transform = `rotateX(${obj.rx}deg) rotateY(${obj.ry}deg)`;
    return obj;
  }

  function set3dDieFaceInstant(dieObj, val, isBust = false) {
    if (!dieObj) return;
    const base = DIE_FACE_ANGLES[val] || DIE_FACE_ANGLES[1];
    dieObj.rx = base.x;
    dieObj.ry = base.y;
    dieObj.slot.classList.remove('is-rolling', 'is-bust');
    if (isBust) dieObj.slot.classList.add('is-bust');
    dieObj.cube.classList.add('no-transition');
    dieObj.cube.style.transform = `rotateX(${dieObj.rx}deg) rotateY(${dieObj.ry}deg)`;
    void dieObj.cube.offsetWidth;
    dieObj.cube.classList.remove('no-transition');
  }

  /**
   * 觸發單顆 3D 骰子 300ms 翻滾＋4 連彈跳，並精準落定在目標點數 finalVal
   */
  function animate3dDieRoll(dieObj, finalVal) {
    if (!dieObj) return;
    const target = DIE_FACE_ANGLES[finalVal] || DIE_FACE_ANGLES[1];

    // 每次擲骰至少正向翻滾 1～2 圈（360 的整數倍），保證精準停在目標面且不倒退
    const curBaseX = Math.floor(dieObj.rx / 360) * 360;
    const curBaseY = Math.floor(dieObj.ry / 360) * 360;
    const spinsX = 1 + (Math.random() < 0.5 ? 1 : 0);
    const spinsY = 1 + (Math.random() < 0.5 ? 1 : 0);

    dieObj.rx = curBaseX + spinsX * 360 + target.x;
    dieObj.ry = curBaseY + spinsY * 360 + target.y;

    dieObj.slot.classList.remove('is-rolling', 'is-bust');
    dieObj.cube.classList.remove('no-transition');
    void dieObj.slot.offsetWidth;
    dieObj.slot.classList.add('is-rolling');
    dieObj.cube.style.transform = `rotateX(${dieObj.rx}deg) rotateY(${dieObj.ry}deg)`;
  }

  function ensureDraft3dDie() {
    if (!draftDie3d || !draftDie3d.slot.isConnected) {
      el.draftDiceArena.innerHTML = '';
      draftDie3d = create3dDieObj(1);
      // 待機狀態微傾呈現立體感
      draftDie3d.cube.style.transform = 'rotateX(-18deg) rotateY(24deg)';
      el.draftDiceArena.appendChild(draftDie3d.slot);
    }
    return draftDie3d;
  }

  function setMidDiceArenaCubes(values, animate = false) {
    const showList = values.slice(0, 4);
    const extraCount = Math.max(0, values.length - 4);

    if (!animate && midDice3dList.length === showList.length && showList.length > 0 && midDice3dList[0].slot.isConnected) {
      for (let i = 0; i < showList.length; i++) {
        set3dDieFaceInstant(midDice3dList[i], showList[i], false);
      }
      return;
    }

    el.midDiceArena.innerHTML = '';
    midDice3dList = [];

    for (let i = 0; i < showList.length; i++) {
      const startVal = animate ? Draft.rollOneDie() : showList[i];
      const dObj = create3dDieObj(startVal);
      if (!animate && showList.length === 1 && values._idle) {
        dObj.cube.style.transform = 'rotateX(-18deg) rotateY(24deg)';
      }
      el.midDiceArena.appendChild(dObj.slot);
      midDice3dList.push(dObj);
    }

    if (extraCount > 0) {
      const badge = document.createElement('span');
      badge.className = 'die3d-extra-badge';
      badge.textContent = `+${extraCount}`;
      el.midDiceArena.appendChild(badge);
    }

    if (animate) {
      for (let i = 0; i < showList.length; i++) {
        animate3dDieRoll(midDice3dList[i], showList[i]);
      }
    }
  }

  function clearSelection() {
    selectedSq = null;
    legalMovesForSelected = [];
  }

  function clearAirdropMode() {
    airdropType = null;
  }

  function ensureBoardAnimLayer() {
    if (boardAnimLayer && boardAnimLayer.isConnected) return boardAnimLayer;
    const frame = document.getElementById('board-frame');
    if (!frame) return null;
    boardAnimLayer = document.createElement('div');
    boardAnimLayer.className = 'board-anim-layer';
    boardAnimLayer.setAttribute('aria-hidden', 'true');
    frame.appendChild(boardAnimLayer);
    return boardAnimLayer;
  }

  function cancelPieceAnimation() {
    if (activeMoveAnim) {
      if (activeMoveAnim.timerId !== null) {
        clearTimeout(activeMoveAnim.timerId);
      }
      if (activeMoveAnim.recoilTimerId) {
        clearTimeout(activeMoveAnim.recoilTimerId);
      }
      if (activeMoveAnim.flyEl && activeMoveAnim.flyEl.parentNode) {
        activeMoveAnim.flyEl.parentNode.removeChild(activeMoveAnim.flyEl);
      }
      activeMoveAnim = null;
    }
    if (landedClearTimerId !== null) {
      clearTimeout(landedClearTimerId);
      landedClearTimerId = null;
    }
    landedSquareKey = null;
  }

  function playLandingSoundForRecord(record) {
    const isCap = Boolean(record.captured);
    if (state.gameOver) {
      if (record.triggeredMine) AudioFX.playMineExplode();
      if (record.bunkerBreak) AudioFX.playBunkerBreak();
      if (record.teleportTo) AudioFX.playTeleport();
      if (record.collectedTreasure) AudioFX.playTreasure();
      AudioFX.playGameOver(state.winner === null, isCap);
    } else if (record.bunkerBreak) {
      AudioFX.playBunkerBreak();
      if (record.causedCheck) AudioFX.playCheck(false);
    } else if (record.triggeredMine) {
      AudioFX.playMineExplode();
      if (record.causedCheck) AudioFX.playCheck(false);
    } else if (record.teleportTo) {
      AudioFX.playTeleport();
      if (record.causedCheck) AudioFX.playCheck(isCap);
      else if (record.promotedTo) AudioFX.playPromote(isCap);
      else if (isCap) AudioFX.playCapture();
    } else if (record.causedCheck) {
      AudioFX.playCheck(isCap);
      if (record.collectedTreasure) AudioFX.playTreasure();
    } else if (record.promotedTo) {
      AudioFX.playPromote(isCap);
      if (record.collectedTreasure) AudioFX.playTreasure();
    } else if (isCap) {
      AudioFX.playCapture();
      if (record.collectedTreasure) AudioFX.playTreasure();
    } else {
      AudioFX.playMove();
      if (record.collectedTreasure) AudioFX.playTreasure();
    }
  }

  function triggerPortalWarpFlash(r, c) {
    const sqEl = el.chessBoard.querySelector(`.square[data-r="${r}"][data-c="${c}"]`);
    if (!sqEl) return;
    sqEl.classList.add('portal-warp-flash');
    setTimeout(() => {
      if (sqEl && sqEl.isConnected) sqEl.classList.remove('portal-warp-flash');
    }, 340);
  }

  function triggerBunkerBreakFlash(r, c) {
    const sqEl = el.chessBoard.querySelector(`.square[data-r="${r}"][data-c="${c}"]`);
    if (!sqEl) return;
    sqEl.classList.add('bunker-break-flash');
    setTimeout(() => {
      if (sqEl && sqEl.isConnected) sqEl.classList.remove('bunker-break-flash');
    }, 320);
  }

  function triggerMineBlastFlash(r, c) {
    const sqEl = el.chessBoard.querySelector(`.square[data-r="${r}"][data-c="${c}"]`);
    if (!sqEl) return;
    sqEl.classList.add('mine-blast-flash');
    setTimeout(() => {
      if (sqEl && sqEl.isConnected) sqEl.classList.remove('mine-blast-flash');
    }, 280);
  }

  function triggerTreasurePickupFlash(r, c) {
    const sqEl = el.chessBoard.querySelector(`.square[data-r="${r}"][data-c="${c}"]`);
    if (!sqEl) return;
    sqEl.classList.add('treasure-pickup-flash');
    setTimeout(() => {
      if (sqEl && sqEl.isConnected) sqEl.classList.remove('treasure-pickup-flash');
    }, 320);
  }

  function startPieceMoveAnimation(record) {
    const layer = ensureBoardAnimLayer();
    const fromSqEl = el.chessBoard.querySelector(`.square[data-r="${record.from.r}"][data-c="${record.from.c}"]`);
    const toSqEl = el.chessBoard.querySelector(`.square[data-r="${record.to.r}"][data-c="${record.to.c}"]`);

    if (record.bunkerBreak) {
      const bPos = record.bunkerPos || record.to;
      const bunkerSqEl = el.chessBoard.querySelector(`.square[data-r="${bPos.r}"][data-c="${bPos.c}"]`);

      const finishBunkerRecoil = () => {
        if (activeMoveAnim && activeMoveAnim.flyEl && activeMoveAnim.flyEl.parentNode) {
          activeMoveAnim.flyEl.parentNode.removeChild(activeMoveAnim.flyEl);
        }
        const alreadyImpacted = Boolean(activeMoveAnim && activeMoveAnim.bunkerImpacted);
        activeMoveAnim = null;
        if (!alreadyImpacted) {
          playLandingSoundForRecord(record);
        }
        landedSquareKey = `${record.from.r},${record.from.c}`;
        landedClearTimerId = setTimeout(() => {
          landedSquareKey = null;
          landedClearTimerId = null;
        }, 120);
        renderBoard();
        if (!alreadyImpacted) {
          triggerBunkerBreakFlash(bPos.r, bPos.c);
        }
        resetTurnTimer();
        maybeScheduleAiMove();
      };

      if (!layer || !fromSqEl || !bunkerSqEl) {
        finishBunkerRecoil();
        return;
      }

      const layerRect = layer.getBoundingClientRect();
      const fromRect = fromSqEl.getBoundingClientRect();
      const targetRect = bunkerSqEl.getBoundingClientRect();
      if (fromRect.width <= 0 || targetRect.width <= 0) {
        finishBunkerRecoil();
        return;
      }

      const startX = fromRect.left - layerRect.left;
      const startY = fromRect.top - layerRect.top;
      const hitX = startX + (targetRect.left - layerRect.left - startX) * 0.72;
      const hitY = startY + (targetRect.top - layerRect.top - startY) * 0.72;

      const pColor = Rules.getColor(record.piece);
      const pType = Rules.getType(record.piece);

      const flyEl = document.createElement('div');
      flyEl.className = 'flying-piece';
      flyEl.style.width = `${fromRect.width}px`;
      flyEl.style.height = `${fromRect.height}px`;
      flyEl.style.transform = `translate3d(${startX}px, ${startY}px, 0)`;

      const inner = document.createElement('span');
      inner.className = `flying-piece-inner piece ${pColor === 'w' ? 'white' : 'black'}`;
      inner.textContent = Config.PIECE_SYMBOLS[pType];
      flyEl.appendChild(inner);

      layer.appendChild(flyEl);
      void flyEl.offsetWidth;

      flyEl.classList.add('is-bunker-lunge');
      flyEl.style.transform = `translate3d(${hitX}px, ${hitY}px, 0)`;

      activeMoveAnim.flyEl = flyEl;
      activeMoveAnim.bunkerImpacted = false;
      activeMoveAnim.timerId = setTimeout(() => {
        if (!activeMoveAnim) return;
        activeMoveAnim.bunkerImpacted = true;
        playLandingSoundForRecord(record);
        renderBoard();
        triggerBunkerBreakFlash(bPos.r, bPos.c);

        flyEl.classList.remove('is-bunker-lunge');
        flyEl.classList.add('is-bunker-recoil');
        flyEl.style.transform = `translate3d(${startX}px, ${startY}px, 0)`;

        activeMoveAnim.recoilTimerId = setTimeout(finishBunkerRecoil, 115);
      }, 95);
      return;
    }

    const completeLanding = () => {
      if (activeMoveAnim && activeMoveAnim.flyEl && activeMoveAnim.flyEl.parentNode) {
        activeMoveAnim.flyEl.parentNode.removeChild(activeMoveAnim.flyEl);
      }
      activeMoveAnim = null;

      // 落地瞬間同步觸發對應的木盤／傳送門音效
      playLandingSoundForRecord(record);

      const dest = record.teleportTo || record.to;
      if (!record.triggeredMine) {
        landedSquareKey = `${dest.r},${dest.c}`;
        landedClearTimerId = setTimeout(() => {
          landedSquareKey = null;
          landedClearTimerId = null;
        }, 120);
      }

      renderBoard();
      if (record.triggeredMine) {
        triggerMineBlastFlash(record.to.r, record.to.c);
      } else if (record.teleportTo) {
        triggerPortalWarpFlash(record.to.r, record.to.c);
        triggerPortalWarpFlash(record.teleportTo.r, record.teleportTo.c);
      } else if (record.collectedTreasure) {
        triggerTreasurePickupFlash(record.to.r, record.to.c);
      }
      resetTurnTimer();
      maybeScheduleAiMove();
    };

    if (!layer || !fromSqEl || !toSqEl) {
      completeLanding();
      return;
    }

    const layerRect = layer.getBoundingClientRect();
    const fromRect = fromSqEl.getBoundingClientRect();
    const toRect = toSqEl.getBoundingClientRect();
    if (fromRect.width <= 0 || toRect.width <= 0) {
      completeLanding();
      return;
    }

    const startX = fromRect.left - layerRect.left;
    const startY = fromRect.top - layerRect.top;
    const endX = toRect.left - layerRect.left;
    const endY = toRect.top - layerRect.top;

    const pColor = Rules.getColor(record.piece);
    const pType = Rules.getType(record.piece);
    const isKnight = pType === 'N';

    const flyEl = document.createElement('div');
    flyEl.className = 'flying-piece';
    flyEl.style.width = `${fromRect.width}px`;
    flyEl.style.height = `${fromRect.height}px`;
    flyEl.style.transform = `translate3d(${startX}px, ${startY}px, 0)`;

    const inner = document.createElement('span');
    inner.className = `flying-piece-inner piece ${pColor === 'w' ? 'white' : 'black'}`;
    inner.textContent = Config.PIECE_SYMBOLS[pType];
    flyEl.appendChild(inner);

    layer.appendChild(flyEl);

    // 強制瀏覽器提交起點座標，下一繪製幀立即套用 195ms 減速滑動／騎士拋物線跳躍
    void flyEl.offsetWidth;
    flyEl.classList.add(isKnight ? 'is-knight' : 'is-slide');
    flyEl.style.transform = `translate3d(${endX}px, ${endY}px, 0)`;

    activeMoveAnim.flyEl = flyEl;
    activeMoveAnim.timerId = setTimeout(completeLanding, MOVE_ANIM_DURATION_MS);
  }

  function setMidFeedback(text, type = '') {
    midgameFeedback = text;
    midgameFeedbackType = type;
  }

  // ==========================================================================
  // 骰子組軍流程控制（開始 -> 搖骰 -> 購棋 -> 左下佈陣 -> 揭曉開戰）
  // ==========================================================================

  function startNewMatch() {
    cancelPendingAi();
    cancelDraftTimers();
    cancelPieceAnimation();
    closeMobileSheet();
    closeMobileMenuModal();
    closeTerrainModal();
    closePromotionModal();
    clearSelection();
    clearAirdropMode();
    setMidFeedback('');
    lastEvalCp = 0;
    lastAiStatText = 'AI 上步：-';

    if (variant === 'standard') {
      boardSize = 8;
      applyBoardDimensionCss(8);
      draft.phase = 'idle';
      draft.terrain = Rules.createEmptyTerrain(8);
      draft.completed = { w: null, b: null };
      draft.battleSummaryVisible = false;
      el.draftModal.classList.add('hidden');
      el.curtainModal.classList.add('hidden');
      state = Rules.createInitialState();
      resetTurnTimer();
      renderAll();
      requestAnimationFrame(updateBoardSize);
      maybeScheduleAiMove();
      return;
    }

    // [M2] 進入骰子組軍變體：依目前尺寸與自訂地形設定生成中立地形
    applyBoardDimensionCss(boardSize);
    draft.terrain = Draft.generateScatteredTerrain(Object.assign({}, terrainSettings, { boardSize }));
    state = Rules.createStateFromBoard(Rules.createEmptyBoard(boardSize), 'w', null, 0, 1, draft.terrain);
    // 清空結束判定（空盤面純粹作為組軍背景）
    state.gameOver = false;
    state.winner = null;
    state.endReason = null;

    draft.completed = { w: null, b: null };
    draft.battleSummaryVisible = false;

    // [M1 公開點數規則]
    //   - PvP：白方先組軍，白方完成後公開白方點數給黑方
    //   - PvE 執黑：白方(AI)天然先組軍並公開白方點數，再輪到黑方玩家搖骰組軍
    //   - PvE 執白：白方玩家先組軍，完成後黑方(AI)組軍並即時公開雙方點數
    if (isAiMode() && playerSide === 'b') {
      draft.completed.w = Draft.buildAiFullDraft('w', getAiLevel(), draft.terrain, null, getActiveBudget());
      beginDraftForColor('b');
      return;
    }

    const firstColor = isAiMode() ? playerSide : 'w';
    beginDraftForColor(firstColor);
  }

  function beginDraftForColor(color) {
    cancelDraftTimers();
    draft.phase = 'roll';
    draft.activeColor = color;
    draft.rolls = [];
    draft.rawTotal = 0;
    draft.totalPts = 0;
    draft.busted = false;
    draft.isRollingAnim = false;
    draft.cart = { P: 0, N: 0, B: 0, R: 0, Q: 0 };
    draft.hand = { K: 1, Q: 0, R: 0, B: 0, N: 0, P: 0 };
    draft.selectedPlaceType = 'K';
    draft.workingBoard = Rules.createEmptyBoard(boardSize);

    el.curtainModal.classList.add('hidden');
    el.draftModal.classList.remove('hidden');

    const die = ensureDraft3dDie();
    die.slot.classList.remove('is-rolling', 'is-bust');
    die.cube.classList.add('no-transition');
    die.rx = -18;
    die.ry = 24;
    die.cube.style.transform = 'rotateX(-18deg) rotateY(24deg)';
    void die.cube.offsetWidth;
    die.cube.classList.remove('no-transition');
    el.draftDiceCaption.textContent = '按下「擲第 1 顆骰子」開始擲骰';

    resetTurnTimer();
    renderAll();
  }

  function rollGreedyNextDie() {
    if (draft.isRollingAnim || draft.phase !== 'roll') return;
    draft.isRollingAnim = true;

    const realVal = Draft.rollOneDie();
    const die = ensureDraft3dDie();
    AudioFX.playDiceRoll();
    renderDraftModal();
    el.draftDiceCaption.textContent = `第 ${draft.rolls.length + 1} 顆翻滾中...`;
    animate3dDieRoll(die, realVal);

    rollChainTimeoutId = setTimeout(() => {
      rollChainTimeoutId = null;
      die.slot.classList.remove('is-rolling');

      draft.rolls.push(realVal);
      draft.rawTotal += realVal;
      draft.isRollingAnim = false;

      const { maxTotal, bustLock } = getActiveBudget();
      if (draft.rawTotal > maxTotal) {
        draft.busted = true;
        draft.totalPts = bustLock;
        draft.phase = 'shop';
        die.slot.classList.add('is-bust');
        el.draftDiceCaption.textContent = `擲出 ${realVal} 點 → 累計 ${draft.rawTotal} 分爆牌鎖定 ${bustLock} 分！`;
        AudioFX.playBust();
      } else if (draft.rawTotal === maxTotal) {
        draft.totalPts = maxTotal;
        draft.phase = 'shop';
        el.draftDiceCaption.textContent = `擲出 ${realVal} 點 → 完美 ${maxTotal} 分！`;
        AudioFX.playPromote();
      } else {
        draft.totalPts = draft.rawTotal;
        el.draftDiceCaption.textContent = `第 ${draft.rolls.length} 顆擲出 ${realVal} 點（目前累計 ${draft.rawTotal} 分）`;
      }

      renderAll();
    }, DICE_ROLL_ANIM_MS);
  }

  function handleStopRolling() {
    if (draft.isRollingAnim || draft.phase !== 'roll' || draft.rolls.length === 0) return;
    draft.totalPts = draft.rawTotal;
    draft.phase = 'shop';
    AudioFX.playPromote();
    renderAll();
  }

  function getRemainingPoints() {
    return draft.totalPts - Draft.calcCartSpent(draft.cart);
  }

  function adjustShopQty(type, delta) {
    const item = Config.SHOP_ITEMS.find((it) => it.type === type);
    if (!item) return;
    const cur = draft.cart[type] || 0;
    if (delta > 0) {
      if (getRemainingPoints() < item.cost) return;
      draft.cart[type] = cur + 1;
      AudioFX.playBuy();
    } else if (delta < 0) {
      if (cur <= 0) return;
      draft.cart[type] = cur - 1;
      AudioFX.playMove();
    }
    renderDraftModal();
    renderMetrics();
  }

  function handleShopRandomFill() {
    draft.cart = Draft.generateAiCart(draft.totalPts, 2);
    AudioFX.playBuy();
    renderDraftModal();
    renderMetrics();
  }

  function handleShopClear() {
    draft.cart = { P: 0, N: 0, B: 0, R: 0, Q: 0 };
    AudioFX.playMove();
    renderDraftModal();
    renderMetrics();
  }

  function resetHandFromCart() {
    draft.hand = {
      K: 1,
      Q: draft.cart.Q || 0,
      R: draft.cart.R || 0,
      B: draft.cart.B || 0,
      N: draft.cart.N || 0,
      P: draft.cart.P || 0,
    };
    draft.workingBoard = Rules.createEmptyBoard(boardSize);
    draft.selectedPlaceType = 'K';
  }

  function getTotalRemainingInHand() {
    return Object.values(draft.hand).reduce((a, b) => a + b, 0);
  }

  function selectFirstAvailableInHand() {
    const order = ['K', 'Q', 'R', 'B', 'N', 'P'];
    for (let i = 0; i < order.length; i++) {
      if ((draft.hand[order[i]] || 0) > 0) {
        draft.selectedPlaceType = order[i];
        return;
      }
    }
    draft.selectedPlaceType = null;
  }

  /**
   * 從商店縮小並停靠至左側棋盤正下方進入佈陣
   */
  function enterPlacementPhase() {
    resetHandFromCart();
    draft.phase = 'place';
    closeMobileSheet();
    el.draftModal.classList.add('hidden');
    AudioFX.playMove();
    renderAll();
  }

  function returnToShopFromPlacement() {
    if (draft.phase !== 'place') return;
    draft.workingBoard = Rules.createEmptyBoard(boardSize);
    draft.phase = 'shop';
    el.draftModal.classList.remove('hidden');
    AudioFX.playMove();
    renderAll();
  }

  function handleDockAutoPlace() {
    if (draft.phase !== 'place') return;
    const remainingList = [];
    const order = ['K', 'Q', 'R', 'B', 'N', 'P'];
    for (let i = 0; i < order.length; i++) {
      const t = order[i];
      for (let k = 0; k < (draft.hand[t] || 0); k++) {
        remainingList.push(t);
      }
      draft.hand[t] = 0;
    }
    Draft.placePiecesRandomly(draft.workingBoard, remainingList, draft.activeColor, draft.terrain);
    draft.selectedPlaceType = null;
    AudioFX.playPlace();
    renderAll();
  }

  function handleDockClear() {
    if (draft.phase !== 'place') return;
    resetHandFromCart();
    AudioFX.playMove();
    renderAll();
  }

  /**
   * 佈陣階段點擊棋盤：空格放置目前選中棋子；點擊己方已放棋子則收回手中並選取
   */
  function handlePlacementSquareClick(r, c) {
    if (draft.phase !== 'place') return;
    if (!Draft.isOwnHalfRow(r, draft.activeColor, boardSize)) return;
    // [M2] 不可將棋子擺放在山丘或地雷格上
    if (draft.terrain && draft.terrain[r][c]) return;

    const existing = draft.workingBoard[r][c];
    if (existing) {
      const type = Rules.getType(existing);
      draft.workingBoard[r][c] = null;
      draft.hand[type] = (draft.hand[type] || 0) + 1;
      draft.selectedPlaceType = type;
      AudioFX.playMove();
      renderBoard();
      renderDraftDock();
      return;
    }

    const type = draft.selectedPlaceType;
    if (!type || (draft.hand[type] || 0) <= 0) {
      selectFirstAvailableInHand();
      if (!draft.selectedPlaceType) return;
    }

    const placeType = draft.selectedPlaceType;
    draft.workingBoard[r][c] = draft.activeColor + placeType;
    draft.hand[placeType]--;
    AudioFX.playPlace();

    if (draft.hand[placeType] <= 0) {
      selectFirstAvailableInHand();
    }

    renderBoard();
    renderDraftDock();
  }

  /**
   * 完成當前陣營的佈陣（PvE 立即觸發 AI 擲骰揭曉；PvP 進入防偷看遮罩換黑方）
   */
  function handleConfirmPlacement() {
    if (draft.phase !== 'place' || getTotalRemainingInHand() > 0) return;

    const finishedColor = draft.activeColor;
    const spent = Draft.calcCartSpent(draft.cart);
    draft.completed[finishedColor] = {
      rolls: draft.rolls.slice(),
      rawTotal: draft.rawTotal,
      total: draft.totalPts,
      busted: draft.busted,
      cart: Object.assign({}, draft.cart),
      spent,
      leftover: Math.max(0, draft.totalPts - spent),
      board: Rules.cloneBoard(draft.workingBoard),
    };

    if (isAiMode()) {
      // [M5] AI 依難度進行貪婪骰（Lv.3 會參考先手玩家已公開的點數微調停手門檻）、配兵與佈陣
      const aiColor = Rules.oppositeColor(finishedColor);
      if (!draft.completed[aiColor]) {
        const oppPublicPts = draft.completed[finishedColor] ? draft.completed[finishedColor].total : null;
        draft.completed[aiColor] = Draft.buildAiFullDraft(aiColor, getAiLevel(), draft.terrain, oppPublicPts, getActiveBudget());
      }
      finalizeDraftAndStartBattle();
      return;
    }

    // PvP 雙人本機盲擺流程
    if (finishedColor === 'w') {
      draft.phase = 'curtain';
      draft.workingBoard = Rules.createEmptyBoard(boardSize);
      el.curtainTitle.textContent = '白方已完成盲擺佈陣';
      el.curtainDesc.textContent =
        '白方陣型已暫時隱藏。請將操作權交給黑方玩家，確認白方已移開視線後點擊下方按鈕開始黑方搖骰組軍。';
      el.btnCurtainContinue.textContent = '我是黑方，開始搖骰組軍 →';
      el.curtainModal.classList.remove('hidden');
      AudioFX.playMove();
      renderAll();
    } else {
      finalizeDraftAndStartBattle();
    }
  }

  function finalizeDraftAndStartBattle() {
    const mergedBoard = Draft.mergeDraftBoards(
      draft.completed.w.board,
      draft.completed.b.board
    );

    draft.phase = 'idle';
    draft.battleSummaryVisible = true;
    el.draftModal.classList.add('hidden');
    el.curtainModal.classList.add('hidden');

    const dw = draft.completed.w;
    const db = draft.completed.b;
    state = Rules.createStateFromBoard(mergedBoard, 'w', null, 0, 1, draft.terrain, {
      economyEnabled: true,
      ...lossOptions(),
      wallet: {
        w: dw.leftover || 0,
        b: db.leftover || 0,
      },
      compDice: { w: 0, b: 0 },
      warLoss: { w: 0, b: 0 },
      economyLedger: {
        openingRolls: { w: dw.rolls, b: db.rolls },
        openingRawTotal: { w: dw.rawTotal, b: db.rawTotal },
        openingBudget: { w: dw.total, b: db.total },
        openingBusted: { w: dw.busted, b: db.busted },
        openingSpent: { w: dw.spent, b: db.spent },
        openingLeftover: { w: dw.leftover, b: db.leftover },
      },
    });
    clearAirdropMode();
    setMidFeedback(`${battleRuleText()}。移子前可擲補償骰或空降增援`);
    lastEvalCp = evaluateCurrentStateCp();
    if (isAiMode()) {
      const aiColor = Rules.oppositeColor(playerSide);
      const aiPolicy = draft.completed[aiColor] && draft.completed[aiColor].policyNote;
      lastAiStatText = aiPolicy ? `${aiPolicy}｜公開開戰` : '公開開戰！白方先手';
    } else {
      lastAiStatText = '雙人公開開戰！白方先手';
    }

    const idleDie = [1];
    idleDie._idle = true;
    setMidDiceArenaCubes(idleDie, false);
    el.midDiceCaption.textContent = '每死 1 棋 +1 骰';

    AudioFX.playReveal();
    resetTurnTimer();
    renderAll();
    maybeScheduleAiMove();
  }

  // ==========================================================================
  // 正式對弈落子、AI 排程與彈窗控制
  // ==========================================================================

  // ==========================================================================
  // [M3] 盤中自由行動：補償骰與空降增援（移子前不結束回合）
  // ==========================================================================

  /**
   * [M3 調整] 計算單方含補償骰的潛在爆發軍費（每顆 1d6，1～6 分、不爆牌）
   */
  function calcBurstBudget(wallet, compDice) {
    const w = Math.max(0, wallet || 0);
    const d = Math.max(0, compDice || 0);
    return {
      min: w + d,
      max: w + d * Config.DICE_SIDES,
      avg: w + d * ((Config.DICE_SIDES + 1) / 2),
    };
  }

  function handleCompDiceRoll() {
    if (isInDraft() || state.gameOver || isAiThinking || isCompRollingAnim || !isHumanTurn() || !state.economyEnabled) return;
    const color = state.turn;
    if ((state.compDice[color] || 0) <= 0) return;

    clearAirdropMode();
    isCompRollingAnim = true;
    const rolled = Draft.rollOneDie();
    AudioFX.playDiceRoll();
    el.midDiceCaption.textContent = '翻滾中...';
    renderDraftDock();
    setMidDiceArenaCubes([rolled], true);

    compRollTimerId = setTimeout(() => {
      compRollTimerId = null;
      isCompRollingAnim = false;
      for (let i = 0; i < midDice3dList.length; i++) {
        midDice3dList[i].slot.classList.remove('is-rolling');
      }

      const act = Rules.applyCompDiceRoll(state, color, rolled);
      if (!act) {
        renderAll();
        return;
      }

      const sideName = color === 'w' ? '白方' : '黑方';
      const leftDice = state.compDice[color] || 0;
      const leftNote = leftDice > 0 ? `，尚餘 ${leftDice} 顆` : '';
      el.midDiceCaption.textContent = `擲出 +${rolled} 分`;
      setMidFeedback(
        `🎲 ${sideName}擲出補償骰 ${Config.DICE_FACES[rolled]} +${rolled} 分（不爆牌）→ 錢包 ${state.wallet[color]} 分${leftNote}`,
        'highlight'
      );
      if (state.gameOver) {
        AudioFX.playGameOver(state.winner === null);
      }
      renderAll();
    }, DICE_ROLL_ANIM_MS);
  }

  function handleCompDiceRollAll() {
    if (isInDraft() || state.gameOver || isAiThinking || isCompRollingAnim || !isHumanTurn() || !state.economyEnabled) return;
    const color = state.turn;
    const count = state.compDice[color] || 0;
    if (count <= 0) return;

    clearAirdropMode();
    isCompRollingAnim = true;
    const preRolled = [];
    for (let i = 0; i < count; i++) {
      preRolled.push(Draft.rollOneDie());
    }

    AudioFX.playDiceRoll();
    el.midDiceCaption.textContent = `連擲 ${count} 顆翻滾中...`;
    renderDraftDock();
    setMidDiceArenaCubes(preRolled, true);

    compRollTimerId = setTimeout(() => {
      compRollTimerId = null;
      isCompRollingAnim = false;
      for (let i = 0; i < midDice3dList.length; i++) {
        midDice3dList[i].slot.classList.remove('is-rolling');
      }

      const appliedList = [];
      for (let i = 0; i < preRolled.length && !state.gameOver; i++) {
        const act = Rules.applyCompDiceRoll(state, color, preRolled[i]);
        if (!act) break;
        appliedList.push(preRolled[i]);
      }
      if (appliedList.length === 0) {
        renderAll();
        return;
      }

      const totalGain = appliedList.reduce((a, b) => a + b, 0);
      const faces = appliedList.map((v) => `${Config.DICE_FACES[v]}${v}`).join('+');
      const sideName = color === 'w' ? '白方' : '黑方';
      el.midDiceCaption.textContent = `連擲共 +${totalGain} 分`;
      setMidFeedback(
        `⚡ ${sideName}連擲 ${appliedList.length} 顆補償骰 [${faces}] = +${totalGain} 分 → 錢包 ${state.wallet[color]} 分`,
        'highlight'
      );
      if (state.gameOver) {
        AudioFX.playGameOver(state.winner === null);
      }
      renderAll();
    }, DICE_ROLL_ANIM_MS);
  }

  function handleSelectAirdropType(type) {
    if (isInDraft() || state.gameOver || isAiThinking || isCompRollingAnim || !isHumanTurn() || !state.economyEnabled) return;
    if (airdropType === type) {
      clearAirdropMode();
      setMidFeedback('已取消空降選格');
      renderBoard();
      renderDraftDock();
      return;
    }

    const item = Config.SHOP_ITEMS.find((it) => it.type === type);
    if (!item || (state.wallet[state.turn] || 0) < item.cost) return;

    const empties = Rules.getValidAirdropSquares(state.board, state.turn, state.terrain);
    if (empties.length === 0) {
      setMidFeedback('己方半場已無可用空格可空降！', 'alert');
      renderDraftDock();
      return;
    }

    clearSelection();
    airdropType = type;
    AudioFX.playBuy();
    const halfText = getHalfRangeLabel(state.turn, state.boardSize || boardSize);
    setMidFeedback(`🪂 請點選${halfText}亮綠空格空降【${item.label}】(-${item.cost} 分)，不可壓在特殊地形／棋子上`, 'highlight');
    // 手機版選好空降棋種後自動收起行動分頁，讓玩家直接點擊棋盤空降
    if (isMobileViewport() && activeMobileSheet === 'action') {
      closeMobileSheet();
    }
    renderBoard();
    renderDraftDock();
  }

  function handleAirdropSquareClick(r, c) {
    if (!airdropType || !isHumanTurn() || state.gameOver || !state.economyEnabled) return;
    const color = state.turn;
    if (!Rules.isValidAirdropSquare(state.board, r, c, color, state.terrain)) {
      const curSize = state.boardSize || boardSize;
      if (!Rules.isOwnHalfRow(r, color, curSize)) {
        const halfLabel = getHalfRangeLabel(color, curSize);
        setMidFeedback(`⛔ 不可越線！新棋僅能空降在己方半場（${halfLabel}）空格`, 'alert');
      } else if (state.terrain && state.terrain[r][c]) {
        const tVal = state.terrain[r][c];
        const tName = tVal === Config.TERRAIN_HILL
          ? '山丘'
          : (tVal === Config.TERRAIN_TREASURE
              ? '寶藏'
              : (tVal === Config.TERRAIN_BUNKER
                  ? '碉堡'
                  : (tVal === Config.TERRAIN_PORTAL ? '傳送門' : '地雷')));
        setMidFeedback(`⛔ 該格為【${tName}】，不可空降棋子，請另選空格`, 'alert');
      } else if (state.board[r][c]) {
        setMidFeedback('⛔ 該格已有棋子，請選擇己方半場空格', 'alert');
      }
      renderDraftDock();
      return;
    }

    const act = Rules.applyAirdrop(state, color, airdropType, r, c);
    if (!act) return;

    clearAirdropMode();
    AudioFX.playAirdrop();
    lastEvalCp = evaluateCurrentStateCp();
    const sideName = color === 'w' ? '白方' : '黑方';
    setMidFeedback(`🪂 ${sideName}空降 ${act.notation} (-${act.cost} 分)！請移動棋子結束回合，或繼續增援`, 'highlight');
    renderAll();
  }

  function handleConcedeRescue() {
    if (isInDraft() || !state.rescueRequired || !isHumanTurn()) return;
    cancelPieceAnimation();
    clearAirdropMode();
    clearSelection();
    Rules.concedeRescue(state);
    AudioFX.playGameOver(state.winner === null);
    setMidFeedback('已放棄空降救援，對局結束', 'alert');
    renderAll();
  }

  function executeMoveAndReact(move, thinkMs, evalOverride) {
    cancelPieceAnimation();
    const record = Rules.applyMove(state, move, thinkMs);
    clearSelection();
    clearAirdropMode();

    // 組合本步事件回饋（戰損累計／接近 20 警告／陣亡補償骰／雙勝終局）
    const fbParts = [];
    let fbType = 'highlight';
    const limit = state.warLossLimit || Config.WAR_LOSS_LIMIT;

    if (state.attritionEnabled && record.warLossAdded) {
      const lossNotes = [];
      if (record.warLossAdded.w > 0) lossNotes.push(`白方戰損 +${record.warLossAdded.w}（${state.warLoss.w}/${limit}）`);
      if (record.warLossAdded.b > 0) lossNotes.push(`黑方戰損 +${record.warLossAdded.b}（${state.warLoss.b}/${limit}）`);
      if (lossNotes.length > 0) fbParts.push(`⚔ ${lossNotes.join('、')}`);
    }
    const curSize = state.boardSize || boardSize;
    if (record.bunkerBreak) {
      const bPos = record.bunkerPos || record.to;
      const bSq = Rules.toAlgebraic(bPos.r, bPos.c, curSize);
      fbParts.push(`🛡💥 擊碎 ${bSq} 碉堡！攻擊方退回原格，守方存活`);
    }
    if (record.teleportTo) {
      const entrySq = Rules.toAlgebraic(record.to.r, record.to.c, curSize);
      const exitSq = Rules.toAlgebraic(record.teleportTo.r, record.teleportTo.c, curSize);
      fbParts.push(`🌀 經 ${entrySq} 傳送至 ${exitSq}`);
    }
    if (record.collectedTreasure) {
      fbParts.push('💎 拾取寶藏，獲得 +1 補償骰');
    }
    if (state.economyEnabled && record.compDiceAwarded) {
      const treasureSelfW = record.collectedTreasure && record.prevTurn === 'w' ? 1 : 0;
      const treasureSelfB = record.collectedTreasure && record.prevTurn === 'b' ? 1 : 0;
      const lossDiceW = Math.max(0, (record.compDiceAwarded.w || 0) - treasureSelfW);
      const lossDiceB = Math.max(0, (record.compDiceAwarded.b || 0) - treasureSelfB);
      const diceNotes = [];
      if (lossDiceW > 0) diceNotes.push(`白方 +${lossDiceW} 補償骰`);
      if (lossDiceB > 0) diceNotes.push(`黑方 +${lossDiceB} 補償骰`);
      if (diceNotes.length > 0) fbParts.push(`🎲 ${diceNotes.join('、')}`);
    }

    const defection = record.defection;
    if (defection) {
      const loser = defection.from[0] === 'w' ? '白方' : '黑方';
      const gainer = defection.to[0] === 'w' ? '白方' : '黑方';
      const sq = Rules.toAlgebraic(defection.r, defection.c, curSize);
      const upgraded = defection.from[1] !== defection.to[1] ? `（底線改編為${Config.PIECE_LABELS[defection.to[1]]}）` : '';
      fbParts.push(`🗡 ${loser}${Config.PIECE_LABELS[defection.from[1]]} ${sq} 倒戈 → ${gainer}${upgraded}`);
      fbType = 'alert';
    }

    if (state.endReason === 'king-captured') {
      const winName = state.winner === 'w' ? '白方' : '黑方';
      setMidFeedback(`👑 ${winName}吃掉敵王直接獲勝！`, 'highlight');
    } else if (fbParts.length > 0) {
      if (
        state.attritionEnabled &&
        (isDangerLoss(state.warLoss.w || 0, limit) || isDangerLoss(state.warLoss.b || 0, limit))
      ) {
        fbType = 'alert';
      }
      setMidFeedback(fbParts.join('｜'), fbType);
    }

    if (typeof evalOverride === 'number') {
      lastEvalCp = evalOverride;
    } else {
      lastEvalCp = evaluateCurrentStateCp();
    }

    // 先標記進行中的滑動／跳躍動畫，renderAll() 會暫時隱藏落地格新棋並保留被吃棋子／地雷至落地瞬間
    activeMoveAnim = { record, timerId: null, flyEl: null };
    if (record.defection) AudioFX.playBust();
    resetTurnTimer();
    renderAll();
    startPieceMoveAnimation(record);
  }

  function maybeScheduleAiMove() {
    cancelPendingAi();
    if (isInDraft() || state.gameOver || !isAiMode()) return;
    if (state.turn === playerSide) return;

    isAiThinking = true;
    turnLastTick = null;
    renderStatus();

    aiTimerId = setTimeout(() => {
      aiTimerId = null;
      const level = getAiLevel();
      const aiColor = state.turn;

      // [M3/M4] AI 移子前執行補償骰與半場空降增援決策（公開棋盤）
      const preEco = AI.performAiPreMoveEconomy(state, aiColor, level, Draft.rollOneDie);
      if (preEco.rolls.length > 0) {
        AudioFX.playDiceRoll();
        setMidDiceArenaCubes(preEco.rolls, true);
        const aiGain = preEco.rolls.reduce((a, b) => a + b, 0);
        el.midDiceCaption.textContent = `AI 擲出 +${aiGain} 分`;
      }
      if (preEco.drops.length > 0) AudioFX.playAirdrop();

      if (state.gameOver) {
        isAiThinking = false;
        AudioFX.playGameOver(state.winner === null);
        renderAll();
        return;
      }

      const timeLimitMs = AI.getTimeLimitForSize(state.boardSize || boardSize);
      const result = AI.computeBestMove(
        state.board,
        state.turn,
        state.enPassantTarget,
        level,
        timeLimitMs,
        state.terrain,
        state.allowOpeningKingCapture,
        {
          enabled: state.attritionEnabled,
          limit: state.warLossLimit,
          w: state.warLoss.w,
          b: state.warLoss.b,
        }
      );
      isAiThinking = false;

      const ecoNotes = [];
      if (preEco.rolls.length > 0) {
        ecoNotes.push(`🎲+${preEco.rolls.join('+')}`);
      }
      if (preEco.drops.length > 0) {
        ecoNotes.push(`🪂${preEco.drops.map((d) => d.notation).join(',')}`);
      }
      const tagParts = [];
      if (preEco.decisionTag) tagParts.push(preEco.decisionTag);
      if (result.intentTag && result.intentTag !== preEco.decisionTag) tagParts.push(result.intentTag);
      const tagStr = tagParts.length > 0 ? ` [${tagParts.join('·')}]` : '';
      const ecoPrefix = ecoNotes.length > 0 ? `${ecoNotes.join(' ')}｜` : '';
      const limitTag = result.timedOut ? ` (${Math.round(timeLimitMs / 1000)}s保護)` : '';
      lastAiStatText = `${ecoPrefix}${result.elapsedMs}ms · d${result.reachedDepth}${tagStr}${limitTag}`;

      if (ecoNotes.length > 0 || preEco.decisionTag) {
        const fbDetail = ecoNotes.length > 0 ? ecoNotes.join(' · ') : preEco.decisionTag;
        setMidFeedback(`🤖 AI (Lv.${level})：${fbDetail}${preEco.decisionTag && ecoNotes.length > 0 ? `（${preEco.decisionTag}）` : ''}`, 'highlight');
      }

      if (result.move) {
        executeMoveAndReact(result.move, result.elapsedMs, result.score);
      } else {
        renderAll();
      }
    }, 60);
  }

  function openPromotionModal(candidateMoves) {
    pendingPromotionMoves = candidateMoves;
    const colorClass = state.turn === 'w' ? 'white' : 'black';

    el.promoChoices.innerHTML = '';
    for (let i = 0; i < Config.PROMOTION_TYPES.length; i++) {
      const item = Config.PROMOTION_TYPES[i];
      const matched = candidateMoves.find((m) => m.promotedTo === state.turn + item.type);
      if (!matched) continue;

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'promo-btn';
      btn.innerHTML = `
        <span class="promo-symbol ${colorClass}">${Config.PIECE_SYMBOLS[item.type]}</span>
        <span class="promo-name">${item.label}</span>
      `;
      btn.addEventListener('click', () => {
        syncTurnTimer();
        const usedMs = turnElapsedMs;
        closePromotionModal();
        executeMoveAndReact(matched, usedMs, null);
      });
      el.promoChoices.appendChild(btn);
    }

    el.promoModal.classList.remove('hidden');
  }

  function closePromotionModal() {
    pendingPromotionMoves = null;
    el.promoModal.classList.add('hidden');
  }

  function handleSquareClick(r, c) {
    if (draft.phase === 'place') {
      handlePlacementSquareClick(r, c);
      return;
    }
    if (isInDraft() || state.gameOver || isAiThinking || isCompRollingAnim || !isHumanTurn() || pendingPromotionMoves) return;

    // [M3] 空降選格模式：點擊合法己方半場空格直接空降（不結束回合）
    if (airdropType) {
      handleAirdropSquareClick(r, c);
      return;
    }

    if (selectedSq) {
      const matchingMoves = legalMovesForSelected.filter((m) => m.to.r === r && m.to.c === c);
      if (matchingMoves.length === 1) {
        syncTurnTimer();
        executeMoveAndReact(matchingMoves[0], turnElapsedMs, null);
        return;
      }
      if (matchingMoves.length > 1) {
        openPromotionModal(matchingMoves);
        return;
      }
    }

    if (selectedSq && selectedSq.r === r && selectedSq.c === c) {
      clearSelection();
      renderBoard();
      return;
    }

    const clickedPiece = state.board[r][c];
    if (clickedPiece && Rules.getColor(clickedPiece) === state.turn) {
      selectedSq = { r, c };
      legalMovesForSelected = Rules.getLegalMovesForSquare(
        state.board,
        r,
        c,
        state.enPassantTarget,
        state.terrain,
        state.allowOpeningKingCapture
      );
      renderBoard();
      return;
    }

    if (selectedSq) {
      clearSelection();
      renderBoard();
    }
  }

  // --- 頂部控制按鈕 ---------------------------------------------------------

  /**
   * 開局未擲出第 1 顆骰子前，於右側對局設定區調整選項時即時重繪背景棋盤、地形與先手 AI 點數（不關閉開局彈窗）
   */
  function refreshPreRollPreview() {
    applyBoardDimensionCss(boardSize);
    draft.terrain = Draft.generateScatteredTerrain(Object.assign({}, terrainSettings, { boardSize }));
    draft.workingBoard = Rules.createEmptyBoard(boardSize);
    state = Rules.createStateFromBoard(Rules.createEmptyBoard(boardSize), 'w', null, 0, 1, draft.terrain);
    state.gameOver = false;
    state.winner = null;
    state.endReason = null;

    if (isAiMode() && playerSide === 'b') {
      draft.completed = {
        w: Draft.buildAiFullDraft('w', getAiLevel(), draft.terrain, null, getActiveBudget()),
        b: null,
      };
      draft.activeColor = 'b';
    } else {
      draft.completed = { w: null, b: null };
      draft.activeColor = isAiMode() ? playerSide : 'w';
    }
    renderAll();
    requestAnimationFrame(updateBoardSize);
  }

  function handleVariantChange(newVariant) {
    variant = newVariant;
    if (variant === 'standard') {
      boardSize = 8;
    }
    startNewMatch();
  }

  function handleBoardSizeChange(value, fromPreRollSetup = false) {
    const parsed = parseInt(value, 10);
    if (!Config.BOARD_SIZE_OPTIONS.includes(parsed)) return;
    if (variant !== 'draft') {
      boardSize = 8;
      syncMobileMenuControls();
      return;
    }
    boardSize = parsed;
    if (fromPreRollSetup && canShowDraftSetup()) {
      refreshPreRollPreview();
      return;
    }
    startNewMatch();
  }

  function handleBudgetChange(value, fromPreRollSetup = false) {
    const key = String(value);
    if (!Config.DICE_BUDGET_PRESETS || !Config.DICE_BUDGET_PRESETS[key]) return;
    budgetKey = key;
    if (fromPreRollSetup && canShowDraftSetup()) {
      refreshPreRollPreview();
      return;
    }
    startNewMatch();
  }

  /** 切換戰損上限會重開一局（開局未擲骰前直接就地套用） */
  function handleLimitChange(value, fromPreRollSetup = false) {
    lossLimitSetting = parseInt(value, 10) || 0;
    if (fromPreRollSetup && canShowDraftSetup()) {
      renderAll();
      return;
    }
    startNewMatch();
  }

  function handleModeChange(newMode, fromPreRollSetup = false) {
    const wasPvp = !isAiMode();
    mode = newMode;
    const nowPvp = !isAiMode();

    if (fromPreRollSetup && canShowDraftSetup()) {
      refreshPreRollPreview();
      return;
    }

    // 若組軍到一半切換 PvP <-> AI，重新啟動該玩法以確保盲擺流程乾淨
    if (isInDraft() && wasPvp !== nowPvp) {
      startNewMatch();
      return;
    }

    cancelPendingAi();
    cancelCompDiceAnim();
    cancelPieceAnimation();
    closePromotionModal();
    clearSelection();
    clearAirdropMode();
    if (!isInDraft()) {
      lastEvalCp = evaluateCurrentStateCp();
    }
    resetTurnTimer();
    renderAll();
    maybeScheduleAiMove();
  }

  function handleSideSwitch(newSide, fromPreRollSetup = false) {
    if (playerSide === newSide) return;
    // PvP 盲擺進行中不允許亂切陣營，避免混淆白先黑後順序
    if (isInDraft() && !isAiMode()) return;

    playerSide = newSide;

    if (fromPreRollSetup && canShowDraftSetup()) {
      refreshPreRollPreview();
      return;
    }

    if (isInDraft() && isAiMode()) {
      // PvE 組軍中切換陣營：清空先前的對手暫存結果並將操作半場切至新陣營（維持公平）
      draft.completed = { w: null, b: null };
      if (newSide === 'b') {
        draft.completed.w = Draft.buildAiFullDraft('w', getAiLevel(), draft.terrain, null, getActiveBudget());
      }
      draft.activeColor = newSide;
      if (draft.phase === 'place') {
        resetHandFromCart();
      }
      renderAll();
      return;
    }

    cancelPendingAi();
    cancelCompDiceAnim();
    cancelPieceAnimation();
    closePromotionModal();
    clearSelection();
    clearAirdropMode();
    resetTurnTimer();
    renderAll();
    maybeScheduleAiMove();
  }

  function handleUndo() {
    if (isInDraft()) return;
    if (state.history.length === 0 && (!state.pendingActions || state.pendingActions.length === 0)) return;
    cancelPendingAi();
    cancelCompDiceAnim();
    cancelPieceAnimation();
    closePromotionModal();
    clearSelection();
    clearAirdropMode();

    // 若本回合已有移子前自由行動（空降／補償骰），先逐筆撤回
    if (state.pendingActions && state.pendingActions.length > 0) {
      const undone = Rules.undoPendingAction(state);
      if (undone) {
        if (undone.type === 'airdrop') {
          setMidFeedback(`↩ 已撤回空降 ${undone.notation}（退還 ${undone.cost} 分）`);
        } else {
          setMidFeedback(`↩ 已撤回本回合補償骰（+${undone.value} 分）`);
        }
      }
      lastEvalCp = evaluateCurrentStateCp();
      renderAll();
      return;
    }

    if (!isAiMode()) {
      Rules.undoLastMove(state);
    } else {
      if (state.turn !== playerSide) {
        Rules.undoLastMove(state);
      } else if (state.history.length >= 2) {
        Rules.undoLastMove(state);
        Rules.undoLastMove(state);
      } else {
        Rules.undoLastMove(state);
      }
    }

    setMidFeedback('↩ 已悔棋（同步回退戰損、錢包、補償骰與地形狀態）');
    lastEvalCp = evaluateCurrentStateCp();
    lastAiStatText = 'AI 上步：-';
    resetTurnTimer();
    renderAll();
    maybeScheduleAiMove();
  }

  function handleToggleSound() {
    const isMuted = AudioFX.toggleMute();
    el.btnSound.innerHTML = isMuted
      ? '🔇 <span class="btn-label-text">靜音</span>'
      : '🔊 <span class="btn-label-text">音效</span>';
    el.btnSound.classList.toggle('muted', isMuted);
    if (!isMuted) AudioFX.playMove();
  }

  // --- 盤面快照彈窗 ---------------------------------------------------------

  function setFenFeedback(msg, isError = false) {
    el.fenFeedback.textContent = msg;
    el.fenFeedback.classList.toggle('error', isError);
  }

  function loadSavedSlots() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_SLOTS);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function persistSavedSlots(slots) {
    try {
      localStorage.setItem(STORAGE_KEY_SLOTS, JSON.stringify(slots));
      return true;
    } catch (e) {
      return false;
    }
  }

  function buildTerrainFromPresetList(list) {
    const terrain = Rules.createEmptyTerrain();
    if (!Array.isArray(list)) return terrain;
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      const pos = item.sq ? Rules.fromAlgebraic(item.sq) : { r: item.r, c: item.c };
      if (pos && Rules.inBounds(pos.r, pos.c)) {
        terrain[pos.r][pos.c] = item.type;
      }
    }
    return terrain;
  }

  function applyLoadedFen(fenStr, sourceLabel, presetTerrainList = null, presetEconomy = null) {
    const res = Rules.importFEN(fenStr);
    if (!res.ok) {
      setFenFeedback(res.error, true);
      return false;
    }

    cancelPendingAi();
    cancelDraftTimers();
    cancelPieceAnimation();
    closeMobileSheet();
    closeMobileMenuModal();
    closePromotionModal();
    clearSelection();
    clearAirdropMode();

    // 載入快照時鎖定 8×8 並直接進入對弈狀態
    boardSize = 8;
    applyBoardDimensionCss(8);
    draft.phase = 'idle';
    draft.battleSummaryVisible = false;
    el.draftModal.classList.add('hidden');
    el.curtainModal.classList.add('hidden');

    const presetTerrain = (presetTerrainList && presetTerrainList.length > 0)
      ? buildTerrainFromPresetList(presetTerrainList)
      : Rules.createEmptyTerrain();

    const ecoOpts = presetEconomy
      ? {
          economyEnabled: Boolean(presetEconomy.enabled),
          attritionEnabled: presetEconomy.attritionEnabled !== undefined
            ? Boolean(presetEconomy.attritionEnabled)
            : Boolean(presetEconomy.enabled),
          warLossLimit: presetEconomy.warLossLimit || Config.WAR_LOSS_LIMIT,
          wallet: presetEconomy.wallet,
          compDice: presetEconomy.compDice,
          warLoss: presetEconomy.warLoss,
        }
      : {
          economyEnabled: variant === 'draft',
          ...lossOptions(),
          attritionEnabled: variant === 'draft' && lossLimitSetting > 0,
        };

    state = Rules.createStateFromBoard(
      res.state.board,
      res.state.turn,
      res.state.enPassantTarget,
      res.state.halfmoveClock,
      res.state.fullmoveNumber,
      presetTerrain,
      ecoOpts
    );
    if (state.economyEnabled) {
      const idleDie = [1];
      idleDie._idle = true;
      setMidDiceArenaCubes(idleDie, false);
      el.midDiceCaption.textContent = '每死 1 棋 +1 骰';
    }
    setMidFeedback(state.attritionEnabled ? `已載入盤面｜${battleRuleText()}` : '');
    lastEvalCp = evaluateCurrentStateCp();
    lastAiStatText = `已載入：${sourceLabel}`;
    resetTurnTimer();
    closeSnapshotModal();
    renderAll();
    requestAnimationFrame(updateBoardSize);
    AudioFX.playMove();
    maybeScheduleAiMove();
    return true;
  }

  function renderSavedSlots() {
    const slots = loadSavedSlots();
    if (slots.length === 0) {
      el.slotList.innerHTML = '<div class="empty-hint" style="padding:10px;">尚無存檔快照，按上方「＋ 存為快照」即可保存目前盤面</div>';
      return;
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const row = document.createElement('div');
      row.className = 'slot-item';

      const info = document.createElement('div');
      info.className = 'slot-info';
      info.innerHTML = `
        <div class="slot-title">${escapeHtml(slot.name)}</div>
        <div class="slot-meta mono">${escapeHtml(slot.fen)}</div>
      `;

      const actions = document.createElement('div');
      actions.className = 'slot-actions';

      const loadBtn = document.createElement('button');
      loadBtn.type = 'button';
      loadBtn.className = 'mini-btn';
      loadBtn.textContent = '載入';
      loadBtn.addEventListener('click', () => applyLoadedFen(slot.fen, slot.name));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'mini-btn danger';
      delBtn.textContent = '刪除';
      delBtn.addEventListener('click', () => {
        const next = loadSavedSlots().filter((s) => s.id !== slot.id);
        persistSavedSlots(next);
        renderSavedSlots();
      });

      actions.appendChild(loadBtn);
      actions.appendChild(delBtn);
      row.appendChild(info);
      row.appendChild(actions);
      frag.appendChild(row);
    }

    el.slotList.innerHTML = '';
    el.slotList.appendChild(frag);
  }

  function renderPresetFens() {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < Config.TEST_FENS.length; i++) {
      const item = Config.TEST_FENS[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'preset-btn';
      btn.innerHTML = `
        <span class="preset-name">${escapeHtml(item.name)}</span>
        <span class="preset-desc">${escapeHtml(item.desc)}</span>
      `;
      btn.addEventListener('click', () => applyLoadedFen(item.fen, item.name, item.terrain || null, item.economy || null));
      frag.appendChild(btn);
    }
    el.presetList.innerHTML = '';
    el.presetList.appendChild(frag);
  }

  function openSnapshotModal() {
    pauseTimer(true);
    el.fenInput.value = isInDraft() ? '' : Rules.exportFEN(state);
    setFenFeedback(isInDraft() ? '目前正在組軍中，可貼上 FEN 或點下方驗收盤面直接開始' : '');
    renderSavedSlots();
    el.snapshotModal.classList.remove('hidden');
  }

  function closeSnapshotModal() {
    el.snapshotModal.classList.add('hidden');
    pauseTimer(false);
  }

  function openRulesModal() {
    pauseTimer(true);
    el.rulesModal.classList.remove('hidden');
  }

  function closeRulesModal() {
    el.rulesModal.classList.add('hidden');
    pauseTimer(false);
  }

  // ==========================================================================
  // 畫面繪製函式
  // ==========================================================================

  function renderAll() {
    const lockSideInPvpDraft = isInDraft() && !isAiMode();
    el.btnSideW.disabled = lockSideInPvpDraft;
    el.btnSideB.disabled = lockSideInPvpDraft;
    el.btnUndo.disabled = isInDraft() || (state.history.length === 0 && (!state.pendingActions || state.pendingActions.length === 0));

    syncMobileMenuControls();
    renderStatus();
    renderDraftModal();
    renderDraftDock();
    renderBoard();
    renderMetrics();
    renderMobileChrome();
    renderTimersOnly();
    renderHistory();
    renderCaptured();
  }

  function renderStatus() {
    el.statusPill.classList.remove('game-over', 'thinking', 'in-check', 'draw', 'drafting');
    el.statusDot.className = 'status-dot';

    if (isInDraft()) {
      el.statusPill.classList.add('drafting');
      el.statusDot.classList.add('draft');
      const sideName = draft.activeColor === 'w' ? '白方' : '黑方';
      if (draft.phase === 'roll') el.statusText.textContent = `🎲 ${sideName}貪婪加骰中（目前 ${draft.rawTotal} 分）`;
      else if (draft.phase === 'shop') el.statusText.textContent = `🛒 ${sideName}積分兌換棋子（${draft.totalPts} 分）`;
      else if (draft.phase === 'place') el.statusText.textContent = `📍 ${sideName}半場盲擺佈陣中`;
      else if (draft.phase === 'curtain') el.statusText.textContent = `🛡️ 等待黑方接手組軍`;
      return;
    }

    if (state.gameOver) {
      if (state.endReason === 'checkmate' || state.endReason === 'king-captured') {
        el.statusPill.classList.add('game-over');
        el.statusDot.classList.add('win');
        const winLabel = state.winner === 'w' ? '白方' : '黑方';
        const modeText = state.endReason === 'king-captured' ? '吃王獲勝' : '將死獲勝';
        el.statusText.textContent = `${winLabel}${modeText}！（可悔棋續測）`;
      } else {
        el.statusPill.classList.add('draw');
        el.statusDot.classList.add('draw');
        const reasonMap = {
          stalemate: '逼和（無合法步）',
          insufficient: '和棋（子力不足）',
          repetition: '和棋（三次重複局面）',
          'fifty-move': '和棋（五十步規則）',
        };
        el.statusText.textContent = `${reasonMap[state.endReason] || '和局'}（可悔棋續測）`;
      }
      return;
    }

    if (isAiThinking) {
      el.statusPill.classList.add('thinking');
      el.statusDot.classList.add(state.turn === 'w' ? 'white' : 'black');
      el.statusText.textContent = `AI (Lv.${getAiLevel()}) 思考中...`;
      return;
    }

    const turnLabel = state.turn === 'w' ? '白方' : '黑方';
    const roleSuffix = isAiMode() ? `（${state.turn === playerSide ? '你' : 'AI'}）` : '';

    // [M3] 無合法步但仍可透過空降解圍
    if (state.rescueRequired) {
      el.statusPill.classList.add('in-check');
      el.statusDot.classList.add('check');
      el.statusText.textContent = `🚨 ${turnLabel}無合法步！請先空降棋子解圍${roleSuffix}`;
      return;
    }

    // 盲擺開局奇襲提示：僅限開局原本暴露敵王（allowOpeningKingCapture）時
    if (state.allowOpeningKingCapture) {
      const oppColor = Rules.oppositeColor(state.turn);
      if (Rules.isInCheck(state.board, oppColor, state.terrain)) {
        el.statusPill.classList.add('in-check');
        el.statusDot.classList.add('check');
        el.statusText.textContent = `⚡ 敵王暴露在射程內！${turnLabel}可直接吃王獲勝${roleSuffix}`;
        return;
      }
    }

    if (state.inCheck) {
      el.statusPill.classList.add('in-check');
      el.statusDot.classList.add('check');
      el.statusText.textContent = `將軍！輪到${turnLabel}解將${roleSuffix}`;
      return;
    }

    el.statusDot.classList.add(state.turn === 'w' ? 'white' : 'black');
    el.statusText.textContent = isAiMode()
      ? `輪到${turnLabel}${roleSuffix}`
      : `輪到${turnLabel}行動`;
  }

  function renderDraftModal() {
    if (draft.phase !== 'roll' && draft.phase !== 'shop') {
      el.draftModal.classList.add('hidden');
      return;
    }

    el.draftModal.classList.remove('hidden');
    const isWhite = draft.activeColor === 'w';
    el.draftSidePill.textContent = isWhite ? '白方組軍' : '黑方組軍';
    el.draftSidePill.classList.toggle('black-side', !isWhite);

    if (draft.phase === 'roll') {
      el.draftModalTitle.textContent = '步驟 1 / 2：搖骰子決定軍費積分';
    } else {
      el.draftModalTitle.textContent = '步驟 2 / 2：積分兌換棋子（無數量上限）';
    }

    // 1. 動態渲染已擲出的骰子
    el.diceHistoryStrip.innerHTML = '';
    if (draft.rolls.length === 0) {
      el.diceHistoryStrip.innerHTML = '<span class="dice-empty-hint">點擊下方按鈕擲出第 1 顆六面骰</span>';
    } else {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < draft.rolls.length; i++) {
        const v = draft.rolls[i];
        const isBustDie = draft.busted && i === draft.rolls.length - 1;
        const chip = document.createElement('div');
        chip.className = `die-chip${isBustDie ? ' bust' : ''}`;
        chip.innerHTML = `
          <span class="die-chip-face">${Config.DICE_FACES[v]}</span>
          <span class="die-chip-num">+${v}</span>
        `;
        frag.appendChild(chip);
      }
      el.diceHistoryStrip.appendChild(frag);
    }

    // 0. [M1 調整] 若對手已完成組軍，於彈窗頂部公開對手點數摘要（不洩露棋種）
    const oppColor = Rules.oppositeColor(draft.activeColor);
    const oppDone = draft.completed[oppColor];
    if (oppDone) {
      const oppName = oppColor === 'w' ? '白方' : '黑方';
      const oppBudgetHtml = oppDone.busted
        ? `<span class="bust-tag">💥爆牌→${oppDone.total}分</span>`
        : `<strong>${oppDone.total} 分</strong>`;
      el.draftOppPublicBar.innerHTML = `
        <span>📢 對手（${oppName}）公開點數：骰出 [${oppDone.rolls.join('+')}] → 開局軍費 ${oppBudgetHtml}</span>
        <span>已花 <strong>${oppDone.spent} 分</strong>｜保留錢包 <strong>${oppDone.leftover} 分</strong></span>
      `;
      el.draftOppPublicBar.classList.remove('hidden');
    } else {
      el.draftOppPublicBar.classList.add('hidden');
    }

    // 2. 依目前開局軍費上限動態更新規則文字、進度刻度、爆牌風險與爆牌橫幅
    const { maxTotal, bustLock } = getActiveBudget();
    const safeCap = Math.max(0, maxTotal - Config.DICE_SIDES);
    el.diceRuleCopy.innerHTML = `上限 <strong>${maxTotal} 分</strong>｜超過 ${maxTotal} 分立即爆牌，強制鎖定 <strong>${bustLock} 分</strong>`;
    el.diceMeterWrap.title = `0～${safeCap} 分絕對安全，${safeCap + 1}～${maxTotal - 1} 分有爆牌風險，超過 ${maxTotal} 分立即鎖定為 ${bustLock} 分`;
    el.diceMarkLock.style.left = `${((bustLock / maxTotal) * 100).toFixed(2)}%`;
    el.diceMarkLock.title = `爆牌鎖定點：${bustLock} 分`;
    el.diceMarkSafe.style.left = `${((safeCap / maxTotal) * 100).toFixed(2)}%`;
    el.diceMarkSafe.title = `安全上限：${safeCap} 分`;
    el.diceLblLock.textContent = `${bustLock}（爆牌鎖定）`;
    el.diceLblSafe.textContent = `${safeCap} 安全`;
    el.diceLblMax.textContent = `${maxTotal} 上限`;

    // 切換右側對局設定區顯示／收合（開擲後自動收合回 620px 精簡樣式）
    const showSetup = canShowDraftSetup();
    el.draftModalCard.classList.toggle('with-setup', showSetup);
    el.draftSetupPane.classList.toggle('hidden', !showSetup);
    el.btnDraftSetupToggle.classList.toggle('hidden', !showSetup);
    if (showSetup) {
      renderDraftSetupPane();
    }

    el.diceRiskTag.classList.remove('safe', 'warn', 'danger');
    el.diceMeterFill.classList.remove('safe', 'warn', 'perfect', 'bust');
    if (draft.busted) {
      el.diceRiskTag.classList.add('danger');
      el.diceRiskTag.textContent = `💥 爆牌鎖定 ${bustLock} 分`;
      el.draftTotalPts.textContent = `${draft.totalPts} 分（爆牌鎖定）`;
      el.diceMeterFill.classList.add('bust');
      el.diceMeterFill.style.width = `${(bustLock / maxTotal) * 100}%`;
      el.diceBustBanner.textContent = `💥 累計 ${draft.rawTotal} 分超過 ${maxTotal} 分上限！已觸發爆牌，開局軍費強制鎖定為 ${bustLock} 分`;
      el.diceBustBanner.classList.remove('hidden');
    } else if (draft.phase === 'shop') {
      const isPerfect = draft.totalPts === maxTotal;
      el.diceRiskTag.classList.add('safe');
      el.diceRiskTag.textContent = isPerfect ? `✨ 完美 ${maxTotal} 分！` : '✓ 已收手鎖定';
      el.draftTotalPts.textContent = `${draft.totalPts} 分`;
      el.diceMeterFill.classList.add(isPerfect ? 'perfect' : 'safe');
      el.diceMeterFill.style.width = `${Math.min(100, (draft.totalPts / maxTotal) * 100)}%`;
      el.diceBustBanner.classList.add('hidden');
    } else {
      const nextStats = Draft.calcNextRollStats(draft.rawTotal, maxTotal, bustLock);
      const bustPct = Math.round(nextStats.bustProb * 100);
      el.diceRiskTag.classList.add(bustPct === 0 ? 'safe' : (bustPct < 50 ? 'warn' : 'danger'));
      el.diceRiskTag.textContent = bustPct === 0
        ? `下骰風險：0%｜期望 ${nextStats.ev.toFixed(1)} 分`
        : `下骰爆牌：${bustPct}%｜期望 ${nextStats.ev.toFixed(1)} 分`;
      el.draftTotalPts.textContent = `${draft.rawTotal} 分`;
      el.diceMeterFill.classList.add(bustPct === 0 ? 'safe' : 'warn');
      el.diceMeterFill.style.width = `${Math.min(100, (draft.rawTotal / maxTotal) * 100)}%`;
      el.diceBustBanner.classList.add('hidden');
    }

    const inShop = draft.phase === 'shop';
    el.diceRollControls.classList.toggle('hidden', inShop);
    el.diceWalletFlow.classList.toggle('hidden', !inShop);
    el.draftShopSection.classList.toggle('hidden', !inShop);

    if (!inShop) {
      el.btnRollNext.disabled = draft.isRollingAnim;
      el.btnRollStop.disabled = draft.isRollingAnim || draft.rolls.length === 0;
      el.btnRollNext.textContent = draft.rolls.length === 0 ? '🎲 擲第 1 顆骰子' : '🎲 繼續加骰 (+1d6)';
      return;
    }

    // 渲染商店區與三段式試算（軍費 -> 購棋已花 -> 保留進錢包）
    const spentPts = Draft.calcCartSpent(draft.cart);
    const remPts = getRemainingPoints();
    el.draftSpentPts.textContent = `${spentPts} 分`;
    el.draftRemPts.textContent = `${remPts} 分`;
    el.draftRemPts.classList.toggle('spent-all', remPts === 0);
    el.draftRemPts.classList.toggle('accent', remPts > 0);

    const colorClass = isWhite ? 'white' : 'black';
    const frag = document.createDocumentFragment();
    for (let i = 0; i < Config.SHOP_ITEMS.length; i++) {
      const item = Config.SHOP_ITEMS[i];
      const qty = draft.cart[item.type] || 0;

      const card = document.createElement('div');
      card.className = `shop-card${qty > 0 ? ' has-qty' : ''}`;

      const sym = document.createElement('span');
      sym.className = `shop-symbol ${colorClass}`;
      sym.textContent = Config.PIECE_SYMBOLS[item.type];

      const name = document.createElement('span');
      name.className = 'shop-name';
      name.textContent = item.label;

      const cost = document.createElement('span');
      cost.className = 'shop-cost';
      cost.textContent = `${item.cost} 分`;

      const stepper = document.createElement('div');
      stepper.className = 'shop-stepper';

      const minusBtn = document.createElement('button');
      minusBtn.type = 'button';
      minusBtn.className = 'step-btn';
      minusBtn.textContent = '−';
      minusBtn.disabled = qty <= 0;
      minusBtn.addEventListener('click', () => adjustShopQty(item.type, -1));

      const qtySpan = document.createElement('span');
      qtySpan.className = 'step-qty';
      qtySpan.textContent = String(qty);

      const plusBtn = document.createElement('button');
      plusBtn.type = 'button';
      plusBtn.className = 'step-btn';
      plusBtn.textContent = '+';
      plusBtn.disabled = remPts < item.cost;
      plusBtn.addEventListener('click', () => adjustShopQty(item.type, 1));

      stepper.appendChild(minusBtn);
      stepper.appendChild(qtySpan);
      stepper.appendChild(plusBtn);

      card.appendChild(sym);
      card.appendChild(name);
      card.appendChild(cost);
      card.appendChild(stepper);
      frag.appendChild(card);
    }

    el.shopGrid.innerHTML = '';
    el.shopGrid.appendChild(frag);

    // 更新陣容預覽文字
    const parts = [`免費國王 ×1`];
    const previewOrder = ['Q', 'R', 'B', 'N', 'P'];
    for (let i = 0; i < previewOrder.length; i++) {
      const t = previewOrder[i];
      if ((draft.cart[t] || 0) > 0) {
        parts.push(`${Config.PIECE_LABELS[t]} ×${draft.cart[t]}`);
      }
    }
    const walletNote = remPts > 0 ? `（尚餘 ${remPts} 分將保留進對局錢包）` : '（積分已全數用完，錢包 0 分）';
    el.shopRosterPreview.textContent = `已選陣容：${parts.join('、')}${walletNote}`;
  }

  function setLeftPaneVisibility(visible) {
    el.leftPane.classList.toggle('hidden', !visible);
    el.resizerVLeft.classList.toggle('hidden', !visible);
    // 僅在左側欄「顯示 <-> 隱藏」切換（例如切換標準開局／骰子組軍）時重算棋盤尺寸，對弈中永不跳動
    if (lastLeftPaneVisible !== visible) {
      lastLeftPaneVisible = visible;
      requestAnimationFrame(updateBoardSize);
    }
  }

  function formatTerrainCountsText(counts) {
    const parts = [];
    if (counts.hills > 0) parts.push(`⛰ 山丘 ${counts.hills}`);
    if (counts.mines > 0) parts.push(`💣 地雷 ${counts.mines}`);
    if (counts.bunkers > 0) parts.push(`🏰 碉堡 ${counts.bunkers}`);
    if (counts.treasures > 0) parts.push(`💎 寶藏 ${counts.treasures}`);
    if (counts.portals > 0) parts.push(`🌀 傳送門 ${counts.portals}對`);
    return parts.length > 0 ? parts.join('｜') : '🗺 無特殊地形';
  }

  function formatTerrainSummaryPill(terrain) {
    const counts = Rules.countTerrain(terrain);
    return `<span class="terrain-summary-pill">${formatTerrainCountsText(counts)}</span>`;
  }

  function cloneTerrainSettings(src) {
    return {
      preset: src.preset,
      enabled: Object.assign({}, src.enabled),
    };
  }

  function renderTerrainModal() {
    if (!terrainModalDraft) return;
    const isNone = terrainModalDraft.preset === 'none';
    const counts = Draft.resolveTerrainCounts(terrainModalDraft);

    const presetBtns = el.terrainPresetGroup.querySelectorAll('[data-preset]');
    for (let i = 0; i < presetBtns.length; i++) {
      const btn = presetBtns[i];
      btn.classList.toggle('active', btn.dataset.preset === terrainModalDraft.preset);
    }

    const countMap = {
      hill: counts.hills > 0 ? `${counts.hills} 格` : '0',
      mine: counts.mines > 0 ? `${counts.mines} 格` : '0',
      portal: counts.portals > 0 ? `${counts.portals} 對` : '0',
      bunker: counts.bunkers > 0 ? `${counts.bunkers} 座` : '0',
      treasure: counts.treasures > 0 ? `${counts.treasures} 顆` : '0',
    };

    const frag = document.createDocumentFragment();
    for (let i = 0; i < Config.TERRAIN_TOGGLE_ITEMS.length; i++) {
      const item = Config.TERRAIN_TOGGLE_ITEMS[i];
      const checked = terrainModalDraft.enabled[item.key] !== false;

      const label = document.createElement('label');
      label.className = `terrain-toggle-item${isNone ? ' is-disabled' : ''}`;

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = checked;
      checkbox.disabled = isNone;
      checkbox.addEventListener('change', () => {
        terrainModalDraft.enabled[item.key] = checkbox.checked;
        renderTerrainModal();
      });

      const textWrap = document.createElement('div');
      textWrap.className = 'terrain-toggle-text';
      textWrap.innerHTML = `
        <div class="terrain-toggle-head">
          <span class="terrain-toggle-name">${escapeHtml(item.label)}</span>
          <span class="terrain-toggle-count">${escapeHtml(countMap[item.key])}</span>
        </div>
        <span class="terrain-toggle-desc">${escapeHtml(item.desc)}</span>
      `;

      label.appendChild(checkbox);
      label.appendChild(textWrap);
      frag.appendChild(label);
    }

    el.terrainToggleList.innerHTML = '';
    el.terrainToggleList.appendChild(frag);

    const totalKinds = counts.hills + counts.mines + counts.bunkers + counts.treasures + counts.portals;
    el.terrainPreviewSummary.textContent = totalKinds > 0
      ? formatTerrainCountsText(counts)
      : '🗺 無特殊地形（純粹棋子對決）';
    el.terrainPreviewSummary.classList.toggle('is-none', totalKinds === 0);
  }

  function openTerrainModal() {
    if (variant !== 'draft') return;
    closeMobileSheet();
    pauseTimer(true);
    terrainModalDraft = cloneTerrainSettings(terrainSettings);
    renderTerrainModal();
    el.terrainModal.classList.remove('hidden');
  }

  function closeTerrainModal() {
    if (el.terrainModal.classList.contains('hidden')) return;
    el.terrainModal.classList.add('hidden');
    terrainModalDraft = null;
    pauseTimer(false);
  }

  function applyTerrainModalAndRestart() {
    if (!terrainModalDraft) return;
    terrainSettings = cloneTerrainSettings(terrainModalDraft);
    el.terrainModal.classList.add('hidden');
    terrainModalDraft = null;
    pauseTimer(false);
    startNewMatch();
  }

  function renderDraftSetupPane() {
    const isNone = terrainSettings.preset === 'none';
    const counts = Draft.resolveTerrainCounts(terrainSettings);

    const presetBtns = el.dTerrainPresetGroup.querySelectorAll('[data-preset]');
    for (let i = 0; i < presetBtns.length; i++) {
      const btn = presetBtns[i];
      btn.classList.toggle('active', btn.dataset.preset === terrainSettings.preset);
    }

    const countMap = {
      hill: counts.hills > 0 ? `${counts.hills} 格` : '0',
      mine: counts.mines > 0 ? `${counts.mines} 格` : '0',
      portal: counts.portals > 0 ? `${counts.portals} 對` : '0',
      bunker: counts.bunkers > 0 ? `${counts.bunkers} 座` : '0',
      treasure: counts.treasures > 0 ? `${counts.treasures} 顆` : '0',
    };

    const frag = document.createDocumentFragment();
    for (let i = 0; i < Config.TERRAIN_TOGGLE_ITEMS.length; i++) {
      const item = Config.TERRAIN_TOGGLE_ITEMS[i];
      const checked = terrainSettings.enabled[item.key] !== false;

      const label = document.createElement('label');
      label.className = `terrain-toggle-item${isNone ? ' is-disabled' : ''}`;

      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = checked;
      checkbox.disabled = isNone;
      checkbox.addEventListener('change', () => {
        terrainSettings.enabled[item.key] = checkbox.checked;
        if (canShowDraftSetup()) {
          refreshPreRollPreview();
        }
      });

      const textWrap = document.createElement('div');
      textWrap.className = 'terrain-toggle-text';
      textWrap.innerHTML = `
        <div class="terrain-toggle-head">
          <span class="terrain-toggle-name">${escapeHtml(item.label)}</span>
          <span class="terrain-toggle-count">${escapeHtml(countMap[item.key])}</span>
        </div>
        <span class="terrain-toggle-desc">${escapeHtml(item.desc)}</span>
      `;

      label.appendChild(checkbox);
      label.appendChild(textWrap);
      frag.appendChild(label);
    }

    el.dTerrainToggleList.innerHTML = '';
    el.dTerrainToggleList.appendChild(frag);

    const totalKinds = counts.hills + counts.mines + counts.bunkers + counts.treasures + counts.portals;
    el.dTerrainPreview.textContent = totalKinds > 0
      ? formatTerrainCountsText(counts)
      : '🗺 無特殊地形（純粹棋子對決）';
    el.dTerrainPreview.classList.toggle('is-none', totalKinds === 0);

    const isCollapsed = el.draftSetupPane.classList.contains('mobile-collapsed');
    el.draftSetupToggleArrow.textContent = isCollapsed ? '▾' : '▴';
  }

  function renderDraftDock() {
    // 情境 0：骰子組軍的搖骰／購棋／換手期間 -> 左側欄保持展開佔位，確保關閉彈窗進入佈陣時棋盤零跳動
    if (draft.phase === 'roll' || draft.phase === 'shop' || draft.phase === 'curtain') {
      setLeftPaneVisibility(true);
      el.leftPaneTitle.textContent = '骰子組軍與地形';
      el.leftPanePhase.textContent = draft.phase === 'roll' ? '貪婪搖骰' : (draft.phase === 'shop' ? '兌換棋子' : '換手遮罩');
      el.dockPrepView.classList.remove('hidden');
      el.dockPlaceView.classList.add('hidden');
      el.dockMidgameView.classList.add('hidden');
      el.dockSummaryView.classList.add('hidden');

      el.dockPrepTerrain.innerHTML = formatTerrainSummaryPill(draft.terrain);
      return;
    }

    // 情境 1：佈陣中 -> 左側欄切換為佈陣托盤
    if (draft.phase === 'place') {
      setLeftPaneVisibility(true);
      const placeHalfText = getHalfRangeLabel(draft.activeColor, boardSize);
      el.leftPaneTitle.textContent = '半場盲擺佈陣';
      el.leftPanePhase.textContent = placeHalfText;
      el.dockPrepView.classList.add('hidden');
      el.dockPlaceView.classList.remove('hidden');
      el.dockMidgameView.classList.add('hidden');
      el.dockSummaryView.classList.add('hidden');

      const isWhite = draft.activeColor === 'w';
      el.dockSideBadge.textContent = `${isWhite ? '白方' : '黑方'}佈陣（${placeHalfText}）`;
      el.dockSideBadge.classList.toggle('black-side', !isWhite);
      const bustLabel = draft.busted ? ` 💥爆牌→${draft.totalPts}分` : ` = ${draft.totalPts} 分`;
      const leftoverNow = getRemainingPoints();
      el.dockDiceSummary.textContent = `🎲 ${draft.rolls.join('+')}${bustLabel}｜錢包留存 ${leftoverNow} 分`;

      const remCount = getTotalRemainingInHand();
      el.btnDockConfirm.disabled = remCount > 0;
      if (remCount > 0) {
        el.btnDockConfirm.textContent = `尚餘 ${remCount} 顆未擺`;
      } else {
        el.btnDockConfirm.textContent =
          !isAiMode() && isWhite ? '完成佈陣（交給黑方） →' : '完成佈陣・揭曉開戰！';
      }

      // 渲染待擺棋子按鈕列
      const colorClass = isWhite ? 'white' : 'black';
      const order = ['K', 'Q', 'R', 'B', 'N', 'P'];
      const frag = document.createDocumentFragment();
      let hasAny = false;

      for (let i = 0; i < order.length; i++) {
        const type = order[i];
        const qty = draft.hand[type] || 0;
        if (qty <= 0) continue;
        hasAny = true;

        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `tray-chip${draft.selectedPlaceType === type ? ' selected' : ''}`;
        chip.innerHTML = `
          <span class="tray-symbol ${colorClass}">${Config.PIECE_SYMBOLS[type]}</span>
          <span class="tray-label">${Config.PIECE_LABELS[type]}</span>
          <span class="tray-count">×${qty}</span>
        `;
        chip.addEventListener('click', () => {
          draft.selectedPlaceType = type;
          renderDraftDock();
        });
        frag.appendChild(chip);
      }

      el.dockPieceTray.innerHTML = '';
      if (hasAny) {
        el.dockPieceTray.appendChild(frag);
      } else {
        el.dockPieceTray.innerHTML = '<span class="tray-done-msg">✓ 所有棋子已擺放完成！可點擊棋子微調，或按右側「完成佈陣」開戰。</span>';
      }

      // [v6 手機版佈陣專用常駐底欄] 同步待擺棋子列與操作按鈕，避免每放一顆都要重開分頁
      el.mobilePlaceBadge.textContent = placeHalfText;
      el.mobilePlaceBadge.classList.toggle('black-side', !isWhite);
      el.btnMobilePlaceConfirm.disabled = remCount > 0;
      el.btnMobilePlaceConfirm.textContent = remCount > 0
        ? `剩 ${remCount}`
        : (!isAiMode() && isWhite ? '交給黑方' : '開戰！');

      const mFrag = document.createDocumentFragment();
      for (let i = 0; i < order.length; i++) {
        const type = order[i];
        const qty = draft.hand[type] || 0;
        if (qty <= 0) continue;

        const mChip = document.createElement('button');
        mChip.type = 'button';
        mChip.className = `tray-chip${draft.selectedPlaceType === type ? ' selected' : ''}`;
        mChip.innerHTML = `
          <span class="tray-symbol ${colorClass}">${Config.PIECE_SYMBOLS[type]}</span>
          <span class="tray-count">×${qty}</span>
        `;
        mChip.addEventListener('click', () => {
          draft.selectedPlaceType = type;
          renderDraftDock();
        });
        mFrag.appendChild(mChip);
      }
      el.mobilePlaceTray.innerHTML = '';
      if (hasAny) {
        el.mobilePlaceTray.appendChild(mFrag);
      } else {
        el.mobilePlaceTray.innerHTML = '<span class="tray-done-msg">✓ 已擺完！點棋子微調或按右上「開戰！」</span>';
      }
      return;
    }

    // 情境 2（M3 核心）：已開戰且啟用盤中經濟系統 -> 左側欄常駐補償骰（含 3D 骰盤）、空降增援與戰報
    if (draft.phase === 'idle' && state.economyEnabled) {
      setLeftPaneVisibility(true);
      el.leftPaneTitle.textContent = '盤中行動與戰報';
      el.leftPanePhase.textContent = state.gameOver ? '對局結束' : (state.turn === 'w' ? '白方回合' : '黑方回合');
      el.dockPrepView.classList.add('hidden');
      el.dockPlaceView.classList.add('hidden');
      el.dockSummaryView.classList.add('hidden');
      el.dockMidgameView.classList.remove('hidden');

      if (midDice3dList.length === 0 || !midDice3dList[0].slot.isConnected) {
        const idleDie = [1];
        idleDie._idle = true;
        setMidDiceArenaCubes(idleDie, false);
      }

      const turn = state.turn;
      const isWhite = turn === 'w';
      const canAct = isHumanTurn() && !state.gameOver && !isAiThinking && !isCompRollingAnim;
      const curWallet = (state.wallet && state.wallet[turn]) || 0;
      const curComp = (state.compDice && state.compDice[turn]) || 0;
      const validEmptySpots = Rules.getValidAirdropSquares(state.board, turn, state.terrain);
      const hasEmptySpot = validEmptySpots.length > 0;

      el.midTurnBadge.textContent = isWhite ? '白方自由行動' : '黑方自由行動';
      el.midTurnBadge.classList.toggle('black-side', !isWhite);
      el.midWalletPill.textContent = `💰 錢包 ${curWallet} 分`;

      el.btnCompRoll.textContent = `🎲 擲補償骰 ×${curComp}`;
      el.btnCompRoll.disabled = !canAct || curComp <= 0;

      el.btnCompRollAll.classList.toggle('hidden', curComp < 2);
      el.btnCompRollAll.disabled = !canAct || curComp < 2;
      el.btnCompRollAll.textContent = `⚡ 全擲 (${curComp}顆)`;

      // 本回合已擲出的補償骰即時紀錄條
      const turnCompRolls = (state.pendingActions || []).filter((a) => a.type === 'comp-roll');
      if (turnCompRolls.length > 0) {
        const gainSum = turnCompRolls.reduce((s, a) => s + a.value, 0);
        const facesStr = turnCompRolls.map((a) => `${Config.DICE_FACES[a.value]}+${a.value}`).join(' ');
        el.midCompRollLog.textContent = `本回合 ${facesStr}（共 +${gainSum}）`;
        el.midCompRollLog.classList.remove('hidden');
      } else {
        el.midCompRollLog.classList.add('hidden');
      }

      // [M3 調整] 公開顯示對手目前錢包、剩餘補償骰與潛在爆發上限，方便即時評估對手威脅
      const enemyColor = Rules.oppositeColor(turn);
      const oppName = enemyColor === 'w' ? '白方' : '黑方';
      const oppWallet = (state.wallet && state.wallet[enemyColor]) || 0;
      const oppComp = (state.compDice && state.compDice[enemyColor]) || 0;
      const oppBurst = calcBurstBudget(oppWallet, oppComp);
      el.midOppBurstPill.classList.remove('threat-high', 'threat-mid');
      if (oppComp > 0) {
        el.midOppBurstPill.textContent = `對手(${oppName}) 💰${oppWallet}分 · 🎲×${oppComp} → 爆發 ${oppBurst.min}～${oppBurst.max}分`;
        el.midOppBurstPill.classList.add(oppBurst.max >= 9 ? 'threat-high' : 'threat-mid');
      } else {
        el.midOppBurstPill.textContent = `對手(${oppName}) 💰${oppWallet}分 · 🎲×0`;
      }

      // 更新半場空降標題（依棋盤尺寸顯示己方半場列範圍 + 剩餘可用空格數）
      const halfRangeLabel = getHalfRangeLabel(turn, state.boardSize || boardSize);
      el.midShopLabel.textContent = `🪂 半場增援（${halfRangeLabel}・${validEmptySpots.length} 格）`;



      el.btnAirdropCancel.classList.toggle('hidden', !airdropType);
      el.btnConcedeRescue.classList.toggle('hidden', !(state.rescueRequired && canAct));

      el.midFeedback.classList.remove('highlight', 'alert');
      if (state.rescueRequired) {
        el.midFeedback.textContent = '🚨 無合法步！請擲補償骰或空降棋子至己方半場解圍';
        el.midFeedback.classList.add('alert');
      } else if (midgameFeedback) {
        el.midFeedback.textContent = midgameFeedback;
        if (midgameFeedbackType) el.midFeedback.classList.add(midgameFeedbackType);
      } else {
        el.midFeedback.textContent = '移子前可自由擲補償骰或空降買棋（不結束回合）';
      }

      // 渲染空降增援商店列
      const colorClass = isWhite ? 'white' : 'black';
      const frag = document.createDocumentFragment();
      for (let i = 0; i < Config.SHOP_ITEMS.length; i++) {
        const item = Config.SHOP_ITEMS[i];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `airdrop-btn${airdropType === item.type ? ' selected' : ''}`;
        btn.disabled = !canAct || curWallet < item.cost || !hasEmptySpot;
        btn.innerHTML = `
          <span class="airdrop-sym ${colorClass}">${Config.PIECE_SYMBOLS[item.type]}</span>
          <span>${item.label}</span>
          <span class="airdrop-cost">${item.cost}分</span>
        `;
        btn.addEventListener('click', () => handleSelectAirdropType(item.type));
        frag.appendChild(btn);
      }
      el.midShopButtons.innerHTML = '';
      el.midShopButtons.appendChild(frag);

      // 精簡戰報列（含雙勝利戰損進度、開局骰點與剩餘山丘／地雷／寶藏）
      const terrainPill = formatTerrainSummaryPill(state.terrain);
      const limit = state.warLossLimit || Config.WAR_LOSS_LIMIT;
      const wL = (state.warLoss && state.warLoss.w) || 0;
      const bL = (state.warLoss && state.warLoss.b) || 0;
      const anyDanger = isDangerLoss(wL, limit) || isDangerLoss(bL, limit);
      const lossPill = state.attritionEnabled
        ? `<span class="loss-summary-pill${anyDanger ? ' danger' : ''}">⚔ 戰損 白 ${wL}/${limit} · 黑 ${bL}/${limit}</span>`
        : '';

      if (draft.battleSummaryVisible && draft.completed.w && draft.completed.b) {
        const w = draft.completed.w;
        const b = draft.completed.b;
        const fmtSide = (label, d) => {
          const res = d.busted ? `<span class="bust-tag">💥爆牌→${d.total}分</span>` : `<strong>${d.total}分</strong>`;
          return `<span class="summary-side">🎲 <strong>${label}</strong> [${d.rolls.join('+')}] ${res}（留 +${d.leftover}）</span>`;
        };
        el.midBattleSummary.innerHTML = lossPill + terrainPill + fmtSide('白方', w) + fmtSide('黑方', b);
      } else {
        el.midBattleSummary.innerHTML = lossPill + terrainPill;
      }
      return;
    }

    // 情境 3：一般開戰戰報條（非經濟模式但有殘留戰報）
    if (draft.phase === 'idle' && draft.battleSummaryVisible && draft.completed.w && draft.completed.b) {
      setLeftPaneVisibility(true);
      el.leftPaneTitle.textContent = '開局骰點戰報';
      el.leftPanePhase.textContent = '對局中';
      el.dockPrepView.classList.add('hidden');
      el.dockPlaceView.classList.add('hidden');
      el.dockMidgameView.classList.add('hidden');
      el.dockSummaryView.classList.remove('hidden');

      const w = draft.completed.w;
      const b = draft.completed.b;
      const fmtSide = (label, d) => {
        const res = d.busted ? `<span class="bust-tag">💥爆牌→${d.total}分</span>` : `<strong>${d.total}分</strong>`;
        return `<span class="summary-side">🎲 <strong>${label}</strong> [${d.rolls.join('+')}] ${res}（花 ${d.spent} / 錢包 +${d.leftover}）</span>`;
      };
      const terrainPill = formatTerrainSummaryPill(state.terrain);
      el.dockBattleSummary.innerHTML = fmtSide('白方', w) + fmtSide('黑方', b) + terrainPill;
      return;
    }

    // 其他情境（標準開局）：自動隱藏左側欄與左分隔條，讓棋盤完整展開
    setLeftPaneVisibility(false);
    el.dockPrepView.classList.add('hidden');
    el.dockPlaceView.classList.add('hidden');
    el.dockMidgameView.classList.add('hidden');
    el.dockSummaryView.classList.add('hidden');
  }

  function renderBoard() {
    const flipped = isBoardFlipped();
    const isPlacePhase = draft.phase === 'place';
    const isCurtain = draft.phase === 'curtain';
    const activeBoard = isCurtain
      ? Rules.createEmptyBoard(boardSize)
      : (isPlacePhase ? draft.workingBoard : state.board);
    const size = Rules.getBoardSize(activeBoard);
    const half = size / 2;
    const activeTerrain = isCurtain
      ? Rules.createEmptyTerrain(size)
      : (isPlacePhase ? draft.terrain : state.terrain);

    const lastMove = !isInDraft() && state.history.length > 0
      ? state.history[state.history.length - 1]
      : null;

    // 收集本回合與上一步的空降格，供棋盤青綠邊框提示
    const recentDropSet = new Set();
    if (!isInDraft()) {
      if (state.pendingActions) {
        for (let i = 0; i < state.pendingActions.length; i++) {
          if (state.pendingActions[i].type === 'airdrop') {
            recentDropSet.add(`${state.pendingActions[i].r},${state.pendingActions[i].c}`);
          }
        }
      }
      if (lastMove && Array.isArray(lastMove.preMoveActions)) {
        for (let i = 0; i < lastMove.preMoveActions.length; i++) {
          if (lastMove.preMoveActions[i].type === 'airdrop') {
            recentDropSet.add(`${lastMove.preMoveActions[i].r},${lastMove.preMoveActions[i].c}`);
          }
        }
      }
    }

    // 檢查雙王是否正被攻擊（開戰中支援同時標紅警示，山丘可阻擋射線）
    const wKingCheck = !isInDraft() && Rules.isInCheck(activeBoard, 'w', activeTerrain)
      ? Rules.findKing(activeBoard, 'w')
      : null;
    const bKingCheck = !isInDraft() && Rules.isInCheck(activeBoard, 'b', activeTerrain)
      ? Rules.findKing(activeBoard, 'b')
      : null;

    const legalMap = new Map();
    if (!isInDraft()) {
      for (let i = 0; i < legalMovesForSelected.length; i++) {
        const m = legalMovesForSelected[i];
        const key = `${m.to.r},${m.to.c}`;
        if (!legalMap.has(key)) legalMap.set(key, m);
      }
    }

    const fragment = document.createDocumentFragment();

    for (let vr = 0; vr < size; vr++) {
      for (let vc = 0; vc < size; vc++) {
        const r = flipped ? (size - 1 - vr) : vr;
        const c = flipped ? (size - 1 - vc) : vc;

        const sq = document.createElement('div');
        const isLight = (r + c) % 2 === 0;
        sq.className = `square ${isLight ? 'light' : 'dark'}`;
        sq.dataset.r = r;
        sq.dataset.c = c;

        // 棋子飛行期間暫時保留即將觸發消失的地形圖示（地雷／寶藏／剛被擊碎的碉堡）
        const animRec = !isInDraft() && activeMoveAnim ? activeMoveAnim.record : null;
        const holdMineDuringFlight = Boolean(
          animRec && animRec.triggeredMine && animRec.to.r === r && animRec.to.c === c
        );
        const holdTreasureDuringFlight = Boolean(
          animRec && animRec.collectedTreasure && animRec.to.r === r && animRec.to.c === c
        );
        const animBunkerPos = animRec && animRec.bunkerBreak ? (animRec.bunkerPos || animRec.to) : null;
        const holdBunkerDuringFlight = Boolean(
          animBunkerPos && !activeMoveAnim.bunkerImpacted && animBunkerPos.r === r && animBunkerPos.c === c
        );
        const cellTerrain = holdMineDuringFlight
          ? Config.TERRAIN_MINE
          : (holdTreasureDuringFlight
              ? Config.TERRAIN_TREASURE
              : (holdBunkerDuringFlight
                  ? Config.TERRAIN_BUNKER
                  : (activeTerrain ? activeTerrain[r][c] : null)));

        const cellPiece = activeBoard[r][c];
        if (cellTerrain === Config.TERRAIN_HILL) {
          sq.classList.add('terrain-hill');
          sq.title = '山丘（永久路障）：不可停留、不可破壞，阻擋車／象／后射線，僅騎士可跳過';
        } else if (cellTerrain === Config.TERRAIN_MINE) {
          sq.classList.add('terrain-mine');
          sq.title = '地雷：不阻擋路徑；一般棋子停留其上同歸於盡（地雷消失），國王禁止進入';
        } else if (cellTerrain === Config.TERRAIN_TREASURE) {
          sq.classList.add('terrain-treasure');
          sq.title = '寶藏：不阻擋路徑，滑行跨過不撿取；任一棋子（含國王）停留其上即拾取，寶藏消失並立即獲得 +1 補償骰';
        } else if (cellTerrain === Config.TERRAIN_BUNKER) {
          sq.classList.add('terrain-bunker');
          if (cellPiece) {
            sq.classList.add('bunker-occupied');
            if (Rules.getType(cellPiece) !== 'K') {
              sq.classList.add('bunker-shielded');
              sq.title = '碉堡（護盾生效中）：非王棋子獲一次免死保護；敵方攻擊僅擊碎碉堡並退回原格';
            } else {
              sq.title = '碉堡（國王例外）：國王進入碉堡無法獲得免死保護';
            }
          } else {
            sq.title = '碉堡：不阻擋射線；非王棋子進駐可獲一次免死保護（國王例外），遭攻擊時擊碎碉堡並令攻擊方退回原格';
          }
        } else if (cellTerrain === Config.TERRAIN_PORTAL) {
          sq.classList.add('terrain-portal');
          if (cellPiece) sq.classList.add('portal-occupied');
          sq.title = '傳送門（雙向連通對面底線）：滑行跨過不觸發；停留立即傳送至對端出口（出口有友軍禁入、有敵軍直接吃掉）';
        }

        if (isPlacePhase) {
          if (Draft.isOwnHalfRow(r, draft.activeColor, size)) {
            if (cellTerrain) {
              sq.classList.add('place-terrain-blocked');
            } else {
              sq.classList.add('place-allowed');
            }
          } else {
            sq.classList.add('place-locked');
          }
        }

        // [M3] 佈陣與空降選格時繪製半場分界線（不可越線）
        if (isPlacePhase || (!isInDraft() && airdropType)) {
          if (vr === half - 1) sq.classList.add('half-border-bottom');
          if (vr === half) sq.classList.add('half-border-top');
        }

        // [M3] 空降選格模式高亮（只允許己方半場、無棋子、無山丘／地雷）
        if (!isInDraft() && airdropType) {
          if (Rules.isValidAirdropSquare(activeBoard, r, c, state.turn, activeTerrain)) {
            sq.classList.add('airdrop-allowed');
          } else {
            sq.classList.add('airdrop-locked');
          }
        }

        if (lastMove) {
          const lastDest = lastMove.teleportTo || lastMove.to;
          if (lastMove.from.r === r && lastMove.from.c === c) sq.classList.add('last-from');
          if (lastDest.r === r && lastDest.c === c) sq.classList.add('last-to');
        }

        if (recentDropSet.has(`${r},${c}`) && activeBoard[r][c]) {
          sq.classList.add('last-airdrop');
        }

        if (!isInDraft() && lastMove && lastMove.defection
            && lastMove.defection.r === r && lastMove.defection.c === c) {
          sq.classList.add('last-defect');
        }

        if (!isInDraft() && selectedSq && selectedSq.r === r && selectedSq.c === c) {
          sq.classList.add('selected');
        }

        if ((wKingCheck && wKingCheck.r === r && wKingCheck.c === c) ||
            (bKingCheck && bKingCheck.r === r && bKingCheck.c === c)) {
          sq.classList.add('king-in-check');
        }

        if (
          cellTerrain === Config.TERRAIN_HILL ||
          cellTerrain === Config.TERRAIN_MINE ||
          cellTerrain === Config.TERRAIN_TREASURE ||
          cellTerrain === Config.TERRAIN_BUNKER ||
          cellTerrain === Config.TERRAIN_PORTAL
        ) {
          const tIcon = document.createElement('span');
          tIcon.className = 'terrain-icon';
          tIcon.innerHTML = cellTerrain === Config.TERRAIN_HILL
            ? HILL_SVG
            : (cellTerrain === Config.TERRAIN_MINE
                ? MINE_SVG
                : (cellTerrain === Config.TERRAIN_TREASURE
                    ? TREASURE_SVG
                    : (cellTerrain === Config.TERRAIN_BUNKER ? BUNKER_SVG : PORTAL_SVG)));
          sq.appendChild(tIcon);

          const tTag = document.createElement('span');
          tTag.className = 'terrain-tag';
          tTag.textContent = cellTerrain === Config.TERRAIN_HILL
            ? '山丘'
            : (cellTerrain === Config.TERRAIN_MINE
                ? '地雷'
                : (cellTerrain === Config.TERRAIN_TREASURE
                    ? '寶藏'
                    : (cellTerrain === Config.TERRAIN_BUNKER ? '碉堡' : '傳送')));
          sq.appendChild(tTag);
        }

        // 飛行期間在實際被吃格（入口門或出口門）暫時保留受害棋子，直到抵達瞬間吃除
        const animCapPos = animRec && animRec.captured ? (animRec.capturedPos || animRec.to) : null;
        const showVictim = Boolean(
          animCapPos && animCapPos.r === r && animCapPos.c === c
        );

        if (showVictim) {
          const vColor = Rules.getColor(animRec.captured);
          const vType = Rules.getType(animRec.captured);
          const victimEl = document.createElement('span');
          victimEl.className = `piece ${vColor === 'w' ? 'white' : 'black'} piece-victim`;
          victimEl.textContent = Config.PIECE_SYMBOLS[vType];
          sq.appendChild(victimEl);
        }

        const piece = cellPiece;
        if (piece) {
          const animDest = animRec ? (animRec.teleportTo || animRec.to) : null;
          const isAnimHidden = Boolean(
            animRec && (
              animRec.bunkerBreak
                ? (animRec.from.r === r && animRec.from.c === c)
                : (animDest && animDest.r === r && animDest.c === c)
            )
          );
          if (!isAnimHidden) {
            const pColor = Rules.getColor(piece);
            const pType = Rules.getType(piece);
            const isJustLanded = !animRec && landedSquareKey === `${r},${c}`;
            const pieceEl = document.createElement('span');
            pieceEl.className = `piece ${pColor === 'w' ? 'white' : 'black'}${isJustLanded ? ' piece-just-landed' : ''}`;
            pieceEl.textContent = Config.PIECE_SYMBOLS[pType];
            sq.appendChild(pieceEl);
          }
        }

        const legalMove = legalMap.get(`${r},${c}`);
        if (legalMove) {
          const hint = document.createElement('span');
          if (legalMove.triggeredMine) {
            hint.className = 'hint-mine';
          } else if (legalMove.bunkerBreak) {
            hint.className = 'hint-bunker-break';
          } else if (legalMove.teleportTo) {
            hint.className = `hint-portal${legalMove.captured ? ' is-capture' : ''}`;
          } else if (legalMove.collectedTreasure) {
            hint.className = 'hint-treasure';
          } else {
            hint.className = legalMove.captured ? 'hint-capture' : 'hint-dot';
          }
          sq.appendChild(hint);
        }

        if (vc === 0) {
          const rankLabel = document.createElement('span');
          rankLabel.className = 'coord-rank';
          rankLabel.textContent = String(size - r);
          sq.appendChild(rankLabel);
        }
        if (vr === size - 1) {
          const fileLabel = document.createElement('span');
          fileLabel.className = 'coord-file';
          fileLabel.textContent = Config.FILES[c];
          sq.appendChild(fileLabel);
        }

        fragment.appendChild(sq);
      }
    }

    el.chessBoard.innerHTML = '';
    el.chessBoard.appendChild(fragment);
  }

  /**
   * [M1 調整] 渲染右側「公開經濟面板」：組軍與對弈全程即時公開雙方點數（軍費、花費、錢包、補償骰）
   */
  function renderPublicEconomyPanel() {
    const showEconomy = variant === 'draft' || Boolean(state.economyEnabled);
    el.publicEconomyPanel.classList.toggle('hidden', !showEconomy);
    if (!showEconomy) return;

    const getSideSnapshot = (color) => {
      if (isInDraft()) {
        const done = draft.completed[color];
        if (done) {
          return {
            wallet: done.leftover || 0,
            compDice: 0,
            busted: Boolean(done.busted),
            active: false,
            openHtml: done.busted
              ? `開局 <span class="bust-inline">💥爆→${done.total}分</span> [${done.rolls.join('+')}]`
              : `開局 ${done.total} 分 [${done.rolls.join('+')}]`,
            flowHtml: `<span class="eco-open-flow">已花 ${done.spent}｜錢包留 +${done.leftover}</span>`,
            burstText: `補償骰 0｜錢包 ${done.leftover} 分`,
            burstLevel: '',
          };
        }
        if (draft.activeColor === color && draft.phase !== 'curtain') {
          const spentNow = Draft.calcCartSpent(draft.cart);
          const remNow = Math.max(0, draft.totalPts - spentNow);
          const isRolling = draft.phase === 'roll';
          return {
            wallet: isRolling ? draft.rawTotal : remNow,
            compDice: 0,
            busted: Boolean(draft.busted),
            active: true,
            openHtml: isRolling
              ? (draft.rolls.length > 0 ? `搖骰中 ${draft.rawTotal} 分 [${draft.rolls.join('+')}]` : `準備搖骰（上限 ${getActiveBudget().maxTotal}）`)
              : (draft.busted
                  ? `開局 <span class="bust-inline">💥爆→${draft.totalPts}分</span> [${draft.rolls.join('+')}]`
                  : `開局 ${draft.totalPts} 分 [${draft.rolls.join('+')}]`),
            flowHtml: isRolling
              ? '<span class="eco-open-flow">點數公開累積中</span>'
              : `<span class="eco-open-flow">已花 ${spentNow}｜預計留 +${remNow}</span>`,
            burstText: isRolling ? '陣亡補償：每死 1 棋 +1 骰' : `預計錢包 ${remNow} 分`,
            burstLevel: '',
          };
        }
        return {
          wallet: 0,
          compDice: 0,
          busted: false,
          active: false,
          openHtml: '開局：等待組軍',
          flowHtml: '<span class="eco-open-flow">花費 0｜零頭 0</span>',
          burstText: '補償骰 0｜待開戰',
          burstLevel: '',
        };
      }

      // 正式對局中：讀取 state.wallet / state.compDice / state.economy，並計算潛在爆發軍費
      const wallet = (state.wallet && state.wallet[color]) || 0;
      const compDice = (state.compDice && state.compDice[color]) || 0;
      const burst = calcBurstBudget(wallet, compDice);
      const eco = state.economy;
      const hasOpening = eco && eco.openingRolls && eco.openingRolls[color] && eco.openingRolls[color].length > 0;
      const busted = Boolean(eco && eco.openingBusted && eco.openingBusted[color]);
      const openBudget = (eco && eco.openingBudget && eco.openingBudget[color]) || 0;
      const openSpent = (eco && eco.openingSpent && eco.openingSpent[color]) || 0;
      const openLeftover = (eco && eco.openingLeftover && eco.openingLeftover[color]) ?? wallet;
      const earnedMid = (eco && eco.earnedMidgame && eco.earnedMidgame[color]) || 0;
      const spentMid = (eco && eco.spentMidgame && eco.spentMidgame[color]) || 0;

      const openHtml = hasOpening
        ? (busted
            ? `開局 <span class="bust-inline">💥爆→${openBudget}分</span> [${eco.openingRolls[color].join('+')}]`
            : `開局 ${openBudget} 分 [${eco.openingRolls[color].join('+')}]`)
        : `快照起始錢包 ${openLeftover} 分`;

      const midFlowText = `盤中 +${earnedMid} / -${spentMid}`;
      const flowHtml = hasOpening
        ? `<span class="eco-open-flow">開局花 ${openSpent} / 留 ${openLeftover}｜</span><span>${midFlowText}</span>`
        : `<span>${midFlowText}</span>`;

      const burstText = compDice > 0
        ? `潛在爆發 ${burst.min}～${burst.max} 分（均 ${burst.avg.toFixed(1)}）`
        : `補償骰 0｜即時軍費 ${wallet} 分`;
      const burstLevel = compDice > 0 ? (burst.max >= 9 ? 'high-burst' : 'has-burst') : '';

      return {
        wallet,
        compDice,
        busted,
        active: !state.gameOver && state.economyEnabled && state.turn === color,
        openHtml,
        flowHtml,
        burstText,
        burstLevel,
      };
    };

    const wSnap = getSideSnapshot('w');
    const bSnap = getSideSnapshot('b');

    el.ecoPhaseTag.textContent = isInDraft()
      ? '組軍即時公開'
      : (state.gameOver ? '終局結算' : '對局公開');

    el.walletW.textContent = `${wSnap.wallet} 分`;
    el.walletB.textContent = `${bSnap.wallet} 分`;
    el.compDiceW.textContent = `🎲${wSnap.compDice}`;
    el.compDiceB.textContent = `🎲${bSnap.compDice}`;
    el.compDiceW.classList.toggle('has-dice', wSnap.compDice > 0);
    el.compDiceB.classList.toggle('has-dice', bSnap.compDice > 0);
    el.walletWBox.classList.toggle('active', wSnap.active);
    el.walletBBox.classList.toggle('active', bSnap.active);
    el.walletWBox.classList.toggle('busted-card', wSnap.busted);
    el.walletBBox.classList.toggle('busted-card', bSnap.busted);
    el.ecoOpenW.innerHTML = wSnap.openHtml;
    el.ecoOpenB.innerHTML = bSnap.openHtml;
    el.ecoFlowW.innerHTML = wSnap.flowHtml;
    el.ecoFlowB.innerHTML = bSnap.flowHtml;

    el.ecoBurstW.textContent = wSnap.burstText;
    el.ecoBurstB.textContent = bSnap.burstText;
    el.ecoBurstW.className = `eco-burst-line${wSnap.burstLevel ? ' ' + wSnap.burstLevel : ''}`;
    el.ecoBurstB.className = `eco-burst-line${bSnap.burstLevel ? ' ' + bSnap.burstLevel : ''}`;

    // [M4] 渲染雙方戰損進度條（接近上限時亮紅警示）
    const showLoss = !isInDraft() && Boolean(state.attritionEnabled);
    el.lossBoxW.classList.toggle('hidden', !showLoss);
    el.lossBoxB.classList.toggle('hidden', !showLoss);
    el.walletWBox.classList.remove('loss-danger-card', 'loss-fatal-card');
    el.walletBBox.classList.remove('loss-danger-card', 'loss-fatal-card');

    if (showLoss) {
      const limit = state.warLossLimit || Config.WAR_LOSS_LIMIT;
      const updateLossMeter = (lossVal, boxEl, textEl, barEl, cardEl) => {
        const pct = Math.min(100, (lossVal / limit) * 100);
        const isFatal = lossVal >= limit;
        const isDanger = !isFatal && isDangerLoss(lossVal, limit);
        const isWarn = !isFatal && !isDanger && isWarnLoss(lossVal, limit);

        boxEl.classList.remove('warn', 'danger');
        if (isFatal || isDanger) boxEl.classList.add('danger');
        else if (isWarn) boxEl.classList.add('warn');

        if (isFatal) cardEl.classList.add('loss-fatal-card');
        else if (isDanger) cardEl.classList.add('loss-danger-card');

        const suffix = isFatal ? ' 🗡倒戈中' : (isDanger ? ' ⚠️' : '');
        textEl.textContent = `${lossVal} / ${limit}${suffix}`;
        barEl.style.width = `${pct.toFixed(1)}%`;
      };

      updateLossMeter((state.warLoss && state.warLoss.w) || 0, el.lossBoxW, el.lossTextW, el.lossBarW, el.walletWBox);
      updateLossMeter((state.warLoss && state.warLoss.b) || 0, el.lossBoxB, el.lossTextB, el.lossBarB, el.walletBBox);
    }
  }

  function renderMetrics() {
    renderPublicEconomyPanel();
    el.moveCountBadge.textContent = `第 ${state.history.length} 步`;
    el.evalValue.classList.remove('adv-white', 'adv-black');
    let whiteBarPercent = 50;

    if (isInDraft()) {
      el.evalValue.textContent = '0.00';
      el.evalSub.textContent = '骰子組軍階段';
      el.evalBarWhite.style.width = '50%';
      el.aiStatSub.textContent = lastAiStatText;
      return;
    }

    if (state.gameOver) {
      if (state.winner === 'w') {
        const tag = state.endReason === 'king-captured' ? '★' : '#';
        const sub = state.endReason === 'king-captured' ? '吃王獲勝' : '將死獲勝';
        el.evalValue.textContent = `白勝 ${tag}`;
        el.evalValue.classList.add('adv-white');
        el.evalSub.textContent = sub;
        whiteBarPercent = 100;
      } else if (state.winner === 'b') {
        const tag = state.endReason === 'king-captured' ? '★' : '#';
        const sub = state.endReason === 'king-captured' ? '吃王獲勝' : '將死獲勝';
        el.evalValue.textContent = `黑勝 ${tag}`;
        el.evalValue.classList.add('adv-black');
        el.evalSub.textContent = sub;
        whiteBarPercent = 0;
      } else {
        el.evalValue.textContent = '0.00';
        el.evalSub.textContent = '和局';
        whiteBarPercent = 50;
      }
    } else if (Math.abs(lastEvalCp) >= AI.MATE_SCORE - 1000) {
      el.evalValue.textContent = lastEvalCp > 0 ? '+必勝' : '-必勝';
      el.evalValue.classList.add(lastEvalCp > 0 ? 'adv-white' : 'adv-black');
      el.evalSub.textContent = '偵測到必勝路線';
      whiteBarPercent = lastEvalCp > 0 ? 98 : 2;
    } else {
      const pawns = lastEvalCp / 100;
      const sign = pawns > 0 ? '+' : '';
      el.evalValue.textContent = `${sign}${pawns.toFixed(2)}`;
      if (pawns > 0.25) el.evalValue.classList.add('adv-white');
      else if (pawns < -0.25) el.evalValue.classList.add('adv-black');
      el.evalSub.textContent = state.inCheck
        ? '目前將軍中'
        : (variant === 'draft' ? '骰子組軍對局' : '標準規則');

      const clamped = Math.max(-12, Math.min(12, pawns));
      whiteBarPercent = 50 + (clamped / (Math.abs(clamped) + 4)) * 46;
    }

    el.evalBarWhite.style.width = `${whiteBarPercent.toFixed(1)}%`;
    el.aiStatSub.textContent = lastAiStatText;
  }

  /**
   * [v6 手機版常駐介面渲染] 更新上下 HUD（錢包、補償骰、戰損）、固定高度提示條、佈陣列與底部圖示列
   */
  function renderMobileChrome() {
    const flipped = isBoardFlipped();
    const topColor = flipped ? 'w' : 'b';
    const botColor = flipped ? 'b' : 'w';
    const showEco = variant === 'draft' || Boolean(state.economyEnabled);
    const limit = state.warLossLimit || Config.WAR_LOSS_LIMIT;

    const getHudWallet = (color) => {
      if (isInDraft()) {
        if (draft.completed[color]) return draft.completed[color].leftover || 0;
        if (draft.activeColor === color) {
          return draft.phase === 'roll' ? draft.rawTotal : getRemainingPoints();
        }
        return 0;
      }
      return (state.wallet && state.wallet[color]) || 0;
    };

    const fillHudStrip = (color, stripEl, dotEl, nameEl, ecoWrapEl, walletEl, diceEl, lossEl, clockEl) => {
      dotEl.className = `clock-dot ${color === 'w' ? 'white' : 'black'}`;
      const isMe = isAiMode() && color === playerSide;
      const isAi = isAiMode() && color !== playerSide;
      nameEl.textContent = `${color === 'w' ? '白方' : '黑方'}${isMe ? ' (你)' : (isAi ? ' (AI)' : '')}`;

      const isActive = !isInDraft() && !state.gameOver && state.turn === color;
      const lossVal = !isInDraft() && state.attritionEnabled && state.warLoss ? (state.warLoss[color] || 0) : 0;
      const isDanger = !isInDraft() && state.attritionEnabled && isDangerLoss(lossVal, limit);
      const isWarn = !isInDraft() && state.attritionEnabled && !isDanger && isWarnLoss(lossVal, limit);

      stripEl.classList.toggle('is-active', isActive && !isDanger);
      stripEl.classList.toggle('is-danger', isDanger);

      ecoWrapEl.classList.toggle('hidden', !showEco);
      clockEl.classList.toggle('hidden', showEco);

      if (showEco) {
        const wVal = getHudWallet(color);
        const dVal = isInDraft() ? 0 : ((state.compDice && state.compDice[color]) || 0);
        walletEl.textContent = `💰${wVal}`;
        diceEl.textContent = `🎲${dVal}`;
        diceEl.classList.toggle('has-dice', dVal > 0);
        const lossOff = isInDraft() ? lossLimitSetting === 0 : !state.attritionEnabled;
        lossEl.classList.toggle('hidden', lossOff);
        lossEl.textContent = `戰損 ${lossVal}/${isInDraft() ? (lossLimitSetting || limit) : limit}`;
        lossEl.classList.toggle('warn', isWarn);
        lossEl.classList.toggle('danger', isDanger);
      }
    };

    fillHudStrip(
      topColor,
      el.mobileHudTop, el.mhudTopDot, el.mhudTopName, el.mhudTopEco,
      el.mhudTopWallet, el.mhudTopDice, el.mhudTopLoss, el.mhudTopClock
    );
    fillHudStrip(
      botColor,
      el.mobileHudBottom, el.mhudBotDot, el.mhudBotName, el.mhudBotEco,
      el.mhudBotWallet, el.mhudBotDice, el.mhudBotLoss, el.mhudBotClock
    );

    // 佈陣階段切換為固定高度 #mobile-place-bar（102px），非佈陣階段切回 提示條(38px)+底部圖示列(64px)
    const isPlace = draft.phase === 'place';
    el.mobilePlaceBar.classList.toggle('hidden', !isPlace);
    el.mobileActionBanner.classList.toggle('hidden', isPlace);
    el.mobileBottomBar.classList.toggle('hidden', isPlace);

    if (!isPlace) {
      const canAct = isHumanTurn() && !state.gameOver && !isAiThinking && !isCompRollingAnim;
      const inAirdrop = Boolean(airdropType && canAct);
      const inRescue = Boolean(state.rescueRequired && canAct);

      el.mobileActionBanner.classList.toggle('is-airdrop', inAirdrop);
      el.mobileActionBanner.classList.toggle('is-alert', !inAirdrop && (inRescue || midgameFeedbackType === 'alert'));
      el.btnMobileCancelAirdrop.classList.toggle('hidden', !inAirdrop);
      el.btnMobileConcedeRescue.classList.toggle('hidden', !inRescue);

      if (inAirdrop) {
        const item = Config.SHOP_ITEMS.find((it) => it.type === airdropType);
        const halfLabel = getHalfRangeLabel(state.turn, state.boardSize || boardSize);
        el.mobileBannerText.textContent = `🪂 點 ${halfLabel} 亮綠空格空降【${item ? item.label : ''}】`;
      } else if (inRescue) {
        el.mobileBannerText.textContent = '🚨 無合法步！請開 🎲 行動空降救援';
      } else if (midgameFeedback) {
        el.mobileBannerText.textContent = midgameFeedback;
      } else if (showEco) {
        el.mobileBannerText.textContent = '點棋子落子，或點下方 🎲 擲補償骰／空降';
      } else {
        el.mobileBannerText.textContent = state.inCheck ? '⚠️ 將軍中！請解將' : '標準開局對弈中';
      }

      // 底部小型圖示列（標準開局自動隱藏 行動 與 經濟戰報 鈕）
      el.btnMnavAction.classList.toggle('hidden', !showEco);
      el.btnMnavEconomy.classList.toggle('hidden', !showEco);

      const curComp = (!isInDraft() && state.compDice) ? (state.compDice[state.turn] || 0) : 0;
      const showDiceBadge = showEco && !isInDraft() && !state.gameOver && isHumanTurn() && curComp > 0;
      el.mnavDiceBadge.textContent = String(curComp);
      el.mnavDiceBadge.classList.toggle('hidden', !showDiceBadge);
      el.btnMnavAction.classList.toggle('has-alert', inRescue);
    }

    syncMobileNavActiveState();
  }

  function renderTimersOnly() {
    el.turnTimer.textContent = formatLiveTurnTimer(turnElapsedMs);

    const liveW = state.totalTimeMs.w + (!isInDraft() && !state.gameOver && state.turn === 'w' && isHumanTurn() ? turnElapsedMs : 0);
    const liveB = state.totalTimeMs.b + (!isInDraft() && !state.gameOver && state.turn === 'b' && isHumanTurn() ? turnElapsedMs : 0);

    el.totalTimeW.textContent = formatClockTotal(liveW);
    el.totalTimeB.textContent = formatClockTotal(liveB);

    const flipped = isBoardFlipped();
    el.mhudTopClock.textContent = `⏱ ${formatClockTotal(flipped ? liveW : liveB)}`;
    el.mhudBotClock.textContent = `⏱ ${formatClockTotal(flipped ? liveB : liveW)}`;

    el.clockWBox.classList.toggle('active', !isInDraft() && !state.gameOver && state.turn === 'w');
    el.clockBBox.classList.toggle('active', !isInDraft() && !state.gameOver && state.turn === 'b');
  }

  function renderHistory() {
    if (state.history.length === 0) {
      el.moveHistory.innerHTML = isInDraft()
        ? '<div class="empty-hint">請先完成骰子組軍與盲擺佈陣</div>'
        : '<div class="empty-hint">尚未落子，點擊棋子開始對局</div>';
      return;
    }

    const fragment = document.createDocumentFragment();
    const total = state.history.length;

    const buildMoveCell = (rec, isLatest) => {
      const cell = document.createElement('span');
      cell.className = 'history-cell';
      if (!rec) return cell;

      if (Array.isArray(rec.preMoveActions)) {
        const compRolls = rec.preMoveActions.filter((a) => a.type === 'comp-roll');
        if (compRolls.length > 0) {
          const sum = compRolls.reduce((s, a) => s + a.value, 0);
          const compTag = document.createElement('span');
          compTag.className = 'history-comp-tag';
          compTag.textContent = `🎲+${sum}`;
          compTag.title = `該回合移子前擲補償骰 [${compRolls.map((a) => a.value).join('+')}] = +${sum} 分`;
          cell.appendChild(compTag);
        }

        const drops = rec.preMoveActions.filter((a) => a.type === 'airdrop');
        if (drops.length > 0) {
          const dropText = drops.map((d) => d.notation).join('');
          const dropTag = document.createElement('span');
          dropTag.className = 'history-drop-tag';
          dropTag.textContent = `🪂${dropText}`;
          dropTag.title = '該回合移子前空降增援';
          cell.appendChild(dropTag);
        }
      }

      const moveSpan = document.createElement('span');
      moveSpan.className = `history-move${isLatest ? ' latest' : ''}`;
      moveSpan.textContent = rec.notation;

      const timeSpan = document.createElement('span');
      timeSpan.className = 'history-time';
      timeSpan.textContent = formatDurationShort(rec.thinkMs || 0);

      cell.appendChild(moveSpan);
      if (rec.defection) {
        const d = rec.defection;
        const tag = document.createElement('span');
        tag.className = 'history-defect-tag';
        tag.textContent = `🗡${Config.PIECE_SYMBOLS[d.from[1]]}${Rules.toAlgebraic(d.r, d.c, state.boardSize || boardSize)}`;
        tag.title = `走子後 ${d.from[0] === 'w' ? '白方' : '黑方'}回合開始，該棋倒戈`;
        cell.appendChild(tag);
      }
      cell.appendChild(timeSpan);
      return cell;
    };

    let idx = 0;
    let displayTurn = 1;
    while (idx < total) {
      const row = document.createElement('div');
      row.className = 'history-row';

      const turnNum = document.createElement('span');
      turnNum.className = 'history-turn';
      turnNum.textContent = `${displayTurn}.`;

      let whiteRec = null;
      let whiteLatest = false;
      let blackRec = null;
      let blackLatest = false;

      if (state.history[idx].prevTurn === 'w') {
        whiteRec = state.history[idx];
        whiteLatest = idx === total - 1;
        idx++;
        if (idx < total && state.history[idx].prevTurn === 'b') {
          blackRec = state.history[idx];
          blackLatest = idx === total - 1;
          idx++;
        }
      } else {
        blackRec = state.history[idx];
        blackLatest = idx === total - 1;
        idx++;
      }

      row.appendChild(turnNum);
      if (whiteRec) {
        row.appendChild(buildMoveCell(whiteRec, whiteLatest));
      } else {
        const dash = document.createElement('span');
        dash.className = 'history-cell';
        dash.innerHTML = '<span class="history-time">...</span>';
        row.appendChild(dash);
      }
      row.appendChild(buildMoveCell(blackRec, blackLatest));

      fragment.appendChild(row);
      displayTurn++;
    }

    el.moveHistory.innerHTML = '';
    el.moveHistory.appendChild(fragment);
    el.moveHistory.scrollTop = el.moveHistory.scrollHeight;
  }

  function renderCaptured() {
    const sortByValueDesc = (list) =>
      list.slice().sort((a, b) => {
        const oa = Config.CAPTURE_SORT_ORDER[a[1]] || 0;
        const ob = Config.CAPTURE_SORT_ORDER[b[1]] || 0;
        return ob - oa;
      });

    const renderGroup = (container, list, colorClass) => {
      if (list.length === 0) {
        container.innerHTML = '<span class="empty-inline">無</span>';
        return;
      }
      const sorted = sortByValueDesc(list);
      const frag = document.createDocumentFragment();
      for (let i = 0; i < sorted.length; i++) {
        const span = document.createElement('span');
        span.className = `cap-piece ${colorClass}`;
        span.textContent = Config.PIECE_SYMBOLS[sorted[i][1]];
        frag.appendChild(span);
      }
      container.innerHTML = '';
      container.appendChild(frag);
    };

    renderGroup(el.capturedWhite, state.captured.w, 'white');
    renderGroup(el.capturedBlack, state.captured.b, 'black');
    if (state.attritionEnabled && state.warLoss) {
      const limit = state.warLossLimit || Config.WAR_LOSS_LIMIT;
      el.capWhiteCount.textContent = `${state.captured.w.length} 顆 · 戰損 ${state.warLoss.w}/${limit}`;
      el.capBlackCount.textContent = `${state.captured.b.length} 顆 · 戰損 ${state.warLoss.b}/${limit}`;
    } else {
      el.capWhiteCount.textContent = String(state.captured.w.length);
      el.capBlackCount.textContent = String(state.captured.b.length);
    }

    // 計算目前「盤面實際子力差」
    const stdVal = { P: 1, N: 3, B: 3, R: 5, Q: 9, K: 0 };
    if (isInDraft()) {
      el.materialDiff.textContent = '組軍中';
      return;
    }

    const curSize = Rules.getBoardSize(state.board);
    let wMat = 0;
    let bMat = 0;
    for (let r = 0; r < curSize; r++) {
      for (let c = 0; c < curSize; c++) {
        const p = state.board[r][c];
        if (!p) continue;
        if (p[0] === 'w') wMat += stdVal[p[1]] || 0;
        else bMat += stdVal[p[1]] || 0;
      }
    }
    const diff = wMat - bMat;
    if (diff > 0) el.materialDiff.textContent = `白方盤面 +${diff}`;
    else if (diff < 0) el.materialDiff.textContent = `黑方盤面 +${Math.abs(diff)}`;
    else el.materialDiff.textContent = '子力均勢';
  }

  // --- 等比例縮放棋盤 & 雙向拖曳分隔條 --------------------------------------

  function updateBoardSize() {
    const rect = el.boardStage.getBoundingClientRect();
    const padding = isMobileViewport() ? 8 : 24;
    const maxSize = Math.floor(Math.min(rect.width - padding, rect.height - padding));
    const clamped = Math.max(200, maxSize);
    document.documentElement.style.setProperty('--board-size', `${clamped}px`);
  }

  function setupResizers() {
    const ro = new ResizeObserver(() => updateBoardSize());
    ro.observe(el.boardStage);

    // 左側垂直分隔條（僅玩家拖曳時調整左側操作欄寬度）
    el.resizerVLeft.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.resizerVLeft.setPointerCapture(e.pointerId);
      el.resizerVLeft.classList.add('active');
      document.body.classList.add('is-resizing-v');

      const onMove = (ev) => {
        const wsRect = el.workspace.getBoundingClientRect();
        const rightW = el.sidebarPane.getBoundingClientRect().width || 250;
        const newLeftWidth = ev.clientX - wsRect.left;
        const minLeft = 224;
        const maxLeft = Math.max(minLeft, wsRect.width - rightW - 300);
        const clamped = Math.max(minLeft, Math.min(maxLeft, newLeftWidth));
        document.documentElement.style.setProperty('--left-dock-width', `${Math.round(clamped)}px`);
      };

      const onUp = () => {
        el.resizerVLeft.classList.remove('active');
        document.body.classList.remove('is-resizing-v');
        el.resizerVLeft.removeEventListener('pointermove', onMove);
        el.resizerVLeft.removeEventListener('pointerup', onUp);
        el.resizerVLeft.removeEventListener('pointercancel', onUp);
      };

      el.resizerVLeft.addEventListener('pointermove', onMove);
      el.resizerVLeft.addEventListener('pointerup', onUp);
      el.resizerVLeft.addEventListener('pointercancel', onUp);
    });

    el.resizerV.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.resizerV.setPointerCapture(e.pointerId);
      el.resizerV.classList.add('active');
      document.body.classList.add('is-resizing-v');

      const onMove = (ev) => {
        const wsRect = el.workspace.getBoundingClientRect();
        const leftW = el.leftPane.classList.contains('hidden')
          ? 0
          : (el.leftPane.getBoundingClientRect().width + 10);
        const newSidebarWidth = wsRect.right - ev.clientX;
        const minSidebar = 250;
        const maxSidebar = Math.max(minSidebar, wsRect.width - leftW - 300);
        const clamped = Math.max(minSidebar, Math.min(maxSidebar, newSidebarWidth));
        document.documentElement.style.setProperty('--sidebar-width', `${Math.round(clamped)}px`);
      };

      const onUp = () => {
        el.resizerV.classList.remove('active');
        document.body.classList.remove('is-resizing-v');
        el.resizerV.removeEventListener('pointermove', onMove);
        el.resizerV.removeEventListener('pointerup', onUp);
        el.resizerV.removeEventListener('pointercancel', onUp);
      };

      el.resizerV.addEventListener('pointermove', onMove);
      el.resizerV.addEventListener('pointerup', onUp);
      el.resizerV.addEventListener('pointercancel', onUp);
    });

    el.resizerH.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      el.resizerH.setPointerCapture(e.pointerId);
      el.resizerH.classList.add('active');
      document.body.classList.add('is-resizing-h');

      const onMove = (ev) => {
        const sbRect = el.sidebarPane.getBoundingClientRect();
        const minPanelH = 120;
        const rawTopH = ev.clientY - sbRect.top;
        const maxTopH = Math.max(minPanelH, sbRect.height - minPanelH - 10);
        const clampedTopH = Math.max(minPanelH, Math.min(maxTopH, rawTopH));
        const usableH = Math.max(1, sbRect.height - 10);
        const topPct = (clampedTopH / usableH) * 100;

        el.panelTop.style.flex = `0 0 ${topPct.toFixed(2)}%`;
        el.panelBottom.style.flex = '1 1 0%';
      };

      const onUp = () => {
        el.resizerH.classList.remove('active');
        document.body.classList.remove('is-resizing-h');
        el.resizerH.removeEventListener('pointermove', onMove);
        el.resizerH.removeEventListener('pointerup', onUp);
        el.resizerH.removeEventListener('pointercancel', onUp);
      };

      el.resizerH.addEventListener('pointermove', onMove);
      el.resizerH.addEventListener('pointerup', onUp);
      el.resizerH.addEventListener('pointercancel', onUp);
    });
  }

  // --- 事件綁定與初始化 -----------------------------------------------------

  function bindEvents() {
    el.chessBoard.addEventListener('click', (e) => {
      const sq = e.target.closest('.square');
      if (!sq) return;
      handleSquareClick(parseInt(sq.dataset.r, 10), parseInt(sq.dataset.c, 10));
    });

    el.variantSelect.addEventListener('change', (e) => handleVariantChange(e.target.value));
    el.boardSizeSelect.addEventListener('change', (e) => handleBoardSizeChange(e.target.value, false));
    el.modeSelect.addEventListener('change', (e) => handleModeChange(e.target.value, false));
    el.budgetSelect.addEventListener('change', (e) => handleBudgetChange(e.target.value, false));
    el.limitSelect.addEventListener('change', (e) => handleLimitChange(e.target.value, false));
    el.mBoardSizeSelect.addEventListener('change', (e) => {
      closeMobileMenuModal();
      handleBoardSizeChange(e.target.value, false);
    });
    el.mBudgetSelect.addEventListener('change', (e) => {
      closeMobileMenuModal();
      handleBudgetChange(e.target.value, false);
    });
    el.mLimitSelect.addEventListener('change', (e) => {
      closeMobileMenuModal();
      handleLimitChange(e.target.value, false);
    });
    el.btnSideW.addEventListener('click', () => handleSideSwitch('w', false));
    el.btnSideB.addEventListener('click', () => handleSideSwitch('b', false));

    // 開局整合設定面板事件（右側對局設定 ＋ 手機折疊切換）
    el.btnDraftSetupToggle.addEventListener('click', () => {
      const collapsed = el.draftSetupPane.classList.toggle('mobile-collapsed');
      el.draftSetupToggleArrow.textContent = collapsed ? '▾' : '▴';
    });
    el.dVariantSelect.addEventListener('change', (e) => handleVariantChange(e.target.value));
    el.dBoardSizeSelect.addEventListener('change', (e) => handleBoardSizeChange(e.target.value, true));
    el.dModeSelect.addEventListener('change', (e) => handleModeChange(e.target.value, true));
    el.dBudgetSelect.addEventListener('change', (e) => handleBudgetChange(e.target.value, true));
    el.dLimitSelect.addEventListener('change', (e) => handleLimitChange(e.target.value, true));
    el.btnDSideW.addEventListener('click', () => handleSideSwitch('w', true));
    el.btnDSideB.addEventListener('click', () => handleSideSwitch('b', true));
    el.dTerrainPresetGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-preset]');
      if (!btn || !canShowDraftSetup()) return;
      const presetKey = btn.dataset.preset;
      if (!Config.TERRAIN_PRESETS[presetKey]) return;
      terrainSettings.preset = presetKey;
      refreshPreRollPreview();
    });
    el.btnRules.addEventListener('click', openRulesModal);
    el.btnSound.addEventListener('click', handleToggleSound);
    el.btnSnapshot.addEventListener('click', openSnapshotModal);
    el.btnUndo.addEventListener('click', handleUndo);
    el.btnReset.addEventListener('click', startNewMatch);

    // 骰子組軍視窗事件
    el.btnSwitchStandard.addEventListener('click', () => handleVariantChange('standard'));
    el.btnRollNext.addEventListener('click', rollGreedyNextDie);
    el.btnRollStop.addEventListener('click', handleStopRolling);
    el.btnShopRandom.addEventListener('click', handleShopRandomFill);
    el.btnShopClear.addEventListener('click', handleShopClear);
    el.btnEnterPlacement.addEventListener('click', enterPlacementPhase);

    // 左下方佈陣停靠列事件
    el.btnDockBackShop.addEventListener('click', returnToShopFromPlacement);
    el.btnDockAutoPlace.addEventListener('click', handleDockAutoPlace);
    el.btnDockClear.addEventListener('click', handleDockClear);
    el.btnDockConfirm.addEventListener('click', handleConfirmPlacement);
    el.btnCompRoll.addEventListener('click', handleCompDiceRoll);
    el.btnCompRollAll.addEventListener('click', handleCompDiceRollAll);
    el.btnAirdropCancel.addEventListener('click', () => {
      clearAirdropMode();
      setMidFeedback('已取消空降選格');
      renderBoard();
      renderDraftDock();
    });
    el.btnConcedeRescue.addEventListener('click', handleConcedeRescue);
    el.btnDockHide.addEventListener('click', () => {
      draft.battleSummaryVisible = false;
      renderDraftDock();
      requestAnimationFrame(updateBoardSize);
    });

    // PvP 開局盲擺換手遮罩事件（揭曉開戰後即為公開棋盤，對弈中不再遮擋）
    el.btnCurtainContinue.addEventListener('click', () => {
      if (draft.phase === 'curtain') {
        beginDraftForColor('b');
      }
    });

    // 升變彈窗
    el.promoCancel.addEventListener('click', closePromotionModal);
    el.promoModal.addEventListener('click', (e) => {
      if (e.target === el.promoModal) closePromotionModal();
    });

    // 盤面快照彈窗
    el.snapshotClose.addEventListener('click', closeSnapshotModal);
    el.snapshotModal.addEventListener('click', (e) => {
      if (e.target === el.snapshotModal) closeSnapshotModal();
    });

    // M5 規則速查彈窗
    el.rulesClose.addEventListener('click', closeRulesModal);
    el.rulesModal.addEventListener('click', (e) => {
      if (e.target === el.rulesModal) closeRulesModal();
    });

    // 地形設定彈窗事件
    el.btnTerrain.addEventListener('click', openTerrainModal);
    el.btnMTerrain.addEventListener('click', () => {
      closeMobileMenuModal();
      openTerrainModal();
    });
    el.terrainModalClose.addEventListener('click', closeTerrainModal);
    el.btnTerrainCancel.addEventListener('click', closeTerrainModal);
    el.btnTerrainApply.addEventListener('click', applyTerrainModalAndRestart);
    el.terrainModal.addEventListener('click', (e) => {
      if (e.target === el.terrainModal) closeTerrainModal();
    });
    el.terrainPresetGroup.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-preset]');
      if (!btn || !terrainModalDraft) return;
      const presetKey = btn.dataset.preset;
      if (!Config.TERRAIN_PRESETS[presetKey]) return;
      terrainModalDraft.preset = presetKey;
      renderTerrainModal();
    });

    // [v6 手機版分頁列、浮層關閉、固定提示列與設定選單事件]
    el.btnMobileMenu.addEventListener('click', openMobileMenuModal);
    el.btnMnavMenu.addEventListener('click', openMobileMenuModal);
    el.btnMnavAction.addEventListener('click', () => openMobileSheet('action'));
    el.btnMnavEconomy.addEventListener('click', () => openMobileSheet('economy'));
    el.btnMnavCaptured.addEventListener('click', () => openMobileSheet('captured'));

    el.btnLeftSheetClose.addEventListener('click', closeMobileSheet);
    el.btnRightSheetClose.addEventListener('click', closeMobileSheet);
    el.mobileSheetBackdrop.addEventListener('click', closeMobileSheet);

    el.btnMobileCancelAirdrop.addEventListener('click', () => {
      clearAirdropMode();
      setMidFeedback('已取消空降選格');
      renderBoard();
      renderDraftDock();
      renderMobileChrome();
    });
    el.btnMobileConcedeRescue.addEventListener('click', handleConcedeRescue);

    // 手機佈陣專用底欄按鈕
    el.btnMobilePlaceAuto.addEventListener('click', handleDockAutoPlace);
    el.btnMobilePlaceClear.addEventListener('click', handleDockClear);
    el.btnMobilePlaceShop.addEventListener('click', returnToShopFromPlacement);
    el.btnMobilePlaceConfirm.addEventListener('click', handleConfirmPlacement);

    // 手機設定選單彈窗
    el.mobileMenuClose.addEventListener('click', closeMobileMenuModal);
    el.mobileMenuModal.addEventListener('click', (e) => {
      if (e.target === el.mobileMenuModal) closeMobileMenuModal();
    });
    el.mVariantSelect.addEventListener('change', (e) => {
      closeMobileMenuModal();
      handleVariantChange(e.target.value);
    });
    el.mModeSelect.addEventListener('change', (e) => {
      closeMobileMenuModal();
      handleModeChange(e.target.value);
    });
    el.btnMSideW.addEventListener('click', () => {
      closeMobileMenuModal();
      handleSideSwitch('w');
    });
    el.btnMSideB.addEventListener('click', () => {
      closeMobileMenuModal();
      handleSideSwitch('b');
    });
    el.btnMRules.addEventListener('click', () => {
      closeMobileMenuModal();
      openRulesModal();
    });
    el.btnMSnapshot.addEventListener('click', () => {
      closeMobileMenuModal();
      openSnapshotModal();
    });
    el.btnMReset.addEventListener('click', () => {
      closeMobileMenuModal();
      startNewMatch();
    });

    // 若視窗從手機拉寬回桌面，自動清除浮層狀態避免異常定位
    window.addEventListener('resize', () => {
      if (!isMobileViewport() && activeMobileSheet) {
        closeMobileSheet();
      }
    });

    el.btnFenCopy.addEventListener('click', () => {
      if (isInDraft()) {
        setFenFeedback('組軍尚未完成，無法匯出盤面', true);
        return;
      }
      const fen = Rules.exportFEN(state);
      el.fenInput.value = fen;
      el.fenInput.select();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(fen)
          .then(() => setFenFeedback('已複製到剪貼簿！'))
          .catch(() => {
            document.execCommand('copy');
            setFenFeedback('已複製到剪貼簿！');
          });
      } else {
        document.execCommand('copy');
        setFenFeedback('已複製到剪貼簿！');
      }
    });

    el.btnFenLoad.addEventListener('click', () => {
      applyLoadedFen(el.fenInput.value, 'FEN 盤面碼');
    });

    el.btnFenDownload.addEventListener('click', () => {
      if (isInDraft()) {
        setFenFeedback('組軍尚未完成，無法匯出盤面', true);
        return;
      }
      const fen = Rules.exportFEN(state);
      const blob = new Blob([fen + '\n'], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      a.href = url;
      a.download = `chess-snapshot-${stamp}.txt`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setFenFeedback('已匯出純文字快照檔！');
    });

    el.btnFenUpload.addEventListener('click', () => {
      el.fenFileInput.value = '';
      el.fenFileInput.click();
    });

    el.fenFileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const text = String(reader.result || '').trim();
        el.fenInput.value = text;
        applyLoadedFen(text, file.name);
      };
      reader.readAsText(file, 'utf-8');
    });

    el.btnSlotSave.addEventListener('click', () => {
      if (isInDraft()) {
        setFenFeedback('請等佈陣開戰後再儲存盤面快照', true);
        return;
      }
      const fen = Rules.exportFEN(state);
      const customName = el.slotNameInput.value.trim();
      const now = new Date();
      const defaultName = `快照 ${now.getMonth() + 1}/${now.getDate()} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
      const slots = loadSavedSlots();
      slots.unshift({
        id: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 6),
        name: customName || defaultName,
        fen,
      });
      if (persistSavedSlots(slots)) {
        el.slotNameInput.value = '';
        renderSavedSlots();
        setFenFeedback('已存進瀏覽器快捷存檔槽！');
      } else {
        setFenFeedback('瀏覽器存檔空間無法寫入（可改用複製或匯出 .txt）', true);
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (airdropType) {
          clearAirdropMode();
          setMidFeedback('已取消空降選格');
          renderBoard();
          renderDraftDock();
        }
        if (activeMobileSheet) closeMobileSheet();
        if (!el.mobileMenuModal.classList.contains('hidden')) closeMobileMenuModal();
        if (!el.promoModal.classList.contains('hidden')) closePromotionModal();
        if (!el.snapshotModal.classList.contains('hidden')) closeSnapshotModal();
        if (!el.rulesModal.classList.contains('hidden')) closeRulesModal();
        if (!el.terrainModal.classList.contains('hidden')) closeTerrainModal();
      }
    });
  }

  function init() {
    applyBoardDimensionCss(boardSize);
    ensureBoardAnimLayer();
    renderPresetFens();
    bindEvents();
    setupResizers();
    updateBoardSize();
    startClockLoop();
    startNewMatch();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  return { init };
})();
