/**
 * Физический AudioWorklet-движок BMW M4 Competition (3.0L Inline-6 S58 Twin-Exhaust) + зимняя трасса:
 * - Реальная 4-тактная физика сгорания 6 цилиндров (порядок 1-5-3-6-2-4) с глубоким грудным басом (45–150 Гц)
 * - Турбулентный поток выхлопных газов, модулированный частотой вспышек (живой рычащий выхлоп без синтезаторной «пилы» и без писка электрички!)
 * - Двухтрубный акустический резонатор глушителя (comb-задержки 5.8 мс и 9.1 мс) + мягкая ламповая сатурация + реальные прострелы m4_pop.ogg
 * - Честная плавная акустика «салон / 3-е лицо»:
 *   внутри салона — плотная шумоизоляция (тёплый глубокий басовитый урчащий мотор ~0.55×) + чётко слышные дворники (wiper.ogg);
 *   снаружи (3-е лицо) — открытый мощный рык и бас выхлопных труб (1.0×) + тихие далёкие дворники
 * - Тёплый естественный звук качения шин по зимней дороге, хруста снега в дрифте и плотного сугроба
 */
export type AudioCameraPerspective = 'cockpit' | 'chase';

const ENGINE_WORKLET_CODE = `
class BmwM4EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'rpm', defaultValue: 900, minValue: 650, maxValue: 8200, automationRate: 'k-rate' },
      { name: 'throttle', defaultValue: 0.04, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
      { name: 'interior', defaultValue: 1.0, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.crankPhase = 0;
    this.rpmSmooth = 900;
    this.thrSmooth = 0.04;
    this.intSmooth = 1.0;

    // Неравномерность давления по 6 цилиндрам (порядок 1-5-3-6-2-4) для живого баритона BMW I6
    this.cylGains = [1.06, 0.94, 1.09, 0.95, 1.04, 0.92];
    this.cylDecay = [14.5, 16.2, 13.8, 15.8, 14.8, 16.5];

    // Двухтрубный акустический резонатор выхлопной системы BMW M4
    this.d1Len = Math.max(32, Math.round(sampleRate * 0.0058));
    this.d2Len = Math.max(48, Math.round(sampleRate * 0.0091));
    this.d1Buf = new Float32Array(this.d1Len);
    this.d2Buf = new Float32Array(this.d2Len);
    this.d1Idx = 0;
    this.d2Idx = 0;

    // Состояния фильтров и генератора шума (быстрый PRNG Xorshift32)
    this.rng = 0x12345678;
    this.nLp1 = 0;
    this.nLp2 = 0;
    this.subLp1 = 0;
    this.subLp2 = 0;
    this.bodyLp1 = 0;
    this.bodyLp2 = 0;
    this.hpDc = 0;
    this.prevX = 0;
    this.cab1 = 0;
    this.cab2 = 0;
    this.popEnv = 0;
    this.idlePhase = 0;
  }

  nextNoise() {
    let x = this.rng;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rng = x >>> 0;
    return (this.rng / 2147483648.0) - 1.0;
  }

  process(_inputs, outputs, parameters) {
    const out = outputs[0][0];
    if (!out) return true;

    const targetRpm = parameters.rpm[0];
    const targetThr = parameters.throttle[0];
    const targetInt = parameters.interior[0];
    const sr = sampleRate;
    const invSr = 1.0 / sr;
    const twoPi = Math.PI * 2.0;

    for (let i = 0; i < out.length; i++) {
      this.rpmSmooth += (targetRpm - this.rpmSmooth) * 0.0022;
      this.thrSmooth += (targetThr - this.thrSmooth) * 0.0035;
      this.intSmooth += (targetInt - this.intSmooth) * 0.0018;

      const thr = this.thrSmooth;
      const interior = this.intSmooth;

      // Живое дыхание холостого хода (±15 RPM на низах)
      this.idlePhase += invSr;
      const idleWobble = Math.max(0, 1.0 - (this.rpmSmooth - 850) / 1400) *
        (Math.sin(this.idlePhase * 4.5) * 14.0 + Math.sin(this.idlePhase * 10.7) * 6.0);
      const rpm = Math.max(680, this.rpmSmooth + idleWobble);
      const rpmNorm = Math.max(0, Math.min(1, (rpm - 850.0) / 6650.0));

      // 4-тактный цикл (2 оборота коленвала = 6 вспышек цилиндров)
      const cycleFreq = rpm / 120.0;
      this.crankPhase += cycleFreq * invSr;
      if (this.crankPhase >= 1.0) this.crankPhase -= 1.0;

      // 1) ЧИСТЫЙ ГЛУБОКИЙ САБ-БАС ГЛУШИТЕЛЯ (45–135 Гц) — идёт МИМО сатурации, никогда не хрипит!
      const pRad = this.crankPhase * twoPi;
      const fSub1 = Math.sin(pRad * 1.5 + 0.35);   // 1.5-й порядок BMW I6 (фирменный грудной бас!)
      const fSub2 = Math.sin(pRad * 3.0);          // 3-й порядок вспышек (основная опора выхлопа)
      const fSubDeep = Math.sin(pRad * 1.0 + 0.8); // Глубокий резонанс кузова/банки (30–90 Гц)
      const subRaw =
        fSub1 * (0.46 + thr * 0.22) +
        fSub2 * (0.34 + thr * 0.20) * (1.0 - rpmNorm * 0.30) +
        fSubDeep * (0.20 + rpmNorm * 0.24) * (0.55 + thr * 0.45);
      // Гладкий 2-полюсный ФНЧ саб-баса (~135 Гц) — чистый бархатный упругий низ
      this.subLp1 += (subRaw - this.subLp1) * 0.022;
      this.subLp2 += (this.subLp1 - this.subLp2) * 0.028;
      const cleanSub = this.subLp2 * (1.30 + thr * 0.45);

      // 2) ЖИВОЙ БАРИТОНОВЫЙ РЫК 6 ЦИЛИНДРОВ BMW M4 (160–750 Гц, БЕЗ перегруза и крика в микрофон!)
      let pulseSum = 0.0;
      for (let c = 0; c < 6; c++) {
        let age = this.crankPhase - c / 6.0;
        if (age < 0) age += 1.0;
        const sharp = this.cylDecay[c] * (0.82 + rpmNorm * 0.30);
        // Чёткая, но округлая вспышка цилиндра — даёт живой рокот рядной «шестёрки» без треска!
        const p = Math.exp(-age * sharp) * (1.0 - Math.exp(-age * 36.0));
        pulseSum += p * this.cylGains[c];
      }
      const pulseAc = (pulseSum - 0.32) * (0.68 + thr * 0.52);

      // Фирменные гармоники рядной «шестёрки» (4.5-й + 6-й порядок дают баритоновый рёв BMW)
      const fFourHalf = Math.sin(pRad * 4.5 + 0.2) * (0.12 + thr * 0.14);
      const fSixth = Math.sin(pRad * 6.0) * (0.14 + rpmNorm * 0.16) * (0.45 + thr * 0.55);
      const fNinth = Math.sin(pRad * 9.0) * (0.04 + rpmNorm * 0.08) * thr;

      // Сочный низкочастотный рокот потока выхлопных газов (только тёплая середина 150–650 Гц, без шипения!)
      const wn = this.nextNoise();
      const nAlpha = 0.024 + rpmNorm * 0.040 + thr * 0.024;
      this.nLp1 += (wn - this.nLp1) * nAlpha;
      this.nLp2 += (this.nLp1 - this.nLp2) * (nAlpha * 1.2);
      const gasGrowl = this.nLp2 * (0.36 + pulseSum * 1.25) * (0.30 + thr * 0.55);

      // Двухтрубный резонанс банки глушителя — умеренная тёплая сатурация, 0% клиппинга и никаких грязных тресков на сбросе газа!
      const bodyRaw =
        fSub2 * (0.28 + thr * 0.16) +
        fFourHalf +
        fSixth +
        fNinth +
        pulseAc +
        gasGrowl;
      const pipe = bodyRaw + this.d1Buf[this.d1Idx] * 0.24 + this.d2Buf[this.d2Idx] * 0.18;
      const warmSat = Math.tanh(pipe * (0.68 + thr * 0.34));
      this.d1Buf[this.d1Idx] = warmSat * 0.44;
      this.d2Buf[this.d2Idx] = warmSat * 0.38;
      this.d1Idx = (this.d1Idx + 1) % this.d1Len;
      this.d2Idx = (this.d2Idx + 1) % this.d2Len;

      // Тёплый 2-полюсный фильтр тела выхлопа (пропускает живой рык 180–900 Гц, режет «крикливый» верх!)
      const bCut = 0.085 + rpmNorm * 0.125 + thr * 0.075;
      this.bodyLp1 += (warmSat - this.bodyLp1) * bCut;
      this.bodyLp2 += (this.bodyLp1 - this.bodyLp2) * (bCut * 1.30);

      // Баланс: мощный чистый саб-бас + живой баритоновый рык выхлопа
      const extMix = cleanSub * 0.85 + this.bodyLp2 * (0.66 + thr * 0.32);

      // Удаление постоянной составляющей (DC-блокер)
      this.hpDc = extMix - this.prevX + 0.997 * this.hpDc;
      this.prevX = extMix;

      // Раздельная акустика: салон (комфортный глухой басовитый рокот через шумку) vs улица (полный рык и бас!)
      const cAlpha = 0.042 + rpmNorm * 0.032 + thr * 0.022;
      this.cab1 += (this.hpDc - this.cab1) * cAlpha;
      this.cab2 += (this.cab1 - this.cab2) * (cAlpha * 1.25);

      const intSig = this.cab2 * 0.52 + cleanSub * 0.36;
      const extSig = this.hpDc * 0.72;

      const mixed = extSig * (1.0 - interior) + intSig * interior;
      // Чистый студийный запас громкости (пики около -4 dB даже после +5 dB басовой полки — никакого перегруза!)
      out[i] = Math.tanh(mixed * 0.62) * 0.54;
    }

    return true;
  }
}
registerProcessor('bmw-m4-s58-engine', BmwM4EngineProcessor);
`;

export class RallyAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private engineMix: GainNode | null = null;
  private tiresMix: GainNode | null = null;

  private noiseBuffer: AudioBuffer | null = null;
  private crunchBuffer: AudioBuffer | null = null;
  private wiperBuffer: AudioBuffer | null = null;
  private crashBuffer: AudioBuffer | null = null;
  private popBuffer: AudioBuffer | null = null;
  private assetsLoading = false;

  // Физический AudioWorklet-движок BMW M4
  private engineWorklet: AudioWorkletNode | null = null;
  private workletReady = false;
  private exhaustPopBus: BiquadFilterNode | null = null;
  private exhaustPopGain: GainNode | null = null;

  // Акустика шин и дороги (салон vs улица) и сезон (зима vs дождливая осень)
  private tiresCabinFilter: BiquadFilterNode | null = null;
  private tiresCabinGain: GainNode | null = null;
  private cameraMode: AudioCameraPerspective = 'cockpit';
  private season: 'winter' | 'autumn' = 'winter';

  // Дорога, шипы, дрифт/скольжение, ледяной срыв, сугроб, пескоструй снега по аркам, ветер, воздушный впуск турбины
  private roadRollGain: GainNode | null = null;
  private roadRollFilter: BiquadFilterNode | null = null;
  private studTreadGain: GainNode | null = null;
  private studTreadFilter: BiquadFilterNode | null = null;
  private driftScrubGain: GainNode | null = null;
  private driftScrubFilter: BiquadFilterNode | null = null;
  private driftBiteGain: GainNode | null = null;
  private driftBiteFilter: BiquadFilterNode | null = null;
  private deepSnowGain: GainNode | null = null;
  private deepSnowFilter: BiquadFilterNode | null = null;
  private snowSprayGain: GainNode | null = null;
  private snowSprayFilter: BiquadFilterNode | null = null;
  private windGainNode: GainNode | null = null;
  private blizzardLowGain: GainNode | null = null;
  private blizzardLowFilter: BiquadFilterNode | null = null;
  private blizzardHowlGain: GainNode | null = null;
  private blizzardHowlFilter: BiquadFilterNode | null = null;
  private turboAirGain: GainNode | null = null;
  private turboAirFilter: BiquadFilterNode | null = null;

  // Акустика горного серпантина: эхо тоннеля, перестук деревянного моста, шум водопада, скрежет об отбойник
  private tunnelEchoGain: GainNode | null = null;
  private bridgeMasterGain: GainNode | null = null;
  private bridgeLfo: OscillatorNode | null = null;
  private waterfallGain: GainNode | null = null;
  private barrierScrapeFilter: BiquadFilterNode | null = null;
  private barrierScrapeGain: GainNode | null = null;
  private lastBarrierHitTime = 0;

  // Акустика прибрежной трассы: шум океанского прибоя с двойным LFO + редкие крики чаек
  private oceanSurfGain: GainNode | null = null;
  private oceanFoamGain: GainNode | null = null;
  private oceanSurfLfo1: OscillatorNode | null = null;
  private oceanSurfLfo2: OscillatorNode | null = null;
  private lastSeagullTime = 0;
  private oceanSurfProx = 0;

  public muted = false;
  public volMaster = 0.78;
  public volEngine = 0.72;
  public volTires = 0.95;

  // Автомагнитола (с треком по умолчанию N'to — Trauma (Worakls Remix), громкость 35%)
  private audioEl: HTMLAudioElement;
  private playlist: Array<{ name: string; url: string; isObjectUrl?: boolean }> = [
    {
      name: "N'to — Trauma (Worakls Remix)",
      url: './audio/nto-trauma-worakls-remix.mp3',
      isObjectUrl: false,
    },
  ];
  private trackIdx = 0;
  private stereoUserPaused = false;

  constructor() {
    this.audioEl = new Audio();
    this.audioEl.volume = 0.35;
    this.audioEl.preload = 'auto';
    if (this.playlist.length > 0) {
      this.audioEl.src = this.playlist[0].url;
    }
    this.audioEl.addEventListener('ended', () => this.nextTrack());
  }

  public setCameraMode(mode: AudioCameraPerspective): void {
    this.cameraMode = mode;
    this.applyCameraAcoustics();
  }

  public setSeason(season: 'winter' | 'autumn'): void {
    this.season = season;
  }

  private getInteriorAmount(): number {
    return this.cameraMode === 'cockpit' ? 1.0 : 0.0;
  }

  private applyCameraAcoustics(): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const interior = this.getInteriorAmount();

    if (this.engineWorklet) {
      const pInt = this.engineWorklet.parameters.get('interior');
      pInt?.setTargetAtTime(interior, now, 0.06);
    }

    if (this.exhaustPopBus && this.exhaustPopGain) {
      this.exhaustPopBus.frequency.setTargetAtTime(
        this.cameraMode === 'cockpit' ? 240 : 420,
        now,
        0.06,
      );
      this.exhaustPopGain.gain.setTargetAtTime(
        this.cameraMode === 'cockpit' ? 0.30 : 0.55,
        now,
        0.06,
      );
    }

    if (this.tiresCabinFilter && this.tiresCabinGain) {
      // В салоне шины и дрифт слышны отчётливо, но чуть теплее/глуше, чем снаружи на открытом воздухе!
      this.tiresCabinFilter.frequency.setTargetAtTime(
        this.cameraMode === 'cockpit' ? 2350 : 6200,
        now,
        0.08,
      );
      this.tiresCabinGain.gain.setTargetAtTime(
        this.cameraMode === 'cockpit' ? 0.90 : 1.15,
        now,
        0.08,
      );
    }
  }

  public ensureStarted(): void {
    // Автозапуск трека в магнитоле по умолчанию при первом взаимодействии (если пользователь не ставил паузу!)
    if (this.playlist.length > 0 && this.audioEl.paused && !this.stereoUserPaused) {
      if (!this.audioEl.src) {
        this.audioEl.src = this.playlist[this.trackIdx].url;
      }
      this.audioEl.muted = this.muted;
      void this.audioEl.play().catch(() => {});
    }
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Мягкий мастер-компрессор (плотный сочный низ без клиппинга)
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -8;
    compressor.knee.value = 16;
    compressor.ratio.value = 3.5;
    compressor.attack.value = 0.006;
    compressor.release.value = 0.14;
    compressor.connect(ctx.destination);

    const master = ctx.createGain();
    master.gain.value = this.muted ? 0 : this.volMaster;
    master.connect(compressor);
    this.masterGain = master;

    // === 1. ШИНА ДВИГАТЕЛЯ BMW M4 (С БАСОВЫМ УСИЛЕНИЕМ ГЛУШИТЕЛЯ) ===
    const engMix = ctx.createGain();
    engMix.gain.value = this.volEngine;
    engMix.connect(master);
    this.engineMix = engMix;

    // Тёплая басовая полка глушителя (+6.5 дБ ниже 100 Гц) + срез «крикливой» середины (-4.5 дБ на 1150 Гц)!
    const midScoop = ctx.createBiquadFilter();
    midScoop.type = 'peaking';
    midScoop.frequency.value = 1150;
    midScoop.Q.value = 1.05;
    midScoop.gain.value = -4.5;
    midScoop.connect(engMix);

    const bassBoost = ctx.createBiquadFilter();
    bassBoost.type = 'lowshelf';
    bassBoost.frequency.value = 100;
    bassBoost.gain.value = 5.5;
    bassBoost.connect(midScoop);

    // Шина для реальных хлопков выхлопа m4_pop.ogg (с учётом салон/улица)
    const popGain = ctx.createGain();
    popGain.gain.value = 0.45;
    popGain.connect(bassBoost);
    this.exhaustPopGain = popGain;

    const popFilter = ctx.createBiquadFilter();
    popFilter.type = 'lowpass';
    popFilter.frequency.value = 520;
    popFilter.connect(popGain);
    this.exhaustPopBus = popFilter;

    // Запускаем физический AudioWorklet BMW M4 S58
    if (ctx.audioWorklet) {
      const blob = new Blob([ENGINE_WORKLET_CODE], { type: 'application/javascript' });
      const url = URL.createObjectURL(blob);
      void ctx.audioWorklet
        .addModule(url)
        .then(() => {
          URL.revokeObjectURL(url);
          if (!this.ctx) return;
          const node = new AudioWorkletNode(this.ctx, 'bmw-m4-s58-engine', {
            numberOfInputs: 0,
            numberOfOutputs: 1,
            outputChannelCount: [1],
          });
          node.connect(bassBoost);
          this.engineWorklet = node;
          this.workletReady = true;
          this.applyCameraAcoustics();
        })
        .catch(() => {
          URL.revokeObjectURL(url);
        });
    }

    // === 2. ШУМОВЫЕ БУФЕРЫ ДЛЯ ШИН, ХРУСТА ЗИМНЕГО НАКАТА, ДРИФТА И УДАРОВ ===
    const noiseLen = ctx.sampleRate * 3;
    const noiseBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const data = noiseBuf.getChannelData(0);
    const crunchBuf = ctx.createBuffer(1, noiseLen, ctx.sampleRate);
    const cData = crunchBuf.getChannelData(0);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0;
    for (let i = 0; i < noiseLen; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.996 * b0 + white * 0.036;
      b1 = 0.980 * b1 + white * 0.038;
      b2 = 0.935 * b2 + white * 0.042;
      b3 = 0.820 * b3 + white * 0.055;
      const base = (b0 + b1 + b2 + b3) * 0.52;
      data[i] = Math.max(-1, Math.min(1, base + white * 0.14));

      // Зернистый буфер хруста снега, шипов и ледяной крошки под протектором!
      const grit = Math.random() < 0.028 ? (Math.random() * 2 - 1) * 0.92 : 0;
      const crackle = Math.random() < 0.005 ? (Math.random() * 2 - 1) * 1.0 : 0;
      cData[i] = Math.max(-1, Math.min(1, base * 0.65 + white * 0.24 + grit + crackle));
    }
    this.noiseBuffer = noiseBuf;
    this.crunchBuffer = crunchBuf;

    const tiresMix = ctx.createGain();
    tiresMix.gain.value = this.volTires;
    tiresMix.connect(master);
    this.tiresMix = tiresMix;

    const tiresCabinGain = ctx.createGain();
    tiresCabinGain.gain.value = 0.90;
    tiresCabinGain.connect(tiresMix);
    this.tiresCabinGain = tiresCabinGain;

    const tiresCabinFilter = ctx.createBiquadFilter();
    tiresCabinFilter.type = 'lowpass';
    tiresCabinFilter.frequency.value = 2350;
    tiresCabinFilter.connect(tiresCabinGain);
    this.tiresCabinFilter = tiresCabinFilter;

    // 2a. Плотный гул качения зимних шин по дороге (отчётливый контакт колёс с покрытием!)
    const rollSrc = ctx.createBufferSource();
    rollSrc.buffer = noiseBuf;
    rollSrc.loop = true;
    rollSrc.playbackRate.value = 0.82;
    const rollFilter = ctx.createBiquadFilter();
    rollFilter.type = 'bandpass';
    rollFilter.frequency.value = 340;
    rollFilter.Q.value = 0.55;
    const rollGain = ctx.createGain();
    rollGain.gain.value = 0;
    rollSrc.connect(rollFilter).connect(rollGain).connect(tiresCabinFilter);
    rollSrc.start();
    this.roadRollFilter = rollFilter;
    this.roadRollGain = rollGain;

    // 2a-2. Живой шелест шипов и снежной крошки протектора по укатанной зимней дороге!
    const studSrc = ctx.createBufferSource();
    studSrc.buffer = crunchBuf;
    studSrc.loop = true;
    const studFilter = ctx.createBiquadFilter();
    studFilter.type = 'bandpass';
    studFilter.frequency.value = 1450;
    studFilter.Q.value = 0.95;
    const studGain = ctx.createGain();
    studGain.gain.value = 0;
    studSrc.connect(studFilter).connect(studGain).connect(tiresCabinFilter);
    studSrc.start();
    this.studTreadFilter = studFilter;
    this.studTreadGain = studGain;

    // 2b. Выразительный хруст и боковое скольжение колёс в дрифте по снегу!
    const driftSrc = ctx.createBufferSource();
    driftSrc.buffer = crunchBuf;
    driftSrc.loop = true;
    driftSrc.playbackRate.value = 1.25;
    const driftFilter = ctx.createBiquadFilter();
    driftFilter.type = 'bandpass';
    driftFilter.frequency.value = 920;
    driftFilter.Q.value = 0.72;
    const driftGain = ctx.createGain();
    driftGain.gain.value = 0;
    driftSrc.connect(driftFilter).connect(driftGain).connect(tiresCabinFilter);
    driftSrc.start();
    this.driftScrubFilter = driftFilter;
    this.driftScrubGain = driftGain;

    // 2b-2. Характерный скрежет/писк срыва шипованной резины на твёрдом ледяном накате в крутом заносе!
    const biteSrc = ctx.createBufferSource();
    biteSrc.buffer = crunchBuf;
    biteSrc.loop = true;
    biteSrc.playbackRate.value = 1.48;
    const biteFilter = ctx.createBiquadFilter();
    biteFilter.type = 'bandpass';
    biteFilter.frequency.value = 1950;
    biteFilter.Q.value = 3.4;
    const biteGain = ctx.createGain();
    biteGain.gain.value = 0;
    biteSrc.connect(biteFilter).connect(biteGain).connect(tiresCabinFilter);
    biteSrc.start();
    this.driftBiteFilter = biteFilter;
    this.driftBiteGain = biteGain;

    // 2c. Тяжёлый рыхлый гул глубокого сугроба под днищем и колёсами
    const deepSrc = ctx.createBufferSource();
    deepSrc.buffer = crunchBuf;
    deepSrc.loop = true;
    deepSrc.playbackRate.value = 0.58;
    const deepFilter = ctx.createBiquadFilter();
    deepFilter.type = 'lowpass';
    deepFilter.frequency.value = 340;
    deepFilter.Q.value = 0.85;
    const deepGain = ctx.createGain();
    deepGain.gain.value = 0;
    deepSrc.connect(deepFilter).connect(deepGain).connect(tiresCabinFilter);
    deepSrc.start();
    this.deepSnowFilter = deepFilter;
    this.deepSnowGain = deepGain;

    // 2c-2. Снежный «пескоструй» комьев снега по колёсным аркам при буксовке в сугробе и дрифте!
    const spraySrc = ctx.createBufferSource();
    spraySrc.buffer = crunchBuf;
    spraySrc.loop = true;
    spraySrc.playbackRate.value = 1.35;
    const sprayFilter = ctx.createBiquadFilter();
    sprayFilter.type = 'bandpass';
    sprayFilter.frequency.value = 2100;
    sprayFilter.Q.value = 1.1;
    const sprayGain = ctx.createGain();
    sprayGain.gain.value = 0;
    spraySrc.connect(sprayFilter).connect(sprayGain).connect(tiresCabinFilter);
    spraySrc.start();
    this.snowSprayFilter = sprayFilter;
    this.snowSprayGain = sprayGain;

    // 2d. Мягкий ветер за окнами на скорости > 75 км/ч + атмосферная северная пурга (дышит порывами даже на стоянке!)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = noiseBuf;
    windSrc.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 260;
    windFilter.Q.value = 0.9;
    const windGain = ctx.createGain();
    windGain.gain.value = 0;
    windSrc.connect(windFilter).connect(windGain).connect(tiresCabinFilter);
    windSrc.start();
    this.windGainNode = windGain;

    // Глубокий объёмный рокот северной метели (180–380 Гц)
    const blizLowSrc = ctx.createBufferSource();
    blizLowSrc.buffer = noiseBuf;
    blizLowSrc.loop = true;
    blizLowSrc.playbackRate.value = 0.72;
    const blizLowFlt = ctx.createBiquadFilter();
    blizLowFlt.type = 'bandpass';
    blizLowFlt.frequency.value = 220;
    blizLowFlt.Q.value = 0.85;
    const blizLowGain = ctx.createGain();
    blizLowGain.gain.value = 0;
    blizLowSrc.connect(blizLowFlt).connect(blizLowGain).connect(tiresCabinFilter);
    blizLowSrc.start();
    this.blizzardLowFilter = blizLowFlt;
    this.blizzardLowGain = blizLowGain;

    // Деликатное атмосферное завывание порывов ветра пурги (480–820 Гц, без резкого свиста!)
    const blizHowlSrc = ctx.createBufferSource();
    blizHowlSrc.buffer = noiseBuf;
    blizHowlSrc.loop = true;
    blizHowlSrc.playbackRate.value = 1.12;
    const blizHowlFlt = ctx.createBiquadFilter();
    blizHowlFlt.type = 'bandpass';
    blizHowlFlt.frequency.value = 540;
    blizHowlFlt.Q.value = 3.2;
    const blizHowlGain = ctx.createGain();
    blizHowlGain.gain.value = 0;
    blizHowlSrc.connect(blizHowlFlt).connect(blizHowlGain).connect(tiresCabinFilter);
    blizHowlSrc.start();
    this.blizzardHowlFilter = blizHowlFlt;
    this.blizzardHowlGain = blizHowlGain;

    // 2e. Натуральный воздушный впуск турбины (мягкий поток воздуха, НИКАКОГО писка синуса!)
    const turboAirSrc = ctx.createBufferSource();
    turboAirSrc.buffer = noiseBuf;
    turboAirSrc.loop = true;
    const turboAirFilter = ctx.createBiquadFilter();
    turboAirFilter.type = 'bandpass';
    turboAirFilter.frequency.value = 1400;
    turboAirFilter.Q.value = 3.2;
    const turboAirGain = ctx.createGain();
    turboAirGain.gain.value = 0;
    turboAirSrc.connect(turboAirFilter).connect(turboAirGain).connect(engMix);
    turboAirSrc.start();
    this.turboAirFilter = turboAirFilter;
    this.turboAirGain = turboAirGain;

    // 2f. Стерео-реверберация (гулкое эхо) внутри скальных тоннелей от двигателя и выхлопа BMW M4
    const tunnelEchoGain = ctx.createGain();
    tunnelEchoGain.gain.value = 0;
    const delayL = ctx.createDelay(0.2);
    delayL.delayTime.value = 0.048;
    const delayR = ctx.createDelay(0.2);
    delayR.delayTime.value = 0.074;
    const fbL = ctx.createGain();
    fbL.gain.value = 0.40;
    const fbR = ctx.createGain();
    fbR.gain.value = 0.38;
    const echoLp = ctx.createBiquadFilter();
    echoLp.type = 'lowpass';
    echoLp.frequency.value = 2300;
    engMix.connect(echoLp);
    echoLp.connect(delayL);
    echoLp.connect(delayR);
    delayL.connect(fbR).connect(delayR);
    delayR.connect(fbL).connect(delayL);
    delayL.connect(tunnelEchoGain);
    delayR.connect(tunnelEchoGain);
    tunnelEchoGain.connect(master);
    this.tunnelEchoGain = tunnelEchoGain;

    // 2g. Ритмичный перестук деревянного настила горного моста (модулируется скоростью движения!)
    const bridgeSrc = ctx.createBufferSource();
    bridgeSrc.buffer = crunchBuf;
    bridgeSrc.loop = true;
    const bridgeFlt = ctx.createBiquadFilter();
    bridgeFlt.type = 'bandpass';
    bridgeFlt.frequency.value = 155;
    bridgeFlt.Q.value = 2.6;
    const bridgePulseGain = ctx.createGain();
    bridgePulseGain.gain.value = 0.55;
    const bridgeLfo = ctx.createOscillator();
    bridgeLfo.type = 'triangle';
    bridgeLfo.frequency.value = 8;
    const bridgeLfoDepth = ctx.createGain();
    bridgeLfoDepth.gain.value = 0.45;
    bridgeLfo.connect(bridgeLfoDepth).connect(bridgePulseGain.gain);
    bridgeLfo.start();
    const bridgeMasterGain = ctx.createGain();
    bridgeMasterGain.gain.value = 0;
    bridgeSrc.connect(bridgeFlt).connect(bridgePulseGain).connect(bridgeMasterGain).connect(master);
    bridgeSrc.start();
    this.bridgeMasterGain = bridgeMasterGain;
    this.bridgeLfo = bridgeLfo;

    // 2h. Шум падающего горного водопада
    const wfSrc = ctx.createBufferSource();
    wfSrc.buffer = noiseBuf;
    wfSrc.loop = true;
    const wfBody = ctx.createBiquadFilter();
    wfBody.type = 'bandpass';
    wfBody.frequency.value = 480;
    wfBody.Q.value = 0.8;
    const wfSpray = ctx.createBiquadFilter();
    wfSpray.type = 'highpass';
    wfSpray.frequency.value = 1700;
    const wfSprayG = ctx.createGain();
    wfSprayG.gain.value = 0.35;
    const waterfallGain = ctx.createGain();
    waterfallGain.gain.value = 0;
    wfSrc.connect(wfBody).connect(waterfallGain);
    wfSrc.connect(wfSpray).connect(wfSprayG).connect(waterfallGain);
    waterfallGain.connect(master);
    wfSrc.start();
    this.waterfallGain = waterfallGain;

    // 2i. Непрерывный скрежет кузова при скольжении о металлический отбойник / перила / скалу
    const scrapeSrc = ctx.createBufferSource();
    scrapeSrc.buffer = crunchBuf;
    scrapeSrc.loop = true;
    const scrapeFlt = ctx.createBiquadFilter();
    scrapeFlt.type = 'bandpass';
    scrapeFlt.frequency.value = 2150;
    scrapeFlt.Q.value = 1.9;
    const scrapeGain = ctx.createGain();
    scrapeGain.gain.value = 0;
    scrapeSrc.connect(scrapeFlt).connect(scrapeGain).connect(master);
    scrapeSrc.start();
    this.barrierScrapeFilter = scrapeFlt;
    this.barrierScrapeGain = scrapeGain;

    // 2j. Океанский прибой и пена волн для прибрежной трассы (двойное LFO-дыхание волн!)
    const surfSrc = ctx.createBufferSource();
    surfSrc.buffer = noiseBuf;
    surfSrc.loop = true;
    const surfBody = ctx.createBiquadFilter();
    surfBody.type = 'lowpass';
    surfBody.frequency.value = 340;
    surfBody.Q.value = 0.65;
    const surfSwellGain = ctx.createGain();
    surfSwellGain.gain.value = 0.55;
    const surfLfo1 = ctx.createOscillator();
    surfLfo1.type = 'sine';
    surfLfo1.frequency.value = 0.17;
    const surfLfo1Depth = ctx.createGain();
    surfLfo1Depth.gain.value = 0.28;
    surfLfo1.connect(surfLfo1Depth).connect(surfSwellGain.gain);
    surfLfo1.start();

    const surfLfo2 = ctx.createOscillator();
    surfLfo2.type = 'sine';
    surfLfo2.frequency.value = 0.29;
    const surfLfo2Depth = ctx.createGain();
    surfLfo2Depth.gain.value = 0.15;
    surfLfo2.connect(surfLfo2Depth).connect(surfSwellGain.gain);
    surfLfo2.start();

    const oceanSurfGain = ctx.createGain();
    oceanSurfGain.gain.value = 0;

    const foamSrc = ctx.createBufferSource();
    foamSrc.buffer = noiseBuf;
    foamSrc.loop = true;
    const foamShelf = ctx.createBiquadFilter();
    foamShelf.type = 'bandpass';
    foamShelf.frequency.value = 1450;
    foamShelf.Q.value = 0.7;
    const oceanFoamGain = ctx.createGain();
    oceanFoamGain.gain.value = 0;
    const foamLfoDepth = ctx.createGain();
    foamLfoDepth.gain.value = 0.18;
    surfLfo1.connect(foamLfoDepth).connect(oceanFoamGain.gain);

    surfSrc.connect(surfBody).connect(surfSwellGain).connect(oceanSurfGain).connect(master);
    foamSrc.connect(foamShelf).connect(oceanFoamGain).connect(oceanSurfGain);
    surfSrc.start();
    foamSrc.start();
    this.oceanSurfGain = oceanSurfGain;
    this.oceanFoamGain = oceanFoamGain;
    this.oceanSurfLfo1 = surfLfo1;
    this.oceanSurfLfo2 = surfLfo2;

    // === 3. ЗАГРУЗКА РЕАЛЬНЫХ СЭМПЛОВ ДВОРНИКОВ (/audio/wiper.ogg) И ЖЁСТКОГО УДАРА МЕТАЛЛА (/audio/crash.ogg) ===
    if (!this.assetsLoading) {
      this.assetsLoading = true;
      const loadOgg = async (url: string): Promise<AudioBuffer | null> => {
        try {
          const res = await fetch(url);
          if (!res.ok || !this.ctx) return null;
          const arr = await res.arrayBuffer();
          return await this.ctx.decodeAudioData(arr);
        } catch {
          return null;
        }
      };

      void loadOgg('./audio/wiper.ogg').then((wiperBuf) => {
        if (!this.ctx) return;
        if (wiperBuf) this.wiperBuffer = wiperBuf;
      });
      void loadOgg('./audio/crash.ogg').then((crashBuf) => {
        if (!this.ctx) return;
        if (crashBuf) this.crashBuffer = crashBuf;
      });
    }

    this.applyCameraAcoustics();
  }

  public update(
    rpm: number,
    throttle: number,
    speedKmh: number,
    driftIntensity: number,
    rearSlip = 0,
    snowDepth = 0,
    turboBoost = 0,
    blizzardGust = 0,
  ): void {
    if (!this.ctx) return;

    const now = this.ctx.currentTime;
    const rpmNorm = Math.max(0, Math.min(1, (rpm - 850) / 6650));

    // Передаём живые обороты, газ и режим камеры в AudioWorklet BMW M4
    if (this.engineWorklet) {
      this.engineWorklet.parameters.get('rpm')?.setTargetAtTime(rpm, now, 0.02);
      this.engineWorklet.parameters.get('throttle')?.setTargetAtTime(throttle, now, 0.03);
      this.engineWorklet.parameters.get('interior')?.setTargetAtTime(this.getInteriorAmount(), now, 0.06);
    }

    // Очень деликатный воздушный шум впуска турбин на полном бусте (без писка!)
    if (this.turboAirGain && this.turboAirFilter) {
      const airBoost = Math.max(0, turboBoost - 0.35) * throttle;
      const camMul = this.cameraMode === 'cockpit' ? 0.5 : 0.75;
      this.turboAirFilter.frequency.setTargetAtTime(1150 + rpmNorm * 1100, now, 0.05);
      this.turboAirGain.gain.setTargetAtTime(airBoost * 0.045 * camMul, now, 0.06);
    }

    // 1) Отчётливое качение зимних шин и шелест шипов по накатанной снежной трассе!
    const spdFrac = Math.min(1, speedKmh / 120);
    if (this.roadRollGain && this.roadRollFilter) {
      const rollAmp = speedKmh > 2 ? (0.06 + spdFrac * 0.34) * (1 - snowDepth * 0.25) : 0;
      this.roadRollGain.gain.setTargetAtTime(rollAmp, now, 0.045);
      this.roadRollFilter.frequency.setTargetAtTime(220 + speedKmh * 4.4, now, 0.05);
    }
    if (this.studTreadGain && this.studTreadFilter) {
      const studAmp = speedKmh > 4 ? Math.min(0.26, spdFrac * 0.24) * (1 - snowDepth * 0.65) : 0;
      this.studTreadGain.gain.setTargetAtTime(studAmp, now, 0.045);
      this.studTreadFilter.frequency.setTargetAtTime(1050 + speedKmh * 9.5, now, 0.05);
    }

    // 2) Сочное скольжение и срыв колёс в дрифте по снегу и ледяному накату!
    const slipTotal = Math.min(1, driftIntensity * 1.05 + rearSlip * 0.68);
    if (this.driftScrubGain && this.driftScrubFilter) {
      const movingFactor = Math.max(Math.min(1, speedKmh / 28), rearSlip * 0.65);
      const driftAmp =
        slipTotal > 0.05
          ? Math.min(0.68, slipTotal * movingFactor * (0.34 + spdFrac * 0.36 + snowDepth * 0.18))
          : 0;
      this.driftScrubGain.gain.setTargetAtTime(driftAmp, now, 0.035);
      this.driftScrubFilter.frequency.setTargetAtTime(
        680 + driftIntensity * 720 + speedKmh * 3.8,
        now,
        0.04,
      );
    }
    if (this.driftBiteGain && this.driftBiteFilter) {
      // Резонансный ледяной скрежет/срыв шипов при глубоком боковом дрифте на накатанном полотне
      const iceBite =
        driftIntensity > 0.16 && speedKmh > 22
          ? Math.min(0.28, (driftIntensity - 0.14) * (1 - snowDepth * 0.78) * Math.min(1, speedKmh / 65) * 0.34)
          : 0;
      this.driftBiteGain.gain.setTargetAtTime(iceBite, now, 0.035);
      this.driftBiteFilter.frequency.setTargetAtTime(1650 + driftIntensity * 650 + speedKmh * 4.5, now, 0.04);
    }

    // 3) Плотный хруст глубокого сугроба + шелест вылетающего снега по колёсным аркам!
    if (this.deepSnowGain && this.deepSnowFilter) {
      const snowMove = Math.max(Math.min(1, speedKmh / 20), rearSlip * 0.85);
      const snowAmp = snowDepth > 0.04 ? Math.min(0.56, snowDepth * snowMove * 0.58) : 0;
      this.deepSnowGain.gain.setTargetAtTime(snowAmp, now, 0.045);
      this.deepSnowFilter.frequency.setTargetAtTime(200 + snowDepth * 300 + speedKmh * 2.4, now, 0.05);
    }
    if (this.snowSprayGain && this.snowSprayFilter) {
      if (this.season === 'autumn') {
        // Характерное влажное шипение воды из-под шин по мокрому осеннему асфальту и лужам!
        const wetHiss =
          speedKmh > 12
            ? Math.min(0.42, (speedKmh / 120) * 0.24 + driftIntensity * 0.16 + snowDepth * 0.12)
            : 0;
        this.snowSprayGain.gain.setTargetAtTime(wetHiss, now, 0.045);
        this.snowSprayFilter.frequency.setTargetAtTime(1950 + speedKmh * 9.5 + driftIntensity * 650, now, 0.05);
      } else {
        const sprayAmt =
          (snowDepth > 0.05 ? snowDepth * Math.max(rearSlip, spdFrac * 0.9) * 0.36 : 0) +
          driftIntensity * spdFrac * 0.14;
        this.snowSprayGain.gain.setTargetAtTime(Math.min(0.38, sprayAmt), now, 0.045);
        this.snowSprayFilter.frequency.setTargetAtTime(1600 + rearSlip * 900 + speedKmh * 4.0, now, 0.05);
      }
    }

    // Лёгкий ветер на скорости > 70 км/ч + пурга (зимой) / шум осеннего дождя и ветра в листве (осенью)!
    const windCamMul = this.cameraMode === 'cockpit' ? 0.48 : 1.05;
    if (this.windGainNode) {
      const windAmp = Math.max(0, (speedKmh - 70) / 130) * 0.11 * windCamMul;
      this.windGainNode.gain.setTargetAtTime(windAmp, now, 0.08);
    }
    if (this.blizzardLowGain && this.blizzardLowFilter) {
      const stormBoost = blizzardGust * blizzardGust;
      if (this.season === 'autumn') {
        // Ровный уютный шум осеннего дождя по крыше и стёклам + дыхание ветра
        const rainAmp = Math.min(0.38, (0.14 + blizzardGust * 0.24) * windCamMul);
        this.blizzardLowGain.gain.setTargetAtTime(rainAmp, now, 0.12);
        this.blizzardLowFilter.frequency.setTargetAtTime(520 + blizzardGust * 480, now, 0.14);
      } else {
        const bAmp = blizzardGust > 0.02 ? Math.min(0.46, blizzardGust * 0.28 + stormBoost * 0.18) * windCamMul : 0;
        this.blizzardLowGain.gain.setTargetAtTime(bAmp, now, 0.12);
        this.blizzardLowFilter.frequency.setTargetAtTime(175 + blizzardGust * 240, now, 0.14);
      }
    }
    if (this.blizzardHowlGain && this.blizzardHowlFilter) {
      const stormBoost = blizzardGust * blizzardGust;
      if (this.season === 'autumn') {
        // Высокочастотный шелест дождя и листвы на порывах осеннего ветра
        const leafRainAmp = Math.min(0.22, (0.08 + blizzardGust * 0.14) * windCamMul);
        this.blizzardHowlGain.gain.setTargetAtTime(leafRainAmp, now, 0.14);
        this.blizzardHowlFilter.frequency.setTargetAtTime(1450 + blizzardGust * 750, now, 0.16);
      } else {
        const hAmp = blizzardGust > 0.12 ? Math.min(0.18, (blizzardGust - 0.10) * 0.11 + stormBoost * 0.08) * windCamMul : 0;
        this.blizzardHowlGain.gain.setTargetAtTime(hAmp, now, 0.16);
        this.blizzardHowlFilter.frequency.setTargetAtTime(460 + blizzardGust * 380, now, 0.18);
      }
    }
  }

  /** Глухой удар подвески / наезда на сугроб */
  public playSnowThump(strength: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted || strength < 0.06) return;
    const now = this.ctx.currentTime;
    const s = Math.min(1, strength);

    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(85, now);
    osc.frequency.exponentialRampToValueAtTime(24, now + 0.22);
    g.gain.setValueAtTime(s * 0.45, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(g).connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.27);

    const src = this.ctx.createBufferSource();
    src.buffer = this.crunchBuffer ?? this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = this.cameraMode === 'cockpit' ? 380 : 680;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(s * 0.38, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
    src.connect(flt).connect(ng).connect(this.masterGain);
    src.start(now, Math.random() * 1.5, 0.22);
  }

  private lastTreeCrashTime = -10;
  private crashShaperCurve: Float32Array<ArrayBuffer> | null = null;

  private getCrashShaperCurve(): Float32Array<ArrayBuffer> {
    if (!this.crashShaperCurve) {
      const n = 512;
      const curve = new Float32Array(new ArrayBuffer(n * 4));
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 2 - 1;
        // Плотный аналоговый перегруз удара металла (насыщает транзиент, но жёстко лимитирует пики <= 0.96 без треска!)
        curve[i] = Math.tanh(x * 3.4) * 0.96;
      }
      this.crashShaperCurve = curve;
    }
    return this.crashShaperCurve;
  }

  /** Жёсткий, натуральный автомобильный удар груды металла об дерево / столб:
   *  - Реальный 48 кГц стерео-сэмпл автоаварии (/audio/crash.ogg: сминание железа, лязг капота, разлёт осколков)
   *  - Чёткая верхняя середина (1.9 кГц) без глухого «мыла», открытая акустика в салоне и на улице
   *  - Плотный физический саб-удар 1.8-тонного кузова (135 -> 26 Гц) + падение снега с ели на крышу! */
  public playTreeCrash(strength: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted || strength < 0.05) return;
    const now = this.ctx.currentTime;
    // Защита от пулемётного повторения при трении о ствол
    if (now - this.lastTreeCrashTime < 0.22) return;
    this.lastTreeCrashTime = now;

    const s = Math.max(0.26, Math.min(1.0, strength));
    const inside = this.cameraMode === 'cockpit';
    const camMul = inside ? 1.0 : 1.16;

    // 1) Реальный сэмпл жёсткого металлического автоудара (/audio/crash.ogg)
    if (this.crashBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.crashBuffer;
      // При сильном ударе — тяжелее и ниже; при касательном — чуть резче и быстрее
      src.playbackRate.value = 0.88 + (1.0 - s) * 0.22 + (Math.random() - 0.5) * 0.08;

      // Подчёркиваем живой хруст и лязг сминаемого металла (1.9 кГц), НЕ давим верха!
      const metalPresence = this.ctx.createBiquadFilter();
      metalPresence.type = 'peaking';
      metalPresence.frequency.value = 1950;
      metalPresence.Q.value = 0.85;
      metalPresence.gain.value = inside ? 3.2 : 4.2;

      const cabinTone = this.ctx.createBiquadFilter();
      cabinTone.type = 'lowpass';
      cabinTone.frequency.value = inside ? 6400 : 16500;

      const cg = this.ctx.createGain();
      const peakGain = (0.58 + s * 0.72) * camMul;
      cg.gain.setValueAtTime(peakGain, now);
      // При слабом касании укорачиваем длинный хвост осколков, при жёстком ударе — полный краш!
      const playDur = s < 0.45 ? 0.55 + s * 1.15 : this.crashBuffer.duration / src.playbackRate.value;
      if (s < 0.45) {
        cg.gain.setValueAtTime(peakGain, now + Math.max(0.18, playDur - 0.28));
        cg.gain.exponentialRampToValueAtTime(0.001, now + playDur);
      }

      src.connect(metalPresence).connect(cabinTone).connect(cg).connect(this.masterGain);
      src.start(now, 0, playDur + 0.02);

      // Плотный физический саб-удар 1.8-тонного кузова в грудь (дополняет сэмпл низким весом!)
      const sub = this.ctx.createOscillator();
      const subG = this.ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(132, now);
      sub.frequency.exponentialRampToValueAtTime(26, now + 0.28);
      subG.gain.setValueAtTime(s * (inside ? 0.78 : 0.62), now);
      subG.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
      sub.connect(subG).connect(this.masterGain);
      sub.start(now);
      sub.stop(now + 0.36);

      // При сильном ударе — глухой удар тяжёлой снежной шапки с ели по крыше (+0.20 с)
      if (s > 0.38) {
        const roofThump = this.ctx.createOscillator();
        const rtG = this.ctx.createGain();
        roofThump.type = 'sine';
        roofThump.frequency.setValueAtTime(86, now + 0.22);
        roofThump.frequency.exponentialRampToValueAtTime(34, now + 0.38);
        rtG.gain.setValueAtTime(0.001, now + 0.20);
        rtG.gain.linearRampToValueAtTime(s * 0.36 * camMul, now + 0.25);
        rtG.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
        roofThump.connect(rtG).connect(this.masterGain);
        roofThump.start(now + 0.20);
        roofThump.stop(now + 0.44);
      }
      return;
    }

    // Фолбэк на случай, если /audio/crash.ogg ещё не успел декодироваться
    const crashBus = this.ctx.createGain();
    crashBus.gain.value = Math.min(1.35, (0.78 + s * 0.52) * camMul);
    const shaper = this.ctx.createWaveShaper();
    shaper.curve = this.getCrashShaperCurve();
    shaper.oversample = '2x';
    const outTrim = this.ctx.createGain();
    outTrim.gain.value = 0.88;
    crashBus.connect(shaper).connect(outTrim).connect(this.masterGain);

    const sub = this.ctx.createOscillator();
    const subG = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(145, now);
    sub.frequency.exponentialRampToValueAtTime(24, now + 0.34);
    subG.gain.setValueAtTime(s * 1.0, now);
    subG.gain.exponentialRampToValueAtTime(0.001, now + 0.40);
    sub.connect(subG).connect(crashBus);
    sub.start(now);
    sub.stop(now + 0.42);

    const crunch = this.ctx.createBufferSource();
    crunch.buffer = this.crunchBuffer ?? this.noiseBuffer;
    const cFlt = this.ctx.createBiquadFilter();
    cFlt.type = 'bandpass';
    cFlt.frequency.value = inside ? 2100 : 3200;
    cFlt.Q.value = 0.6;
    const cG = this.ctx.createGain();
    cG.gain.setValueAtTime(s * 1.15, now);
    cG.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    crunch.connect(cFlt).connect(cG).connect(crashBus);
    crunch.start(now, Math.random() * 1.2, 0.36);
  }

  /** Хруст и треск ломающихся веток кустарника: серия резких сухих щелчков прутиков + треск толстых веток + шорох по кузову */
  public playShrubBreak(speedMs: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const now = this.ctx.currentTime;
    const inten = Math.max(0.55, Math.min(1.0, speedMs / 13));
    const camMul = this.cameraMode === 'cockpit' ? 0.94 : 1.18;

    // 1) 10 резких сухих щелчков ломающихся деревянных веточек и прутиков (шумовой треск + древесный импульс излома!)
    for (let i = 0; i < 10; i++) {
      const t = now + i * (0.016 + Math.random() * 0.020) + Math.random() * 0.008;
      const dur = 0.022 + Math.random() * 0.022;

      const src = this.ctx.createBufferSource();
      src.buffer = this.crunchBuffer ?? this.noiseBuffer;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = 1150 + Math.random() * 1950;
      flt.Q.value = 2.8;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime((0.68 + Math.random() * 0.34) * inten * camMul, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      src.connect(flt).connect(g).connect(this.masterGain);
      src.start(t, Math.random() * 1.5, dur + 0.02);

      // Короткий сухой древесный «щёлк-треск» (мгновенный спад частоты имитирует перелом ветки)
      const snap = this.ctx.createOscillator();
      const sg = this.ctx.createGain();
      snap.type = 'triangle';
      const f0 = 640 + Math.random() * 760;
      snap.frequency.setValueAtTime(f0, t);
      snap.frequency.exponentialRampToValueAtTime(190 + Math.random() * 90, t + 0.015);
      sg.gain.setValueAtTime((0.26 + Math.random() * 0.16) * inten * camMul, t);
      sg.gain.exponentialRampToValueAtTime(0.001, t + 0.018);
      snap.connect(sg).connect(this.masterGain);
      snap.start(t);
      snap.stop(t + 0.022);
    }

    // 2) 3 более глубоких хруста толстых стеблей/веток под бампером и днищем
    for (let j = 0; j < 3; j++) {
      const t = now + 0.012 + j * (0.048 + Math.random() * 0.032);
      const src = this.ctx.createBufferSource();
      src.buffer = this.crunchBuffer ?? this.noiseBuffer;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = 460 + Math.random() * 320;
      flt.Q.value = 2.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime((0.62 + Math.random() * 0.24) * inten * camMul, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.058);
      src.connect(flt).connect(g).connect(this.masterGain);
      src.start(t, Math.random() * 1.5, 0.075);

      const wood = this.ctx.createOscillator();
      const wg = this.ctx.createGain();
      wood.type = 'triangle';
      wood.frequency.setValueAtTime(295 + Math.random() * 110, t);
      wood.frequency.exponentialRampToValueAtTime(98, t + 0.036);
      wg.gain.setValueAtTime(0.28 * inten * camMul, t);
      wg.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
      wood.connect(wg).connect(this.masterGain);
      wood.start(t);
      wood.stop(t + 0.048);
    }

    // 3) Шорох и скрежет веток и листвы по бамперу, аркам и днищу
    const brush = this.ctx.createBufferSource();
    brush.buffer = this.crunchBuffer ?? this.noiseBuffer;
    const bFlt = this.ctx.createBiquadFilter();
    bFlt.type = 'bandpass';
    bFlt.frequency.value = this.season === 'autumn' ? 1650 : 1150;
    bFlt.Q.value = 0.75;
    const bG = this.ctx.createGain();
    bG.gain.setValueAtTime(0.42 * inten * camMul, now);
    bG.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    brush.connect(bFlt).connect(bG).connect(this.masterGain);
    brush.start(now, Math.random() * 1.5, 0.36);
  }

  /** Сбитие придорожного столбика: звонкий удар по жести и металлу (как у дорожных указателей, CLANG!) */
  public playPostHit(speedMs: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const now = this.ctx.currentTime;
    const inten = Math.max(0.60, Math.min(1.0, speedMs / 14));
    const camMul = this.cameraMode === 'cockpit' ? 0.90 : 1.12;

    // 1) Жёсткий удар по металлической стойке и бамперу
    const thud = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(182, now);
    thud.frequency.exponentialRampToValueAtTime(56, now + 0.13);
    tg.gain.setValueAtTime(0.54 * inten * camMul, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
    thud.connect(tg).connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.16);

    // 2) Негармонические обертоны звенящей жести и стальной трубы столбика (428 / 718 / 1180 / 1860 / 2640 Гц!)
    for (const [freq, amp, dur] of [
      [428, 0.25, 0.38],
      [718, 0.23, 0.34],
      [1180, 0.19, 0.28],
      [1860, 0.13, 0.22],
      [2640, 0.08, 0.15],
    ] as const) {
      const m = this.ctx.createOscillator();
      const mg = this.ctx.createGain();
      m.type = 'sine';
      m.frequency.setValueAtTime(freq * (0.96 + Math.random() * 0.08), now);
      mg.gain.setValueAtTime(amp * inten * camMul, now);
      mg.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      m.connect(mg).connect(this.masterGain);
      m.start(now);
      m.stop(now + dur + 0.02);
    }

    // 3) Резкий скрежет и звон жести в момент удара
    const clash = this.ctx.createBufferSource();
    clash.buffer = this.crunchBuffer ?? this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'highpass';
    flt.frequency.value = 1220;
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.48 * inten * camMul, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.115);
    clash.connect(flt).connect(cg).connect(this.masterGain);
    clash.start(now, Math.random() * 1.5, 0.13);

    // 4) Вторичный короткий жестяной лязг отлетающего столбика по крылу/дороге (+0.125 с)
    const t2 = now + 0.125;
    for (const [freq, amp, dur] of [
      [540, 0.11, 0.18],
      [940, 0.09, 0.14],
    ] as const) {
      const b = this.ctx.createOscillator();
      const bg = this.ctx.createGain();
      b.type = 'sine';
      b.frequency.setValueAtTime(freq * (0.95 + Math.random() * 0.1), t2);
      bg.gain.setValueAtTime(amp * inten * camMul, t2);
      bg.gain.exponentialRampToValueAtTime(0.0008, t2 + dur);
      b.connect(bg).connect(this.masterGain);
      b.start(t2);
      b.stop(t2 + dur + 0.02);
    }
  }

  /** Сбитие металлического знака-шеврона: звонкий удар по листовому металлу и стальной стойке (CLANG)! */
  public playSignHit(speedMs: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const inten = Math.max(0.60, Math.min(1.0, speedMs / 14));
    const camMul = this.cameraMode === 'cockpit' ? 0.90 : 1.12;

    // 1) Удар по металлической трубе и бамперу
    const thud = this.ctx.createOscillator();
    const tg = this.ctx.createGain();
    thud.type = 'triangle';
    thud.frequency.setValueAtTime(160, now);
    thud.frequency.exponentialRampToValueAtTime(48, now + 0.14);
    tg.gain.setValueAtTime(0.55 * inten * camMul, now);
    tg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
    thud.connect(tg).connect(this.masterGain);
    thud.start(now);
    thud.stop(now + 0.17);

    // 2) Негармонические обертоны звенящего стального листа знака (368 / 614 / 1028 / 1675 Гц!)
    for (const [freq, amp, dur] of [
      [368, 0.24, 0.42],
      [614, 0.22, 0.38],
      [1028, 0.18, 0.32],
      [1675, 0.12, 0.24],
      [2390, 0.07, 0.16],
    ] as const) {
      const m = this.ctx.createOscillator();
      const mg = this.ctx.createGain();
      m.type = 'sine';
      m.frequency.setValueAtTime(freq * (0.96 + Math.random() * 0.08), now);
      mg.gain.setValueAtTime(amp * inten * camMul, now);
      mg.gain.exponentialRampToValueAtTime(0.0008, now + dur);
      m.connect(mg).connect(this.masterGain);
      m.start(now);
      m.stop(now + dur + 0.02);
    }

    // 3) Металлический скрежет удара
    const clash = this.ctx.createBufferSource();
    clash.buffer = this.crunchBuffer ?? this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'highpass';
    flt.frequency.value = 1100;
    const cg = this.ctx.createGain();
    cg.gain.setValueAtTime(0.45 * inten * camMul, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
    clash.connect(flt).connect(cg).connect(this.masterGain);
    clash.start(now, Math.random() * 1.5, 0.14);
  }

  /** Обновляет акустику окружения: эхо тоннеля, перестук досок моста, шум водопада, прибой океана и чайки */
  public setEnvironmentFactors(
    tunnelFactor: number,
    bridgeFactor: number,
    waterfallProximity: number,
    speedKmh: number,
    oceanSurfProximity = 0,
  ): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const speedMs = speedKmh / 3.6;

    if (this.tunnelEchoGain) {
      this.tunnelEchoGain.gain.setTargetAtTime(Math.max(0, Math.min(1, tunnelFactor)) * 0.62, now, 0.08);
    }
    if (this.bridgeMasterGain && this.bridgeLfo) {
      const plankRate = Math.max(3.5, Math.min(48, speedMs / 0.42));
      this.bridgeLfo.frequency.setTargetAtTime(plankRate, now, 0.06);
      const bAmp = bridgeFactor * Math.min(1, speedKmh / 55) * 0.48;
      this.bridgeMasterGain.gain.setTargetAtTime(bAmp, now, 0.06);
    }
    if (this.waterfallGain) {
      const camMul = this.cameraMode === 'cockpit' ? 0.65 : 1.0;
      const wAmp = waterfallProximity * 0.34 * (1 - tunnelFactor * 0.72) * camMul;
      this.waterfallGain.gain.setTargetAtTime(wAmp, now, 0.12);
    }
    this.oceanSurfProx = Math.max(0, Math.min(1, oceanSurfProximity));
    if (this.oceanSurfGain && this.oceanFoamGain) {
      const camMul = this.cameraMode === 'cockpit' ? 0.48 : 1.0;
      const surfAmp = this.oceanSurfProx * 0.24 * (1 - tunnelFactor * 0.78) * camMul;
      this.oceanSurfGain.gain.setTargetAtTime(surfAmp, now, 0.18);
      this.oceanFoamGain.gain.setTargetAtTime(this.oceanSurfProx * 0.22 * camMul, now, 0.18);
    }
    if (
      this.oceanSurfProx > 0.35 &&
      !this.muted &&
      this.masterGain &&
      this.oceanSurfLfo1 &&
      this.oceanSurfLfo2 &&
      now - this.lastSeagullTime > 11 + Math.random() * 7
    ) {
      this.lastSeagullTime = now;
      const camMul = this.cameraMode === 'cockpit' ? 0.42 : 0.85;
      const baseVol = (0.022 + Math.random() * 0.018) * this.oceanSurfProx * camMul;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1520;
      bp.Q.value = 2.6;
      bp.connect(this.masterGain);
      const calls = Math.random() < 0.45 ? 2 : 1;
      for (let ci = 0; ci < calls; ci++) {
        const t0 = now + ci * 0.48;
        const osc = this.ctx.createOscillator();
        const og = this.ctx.createGain();
        osc.type = 'sawtooth';
        const fHi = 1680 + Math.random() * 190;
        const fLo = 1120 + Math.random() * 160;
        osc.frequency.setValueAtTime(fHi, t0);
        osc.frequency.exponentialRampToValueAtTime(fLo, t0 + 0.38);
        og.gain.setValueAtTime(0.0001, t0);
        og.gain.linearRampToValueAtTime(baseVol, t0 + 0.07);
        og.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.41);
        osc.connect(og).connect(bp);
        osc.start(t0);
        osc.stop(t0 + 0.43);
      }
    }
  }

  /** Удар кузова о металлический отбойник, деревянные перила моста или скалу */
  public playBarrierHit(kind: 'metal' | 'wood' | 'rock', impulse: number, speedMs: number): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this.lastBarrierHitTime < 0.11) return;
    this.lastBarrierHitTime = now;

    const inten = Math.max(0.28, Math.min(1.0, Math.max(impulse, speedMs / 28)));
    const camMul = this.cameraMode === 'cockpit' ? 0.86 : 1.10;

    if (kind === 'metal') {
      const thud = this.ctx.createOscillator();
      const tg = this.ctx.createGain();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(165, now);
      thud.frequency.exponentialRampToValueAtTime(52, now + 0.13);
      tg.gain.setValueAtTime(0.55 * inten * camMul, now);
      tg.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      thud.connect(tg).connect(this.masterGain);
      thud.start(now);
      thud.stop(now + 0.16);

      for (const [freq, amp, dur] of [
        [320, 0.22, 0.34],
        [590, 0.20, 0.30],
        [1060, 0.16, 0.24],
        [1720, 0.11, 0.18],
      ] as const) {
        const m = this.ctx.createOscillator();
        const mg = this.ctx.createGain();
        m.type = 'sine';
        m.frequency.setValueAtTime(freq * (0.95 + Math.random() * 0.1), now);
        mg.gain.setValueAtTime(amp * inten * camMul, now);
        mg.gain.exponentialRampToValueAtTime(0.0008, now + dur);
        m.connect(mg).connect(this.masterGain);
        m.start(now);
        m.stop(now + dur + 0.02);
      }

      const burst = this.ctx.createBufferSource();
      burst.buffer = this.crunchBuffer ?? this.noiseBuffer;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'highpass';
      flt.frequency.value = 1350;
      const bg = this.ctx.createGain();
      bg.gain.setValueAtTime(0.46 * inten * camMul, now);
      bg.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      burst.connect(flt).connect(bg).connect(this.masterGain);
      burst.start(now, Math.random() * 1.4, 0.14);
    } else if (kind === 'wood') {
      const thud = this.ctx.createOscillator();
      const tg = this.ctx.createGain();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(138, now);
      thud.frequency.exponentialRampToValueAtTime(46, now + 0.12);
      tg.gain.setValueAtTime(0.58 * inten * camMul, now);
      tg.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      thud.connect(tg).connect(this.masterGain);
      thud.start(now);
      thud.stop(now + 0.15);

      const knock = this.ctx.createBufferSource();
      knock.buffer = this.crunchBuffer ?? this.noiseBuffer;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = 420;
      flt.Q.value = 3.0;
      const kg = this.ctx.createGain();
      kg.gain.setValueAtTime(0.52 * inten * camMul, now);
      kg.gain.exponentialRampToValueAtTime(0.001, now + 0.10);
      knock.connect(flt).connect(kg).connect(this.masterGain);
      knock.start(now, Math.random() * 1.4, 0.12);
    } else {
      const thud = this.ctx.createOscillator();
      const tg = this.ctx.createGain();
      thud.type = 'triangle';
      thud.frequency.setValueAtTime(118, now);
      thud.frequency.exponentialRampToValueAtTime(40, now + 0.15);
      tg.gain.setValueAtTime(0.62 * inten * camMul, now);
      tg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      thud.connect(tg).connect(this.masterGain);
      thud.start(now);
      thud.stop(now + 0.17);

      const crunch = this.ctx.createBufferSource();
      crunch.buffer = this.crunchBuffer ?? this.noiseBuffer;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'bandpass';
      flt.frequency.value = 760;
      flt.Q.value = 1.4;
      const cg = this.ctx.createGain();
      cg.gain.setValueAtTime(0.54 * inten * camMul, now);
      cg.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      crunch.connect(flt).connect(cg).connect(this.masterGain);
      crunch.start(now, Math.random() * 1.4, 0.18);
    }
  }

  /** Непрерывный скрежет металла / дерева / камня при скольжении бортом вдоль барьера */
  public updateBarrierScrape(
    kind: 'metal' | 'wood' | 'rock' | null,
    intensity: number,
    speedKmh: number,
  ): void {
    if (!this.ctx || !this.barrierScrapeGain || !this.barrierScrapeFilter) return;
    const now = this.ctx.currentTime;
    if (!kind || intensity <= 0.02 || speedKmh < 4 || this.muted) {
      this.barrierScrapeGain.gain.setTargetAtTime(0, now, 0.04);
      return;
    }
    const camMul = this.cameraMode === 'cockpit' ? 0.78 : 1.05;
    this.barrierScrapeFilter.frequency.setTargetAtTime(kind === 'metal' ? 2150 : 520, now, 0.03);
    this.barrierScrapeFilter.Q.setTargetAtTime(kind === 'metal' ? 1.9 : 1.1, now, 0.03);
    this.barrierScrapeGain.gain.setTargetAtTime(
      Math.min(0.42, intensity * 0.36 * camMul),
      now,
      0.03,
    );
  }

  /** Деликатный, тёплый, чисто-басовый «бум» глушителя BMW M4 на переключении и сбросе с высоких оборотов (без грязи и хрипа!) */
  public playExhaustPop(burstCount = 1): void {
    if (!this.ctx || !this.exhaustPopBus || !this.noiseBuffer || this.muted) return;
    const baseNow = this.ctx.currentTime;
    const count = Math.min(2, Math.max(1, burstCount));

    for (let k = 0; k < count; k++) {
      const t = baseNow + k * (0.095 + Math.random() * 0.04);
      // Глубокий мягкий басовый импульс банки глушителя (105 -> 48 Гц)
      const osc = this.ctx.createOscillator();
      const og = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(108 - k * 14, t);
      osc.frequency.exponentialRampToValueAtTime(48, t + 0.085);
      og.gain.setValueAtTime(0.001, t);
      og.gain.linearRampToValueAtTime(0.18 - k * 0.04, t + 0.010);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.095);
      osc.connect(og).connect(this.exhaustPopBus);
      osc.start(t);
      osc.stop(t + 0.105);

      // Очень мягкий глухой выдох воздуха в трубе (< 240 Гц)
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = 220;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(0.001, t);
      ng.gain.linearRampToValueAtTime(0.12 - k * 0.03, t + 0.012);
      ng.gain.exponentialRampToValueAtTime(0.001, t + 0.085);
      src.connect(flt).connect(ng).connect(this.exhaustPopBus);
      src.start(t, Math.random() * 1.6, 0.10);
    }
  }

  /** Мягкий «пшик» сброса давления турбины (без звона) */
  public playTurboFlutter(boost: number): void {
    if (!this.ctx || !this.exhaustPopBus || !this.noiseBuffer || this.muted || boost < 0.32) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(1600, now);
    flt.frequency.exponentialRampToValueAtTime(750, now + 0.20);
    flt.Q.value = 2.8;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(boost * 0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
    src.connect(flt).connect(g).connect(this.exhaustPopBus);
    src.start(now, Math.random() * 1.5, 0.24);
  }

  /** Механический щелчок трещотки ручника */
  public playHandbrakeClick(): void {
    if (!this.ctx || !this.masterGain || !this.noiseBuffer || this.muted) return;
    const now = this.ctx.currentTime;
    const camMul = this.cameraMode === 'cockpit' ? 1.0 : 0.22;
    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.022;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const flt = this.ctx.createBiquadFilter();
      flt.type = 'highpass';
      flt.frequency.value = 1800;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.07 * camMul, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.016);
      src.connect(flt).connect(g).connect(this.masterGain);
      src.start(t, Math.random() * 1.5, 0.02);
    }
  }

  /** Отчётливый реальный звук работы дворников (/audio/wiper.ogg) — громкий в салоне, тихий снаружи! */
  public playWiperSwipe(): void {
    if (!this.ctx || !this.masterGain || this.muted) return;
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    const now = this.ctx.currentTime;
    const camGain = this.cameraMode === 'cockpit' ? 1.10 : 0.14;

    if (this.wiperBuffer) {
      const src = this.ctx.createBufferSource();
      src.buffer = this.wiperBuffer;
      src.playbackRate.value = 0.97 + Math.random() * 0.06;

      const tone = this.ctx.createBiquadFilter();
      tone.type = 'peaking';
      tone.frequency.value = 1100;
      tone.Q.value = 0.9;
      tone.gain.value = 3.0;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.95 * camGain, now);

      src.connect(tone).connect(g).connect(this.masterGain);
      src.start(now);
    }
  }

  public applyVolumes(): void {
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : this.volMaster, this.ctx.currentTime, 0.03);
    }
    if (this.engineMix && this.ctx) {
      this.engineMix.gain.setTargetAtTime(this.volEngine, this.ctx.currentTime, 0.03);
    }
    if (this.tiresMix && this.ctx) {
      this.tiresMix.gain.setTargetAtTime(this.volTires, this.ctx.currentTime, 0.03);
    }
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    this.applyVolumes();
    this.audioEl.muted = this.muted;
    return this.muted;
  }

  public getDebugState(): {
    workletReady: boolean;
    wiperLoaded: boolean;
    crashLoaded: boolean;
    popLoaded: boolean;
    cameraMode: AudioCameraPerspective;
    interiorMix: number;
    ctxState: string;
  } {
    return {
      workletReady: this.workletReady,
      wiperLoaded: this.wiperBuffer !== null,
      crashLoaded: this.crashBuffer !== null,
      popLoaded: this.popBuffer !== null,
      cameraMode: this.cameraMode,
      interiorMix: Number(this.getInteriorAmount().toFixed(2)),
      ctxState: this.ctx?.state ?? 'uninitialized',
    };
  }

  // === АВТОМАГНИТОЛА ===
  public loadFiles(files: FileList): void {
    for (const urlItem of this.playlist) {
      if (urlItem.isObjectUrl) URL.revokeObjectURL(urlItem.url);
    }
    this.playlist = [];
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      this.playlist.push({
        name: f.name.replace(/\.[^.]+$/, ''),
        url: URL.createObjectURL(f),
        isObjectUrl: true,
      });
    }
    this.trackIdx = 0;
    this.stereoUserPaused = false;
    if (this.playlist.length > 0) {
      this.audioEl.src = this.playlist[0].url;
      void this.audioEl.play().catch(() => {});
    }
  }

  public togglePlayStereo(): void {
    if (this.playlist.length === 0) return;
    if (this.audioEl.paused) {
      this.stereoUserPaused = false;
      void this.audioEl.play().catch(() => {});
    } else {
      this.stereoUserPaused = true;
      this.audioEl.pause();
    }
  }

  public nextTrack(): void {
    if (this.playlist.length === 0) return;
    this.stereoUserPaused = false;
    this.trackIdx = (this.trackIdx + 1) % this.playlist.length;
    this.audioEl.src = this.playlist[this.trackIdx].url;
    this.audioEl.currentTime = 0;
    void this.audioEl.play().catch(() => {});
  }

  public prevTrack(): void {
    if (this.playlist.length === 0) return;
    this.stereoUserPaused = false;
    this.trackIdx = (this.trackIdx - 1 + this.playlist.length) % this.playlist.length;
    this.audioEl.src = this.playlist[this.trackIdx].url;
    this.audioEl.currentTime = 0;
    void this.audioEl.play().catch(() => {});
  }

  public setStereoVolume(v: number): void {
    this.audioEl.volume = Math.max(0, Math.min(1, v));
  }

  public getStereoInfo(): { name: string; playing: boolean; current: number; duration: number } {
    const item = this.playlist[this.trackIdx];
    return {
      name: item ? item.name : 'Файлы не загружены',
      playing: !this.audioEl.paused && !!item,
      current: this.audioEl.currentTime || 0,
      duration: Number.isFinite(this.audioEl.duration) ? this.audioEl.duration : 0,
    };
  }
}
