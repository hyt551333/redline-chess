/**
 * ============================================================================
 * audio.js — 物理質感木盤合成音效模組（Web Audio API）
 * ============================================================================
 * 捨棄電子嗶嗶聲，改以「濾波白噪音瞬態敲擊 ＋ 極短低頻木盤共鳴」合成真實下棋手感，
 * 每次觸發加入微幅隨機音色／音量變化避免機械感。
 */

window.ChessApp = window.ChessApp || {};

window.ChessApp.Audio = (function () {
  let ctx = null;
  let noiseBuffer = null;
  let muted = false;

  function ensureContext() {
    if (muted) return null;
    if (!ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      ctx = new AudioCtx();
    }
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
    if (!noiseBuffer && ctx) {
      const len = Math.floor(ctx.sampleRate * 0.6);
      noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = noiseBuffer.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }
    return ctx;
  }

  /**
   * 微幅隨機抖動（避免連續落子／擲骰聽起來像機械重播）
   */
  function jitter(base, ratio = 0.06) {
    return base * (1 + (Math.random() * 2 - 1) * ratio);
  }

  /**
   * 濾波白噪音瞬態敲擊（模擬硬木與棋盤表面接觸瞬間的「叩／喀」聲）
   */
  function playNoiseTransient({
    delay = 0,
    duration = 0.025,
    filterType = 'bandpass',
    freq = 1400,
    endFreq = null,
    q = 1.6,
    gain = 0.28,
    attack = 0.0015,
  }) {
    const audioCtx = ensureContext();
    if (!audioCtx || !noiseBuffer) return;

    const now = audioCtx.currentTime + delay;
    const src = audioCtx.createBufferSource();
    src.buffer = noiseBuffer;
    const maxOffset = Math.max(0, noiseBuffer.duration - duration - 0.03);
    const offset = maxOffset > 0 ? Math.random() * maxOffset : 0;

    const filter = audioCtx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.setValueAtTime(Math.max(40, freq), now);
    if (endFreq && endFreq !== freq) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + duration);
    }
    filter.Q.setValueAtTime(q, now);

    const amp = audioCtx.createGain();
    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + attack);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    src.connect(filter);
    filter.connect(amp);
    amp.connect(audioCtx.destination);

    src.start(now, offset, duration + 0.015);
  }

  /**
   * 極短低頻木盤共鳴（模擬實木棋盤腔體被敲擊時的低沉回響）
   */
  function playWoodResonance({
    delay = 0,
    freq = 185,
    endFreq = 82,
    duration = 0.06,
    type = 'triangle',
    cutoff = 480,
    gain = 0.24,
  }) {
    const audioCtx = ensureContext();
    if (!audioCtx) return;

    const now = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const lpf = audioCtx.createBiquadFilter();
    const amp = audioCtx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(25, freq), now);
    if (endFreq && endFreq !== freq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(25, endFreq), now + duration);
    }

    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(cutoff, now);
    lpf.Q.setValueAtTime(0.9, now);

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + 0.0025);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(lpf);
    lpf.connect(amp);
    amp.connect(audioCtx.destination);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  /**
   * 低通濾波溫潤木質和弦（用於將軍、升變、終局狀態提示，絕不刺耳）
   */
  function playWarmResonantTone({
    freq,
    endFreq = null,
    delay = 0,
    duration = 0.28,
    cutoff = 980,
    gain = 0.11,
    attack = 0.014,
  }) {
    const audioCtx = ensureContext();
    if (!audioCtx) return;

    const now = audioCtx.currentTime + delay;
    const oscMain = audioCtx.createOscillator();
    const oscSub = audioCtx.createOscillator();
    const lpf = audioCtx.createBiquadFilter();
    const amp = audioCtx.createGain();
    const subGain = audioCtx.createGain();

    oscMain.type = 'triangle';
    oscMain.frequency.setValueAtTime(freq, now);
    oscSub.type = 'sine';
    oscSub.frequency.setValueAtTime(freq * 0.5, now);

    if (endFreq && endFreq !== freq) {
      oscMain.frequency.exponentialRampToValueAtTime(Math.max(30, endFreq), now + duration);
      oscSub.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq * 0.5), now + duration);
    }

    subGain.gain.setValueAtTime(0.38, now);

    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(cutoff, now);
    lpf.Q.setValueAtTime(0.7, now);

    amp.gain.setValueAtTime(0.0001, now);
    amp.gain.linearRampToValueAtTime(gain, now + attack);
    amp.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    oscMain.connect(lpf);
    oscSub.connect(subGain);
    subGain.connect(lpf);
    lpf.connect(amp);
    amp.connect(audioCtx.destination);

    oscMain.start(now);
    oscSub.start(now);
    oscMain.stop(now + duration + 0.03);
    oscSub.stop(now + duration + 0.03);
  }

  // --- 核心木盤落子原語 -----------------------------------------------------

  /**
   * 紮實短促的木頭落盤「叩」聲
   */
  function triggerWoodTap(delay = 0, weight = 1.0) {
    // 1. 表層硬木接觸高頻瞬態
    playNoiseTransient({
      delay,
      duration: jitter(0.014, 0.12),
      filterType: 'bandpass',
      freq: jitter(2350, 0.08),
      q: 2.1,
      gain: jitter(0.16 * weight, 0.08),
    });
    // 2. 中頻木塊紮實敲擊主體
    playNoiseTransient({
      delay,
      duration: jitter(0.026, 0.1),
      filterType: 'bandpass',
      freq: jitter(1120, 0.08),
      endFreq: jitter(640, 0.08),
      q: 1.35,
      gain: jitter(0.32 * weight, 0.07),
    });
    // 3. 極短低頻實木棋盤腔體共鳴
    playWoodResonance({
      delay,
      freq: jitter(188, 0.06),
      endFreq: jitter(78, 0.07),
      duration: jitter(0.058, 0.08),
      type: 'triangle',
      cutoff: jitter(460, 0.08),
      gain: jitter(0.26 * weight, 0.06),
    });
  }

  /**
   * 吃子雙段聲：棋子互撞清脆「喀」＋ 重壓落盤厚重「嗒」
   */
  function triggerWoodCapture(delay = 0) {
    // 第一段：棋子互撞清脆「喀」
    playNoiseTransient({
      delay,
      duration: jitter(0.016, 0.1),
      filterType: 'bandpass',
      freq: jitter(2550, 0.07),
      endFreq: jitter(1600, 0.07),
      q: 2.5,
      gain: jitter(0.28, 0.07),
    });
    playWoodResonance({
      delay,
      freq: jitter(420, 0.07),
      endFreq: jitter(215, 0.07),
      duration: 0.024,
      type: 'triangle',
      cutoff: 1050,
      gain: jitter(0.15, 0.07),
    });

    // 第二段（38ms 後）：重壓落盤厚重「嗒」
    const thudDelay = delay + jitter(0.038, 0.12);
    playNoiseTransient({
      delay: thudDelay,
      duration: jitter(0.034, 0.08),
      filterType: 'bandpass',
      freq: jitter(960, 0.07),
      endFreq: jitter(480, 0.08),
      q: 1.15,
      gain: jitter(0.38, 0.06),
    });
    playWoodResonance({
      delay: thudDelay,
      freq: jitter(154, 0.06),
      endFreq: jitter(62, 0.06),
      duration: jitter(0.082, 0.08),
      type: 'triangle',
      cutoff: jitter(390, 0.08),
      gain: jitter(0.34, 0.06),
    });
  }

  // --- 對外公開音效函式 -----------------------------------------------------

  // 1. 一般落子：紮實木頭「叩」
  function playMove() {
    triggerWoodTap(0, 1.0);
  }

  // 2. 吃子：清脆互撞「喀」＋ 重壓落盤「嗒」
  function playCapture() {
    triggerWoodCapture(0);
  }

  // 3. 將軍：木質落盤聲 ＋ 低通溫潤緊張低頻雙音共鳴
  function playCheck(isCapture = false) {
    if (isCapture) triggerWoodCapture(0);
    else triggerWoodTap(0, 1.08);

    const baseDelay = isCapture ? 0.05 : 0.02;
    playWarmResonantTone({
      freq: jitter(293.66, 0.008), // D4
      delay: baseDelay,
      duration: 0.22,
      cutoff: 920,
      gain: 0.11,
      attack: 0.012,
    });
    playWarmResonantTone({
      freq: jitter(440.0, 0.008), // A4（純五度警示感，低通濾波溫潤不刺耳）
      delay: baseDelay + 0.075,
      duration: 0.26,
      cutoff: 1020,
      gain: 0.105,
      attack: 0.014,
    });
  }

  // 4. 兵升變：木質落盤聲 ＋ 上行溫潤木琴和弦
  function playPromote(isCapture = false) {
    if (isCapture) triggerWoodCapture(0);
    else triggerWoodTap(0, 1.05);

    const start = isCapture ? 0.055 : 0.025;
    const notes = [261.63, 329.63, 392.0]; // C4 - E4 - G4
    for (let i = 0; i < notes.length; i++) {
      playWarmResonantTone({
        freq: notes[i],
        delay: start + i * 0.06,
        duration: i === 2 ? 0.34 : 0.2,
        cutoff: 1120,
        gain: i === 2 ? 0.115 : 0.095,
        attack: 0.012,
      });
    }
  }

  // 5. 終局：厚重木盤落子 ＋ 溫潤低頻終止和弦
  function playGameOver(isDraw = false, isCapture = false) {
    if (isCapture) triggerWoodCapture(0);
    else triggerWoodTap(0, 1.15);

    const start = isCapture ? 0.065 : 0.03;
    if (isDraw) {
      // 和局：溫潤沉靜的下行開放和弦
      playWarmResonantTone({ freq: 293.66, delay: start, duration: 0.34, cutoff: 820, gain: 0.095 });
      playWarmResonantTone({ freq: 220.0, delay: start + 0.05, duration: 0.36, cutoff: 760, gain: 0.09 });
      playWarmResonantTone({ freq: 261.63, delay: start + 0.16, duration: 0.42, cutoff: 800, gain: 0.095 });
    } else {
      // 勝局：飽滿低頻木質大三和弦（C3 - G3 - C4 - E4）
      const chord = [130.81, 196.0, 261.63, 329.63];
      for (let i = 0; i < chord.length; i++) {
        playWarmResonantTone({
          freq: chord[i],
          delay: start + i * 0.055,
          duration: 0.48 - i * 0.04,
          cutoff: 980,
          gain: i === 0 ? 0.12 : 0.095,
          attack: 0.018,
        });
      }
    }
  }

  // 6. 搖骰：木骰在桌面連續彈跳 4 下的清脆喀啦聲（與 300ms 3D 翻滾動畫同步落定）
  function playDiceRoll() {
    const bounces = [
      { delay: 0.0,   gain: 1.0,  pitch: 1.05 },
      { delay: 0.092, gain: 0.82, pitch: 0.96 },
      { delay: 0.178, gain: 0.62, pitch: 1.08 },
      { delay: 0.256, gain: 0.48, pitch: 0.93 },
    ];

    for (let i = 0; i < bounces.length; i++) {
      const b = bounces[i];
      const d = b.delay + (i === 0 ? 0 : (Math.random() * 0.012 - 0.006));
      // 清脆硬木骰角敲擊桌面
      playNoiseTransient({
        delay: Math.max(0, d),
        duration: jitter(0.015, 0.12),
        filterType: 'bandpass',
        freq: jitter(2300 * b.pitch, 0.09),
        endFreq: jitter(1350 * b.pitch, 0.09),
        q: 2.5,
        gain: jitter(0.24 * b.gain, 0.08),
      });
      // 木骰本體空心彈跳共鳴
      playWoodResonance({
        delay: Math.max(0, d),
        freq: jitter(540 * b.pitch, 0.09),
        endFreq: jitter(260 * b.pitch, 0.09),
        duration: jitter(0.022, 0.12),
        type: 'triangle',
        cutoff: 1200,
        gain: jitter(0.14 * b.gain, 0.08),
      });
    }
  }

  // 7. 商店買棋：輕脆木籌碼碰擊聲
  function playBuy() {
    playNoiseTransient({
      delay: 0,
      duration: 0.012,
      filterType: 'bandpass',
      freq: jitter(2700, 0.08),
      q: 2.8,
      gain: 0.17,
    });
    playWoodResonance({
      delay: 0.008,
      freq: jitter(460, 0.05),
      endFreq: jitter(340, 0.05),
      duration: 0.032,
      type: 'triangle',
      cutoff: 950,
      gain: 0.11,
    });
  }

  // 8. 佈陣放棋：輕巧木頭落盤聲
  function playPlace() {
    triggerWoodTap(0, 0.82);
  }

  // 9. 揭曉開戰：木盤雙叩 ＋ 溫潤開局和弦
  function playReveal() {
    triggerWoodTap(0, 0.9);
    const notes = [196.0, 246.94, 293.66]; // G3 - B3 - D4
    for (let i = 0; i < notes.length; i++) {
      playWarmResonantTone({
        freq: notes[i],
        delay: 0.03 + i * 0.065,
        duration: 0.3,
        cutoff: 960,
        gain: 0.095,
      });
    }
  }

  // 10. 貪婪骰爆牌：沉重悶擊木桌 ＋ 低頻下行共鳴
  function playBust() {
    playNoiseTransient({
      delay: 0,
      duration: 0.055,
      filterType: 'lowpass',
      freq: 620,
      endFreq: 180,
      q: 1.0,
      gain: 0.36,
    });
    playWoodResonance({
      delay: 0,
      freq: 148,
      endFreq: 56,
      duration: 0.18,
      type: 'triangle',
      cutoff: 360,
      gain: 0.32,
    });
    playWarmResonantTone({
      freq: 185,
      endFreq: 118,
      delay: 0.03,
      duration: 0.26,
      cutoff: 520,
      gain: 0.11,
    });
  }

  // 11. 踩雷同歸於盡：低通轟鳴爆破 ＋ 棋盤悶震
  function playMineExplode() {
    playNoiseTransient({
      delay: 0,
      duration: 0.28,
      filterType: 'lowpass',
      freq: 780,
      endFreq: 95,
      q: 1.2,
      gain: 0.42,
      attack: 0.002,
    });
    playNoiseTransient({
      delay: 0.015,
      duration: 0.09,
      filterType: 'bandpass',
      freq: 1650,
      endFreq: 520,
      q: 1.4,
      gain: 0.2,
    });
    playWoodResonance({
      delay: 0,
      freq: 118,
      endFreq: 34,
      duration: 0.26,
      type: 'sine',
      cutoff: 260,
      gain: 0.38,
    });
  }

  // 12. 盤中空降增援：極短破風聲後紮實落盤「叩」
  function playAirdrop() {
    playNoiseTransient({
      delay: 0,
      duration: 0.07,
      filterType: 'bandpass',
      freq: 950,
      endFreq: 340,
      q: 1.5,
      gain: 0.14,
      attack: 0.008,
    });
    triggerWoodTap(0.058, 1.08);
  }

  // 13. 拾取寶藏：溫潤木琴雙音上行提示音（G4 → C5，附微幅木槌瞬態）
  function playTreasure() {
    const notes = [
      { delay: 0.028, freq: jitter(392.0, 0.008),  duration: 0.22, cutoff: 1180, gain: 0.115 }, // G4
      { delay: 0.112, freq: jitter(523.25, 0.008), duration: 0.30, cutoff: 1320, gain: 0.125 }, // C5
    ];
    for (let i = 0; i < notes.length; i++) {
      const n = notes[i];
      playNoiseTransient({
        delay: n.delay,
        duration: 0.011,
        filterType: 'bandpass',
        freq: jitter(1950, 0.08),
        q: 2.6,
        gain: 0.09,
      });
      playWarmResonantTone({
        freq: n.freq,
        delay: n.delay,
        duration: n.duration,
        cutoff: n.cutoff,
        gain: n.gain,
        attack: 0.006,
      });
    }
  }

  // 14. 擊碎碉堡：厚實盾擊撞擊 ＋ 石磚碎裂悶響
  function playBunkerBreak() {
    // 1. 重盾撞擊低頻悶響
    playWoodResonance({
      delay: 0,
      freq: jitter(138, 0.06),
      endFreq: jitter(46, 0.06),
      duration: 0.17,
      type: 'triangle',
      cutoff: 340,
      gain: 0.36,
    });
    // 2. 第一波盾面硬裂瞬態
    playNoiseTransient({
      delay: 0.004,
      duration: 0.055,
      filterType: 'bandpass',
      freq: jitter(1520, 0.08),
      endFreq: jitter(560, 0.08),
      q: 1.4,
      gain: 0.30,
      attack: 0.002,
    });
    // 3. 34ms 後石塊崩落碎裂餘韻
    playNoiseTransient({
      delay: 0.034,
      duration: 0.12,
      filterType: 'bandpass',
      freq: jitter(2150, 0.08),
      endFreq: jitter(780, 0.08),
      q: 1.25,
      gain: 0.21,
      attack: 0.003,
    });
    playNoiseTransient({
      delay: 0.018,
      duration: 0.16,
      filterType: 'lowpass',
      freq: 520,
      endFreq: 135,
      q: 1.0,
      gain: 0.28,
      attack: 0.003,
    });
  }

  // 15. 傳送門躍遷：短促低通雙頻滑音 ＋ 落地木盤聲
  function playTeleport(isCapture = false) {
    playNoiseTransient({
      delay: 0,
      duration: 0.08,
      filterType: 'bandpass',
      freq: jitter(620, 0.08),
      endFreq: jitter(1480, 0.08),
      q: 2.0,
      gain: 0.14,
      attack: 0.006,
    });
    playWarmResonantTone({
      freq: jitter(260, 0.02),
      endFreq: jitter(520, 0.02),
      delay: 0,
      duration: 0.11,
      cutoff: 1100,
      gain: 0.1,
      attack: 0.008,
    });
    if (isCapture) triggerWoodCapture(0.065);
    else triggerWoodTap(0.065, 1.02);
  }

  function isMuted() { return muted; }
  function setMuted(val) { muted = Boolean(val); }
  function toggleMute() { muted = !muted; return muted; }

  return {
    playMove,
    playCapture,
    playCheck,
    playPromote,
    playGameOver,
    playDiceRoll,
    playBuy,
    playPlace,
    playReveal,
    playBust,
    playMineExplode,
    playAirdrop,
    playTreasure,
    playBunkerBreak,
    playTeleport,
    isMuted,
    setMuted,
    toggleMute,
  };
})();
