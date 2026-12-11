/**
 * ============================================================================
 * ARQUIVO: src/presentation/audio/SoundEffects.ts
 * CAMADA: presentation/audio (Síntese Procedural de Efeitos Sonoros)
 * RESPONSABILIDADE: Sintetizar sons leves de combate (choque metálico de espadas,
 *                   bloqueio seco de escudo e acerto no corpo) via Web Audio API
 *                   sem arquivos externos, obedecendo ao vivo ao slider
 *                   settings.sfxVolume das Configurações.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/CombatPhysics.ts,
 *               src/core/settings/GameSettings.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { CombatEvent } from '../../core/combat/CombatPhysics.ts';
import type { GameEventBus } from '../../core/events/GameEventBus.ts';
import type { GameSettings } from '../../core/settings/GameSettings.ts';

export type SfxPoolKey =
  | 'sword_clash'
  | 'shield_block'
  | 'body_hit'
  | 'punch_hit'
  | 'punch_snap'
  | 'plant_cut'
  | 'pickup'
  | 'drink_glug'
  | 'water_fill'
  | 'buff_activated'
  | 'sonic_boom'
  | 'bow_nock'
  | 'bow_twang'
  | 'thunder'
  | 'wood_chop';

interface SfxSamplePool {
  buffers: AudioBuffer[];
  bag: number[];
  lastIndex: number;
}

export class SoundEffects {
  private readonly settings: GameSettings;
  private audioCtx: AudioContext | null = null;
  /** Pack 13/15: pools de AudioBuffers MP3 decodificados com fila anti-repetição (Shuffle-Bag!) */
  private readonly samplePools = new Map<SfxPoolKey, SfxSamplePool>();
  private manifestLoaded = false;
  private manifestUrls: Partial<Record<SfxPoolKey, string[]>> = {};

  constructor(settings: GameSettings) {
    this.settings = settings;
    void this.loadAudioManifest();
  }

  private async loadAudioManifest(): Promise<void> {
    try {
      const resp = await fetch('/audio/sfx/manifest.json');
      if (!resp.ok) return;
      const data = (await resp.json()) as Partial<Record<SfxPoolKey, string[]>>;
      this.manifestUrls = data ?? {};
      this.manifestLoaded = true;
      if (this.audioCtx) {
        void this.decodeAllManifestSamples(this.audioCtx);
      }
    } catch {
      // Sem manifest ou offline: mantém fallback procedural Web Audio sem erro!
    }
  }

  private async decodeAllManifestSamples(ctx: AudioContext): Promise<void> {
    const entries = Object.entries(this.manifestUrls) as Array<[SfxPoolKey, string[] | undefined]>;
    for (let i = 0; i < entries.length; i++) {
      const [key, files] = entries[i];
      if (!files || files.length === 0 || this.samplePools.has(key)) continue;
      const buffers: AudioBuffer[] = [];
      for (let f = 0; f < files.length; f++) {
        const fileName = files[f];
        try {
          const url = fileName.startsWith('/') ? fileName : `/audio/sfx/${fileName}`;
          const res = await fetch(url);
          if (!res.ok) continue;
          const arr = await res.arrayBuffer();
          const decoded = await ctx.decodeAudioData(arr);
          buffers.push(decoded);
        } catch {
          // Ignora arquivo ausente/inválido individualmente sem quebrar os demais
        }
      }
      if (buffers.length > 0) {
        this.samplePools.set(key, { buffers, bag: [], lastIndex: -1 });
      }
    }
  }

  /**
   * Toca um MP3 real do pool da chave usando Shuffle-Bag (nunca repete o mesmo som
   * duas vezes seguidas!) + micro-variação natural de pitch. Retorna false se o pool
   * estiver vazio (permitindo fallback automático para o som Web Audio atual).
   */
  private tryPlayMp3Pool(key: SfxPoolKey, volume: number, pitchJitter = 0.045): boolean {
    const pool = this.samplePools.get(key);
    if (!pool || pool.buffers.length === 0) return false;
    const ctx = this.ensureContext();
    if (!ctx) return false;

    let idx = 0;
    if (pool.buffers.length === 1) {
      idx = 0;
    } else {
      if (pool.bag.length === 0) {
        for (let i = 0; i < pool.buffers.length; i++) pool.bag.push(i);
        // Embaralhamento Fisher-Yates
        for (let i = pool.bag.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = pool.bag[i];
          pool.bag[i] = pool.bag[j];
          pool.bag[j] = tmp;
        }
        // Garante que o primeiro da nova fila nunca seja igual ao último tocado!
        if (pool.bag[pool.bag.length - 1] === pool.lastIndex && pool.bag.length > 1) {
          const tmp = pool.bag[0];
          pool.bag[0] = pool.bag[pool.bag.length - 1];
          pool.bag[pool.bag.length - 1] = tmp;
        }
      }
      idx = pool.bag.pop()!;
    }
    pool.lastIndex = idx;

    const src = ctx.createBufferSource();
    src.buffer = pool.buffers[idx];
    src.playbackRate.value = 1 + (Math.random() * 2 - 1) * pitchJitter;

    const gain = ctx.createGain();
    gain.gain.value = Math.max(0.001, Math.min(1.5, volume));
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start(ctx.currentTime);
    return true;
  }

  /**
   * Inscreve todos os efeitos sonoros no GameEventBus (Observer),
   * desacoplando completamente áudio da lógica de simulação!
   */
  public bindToEventBus(bus: GameEventBus): () => void {
    const vol = (): number => this.settings.getSnapshot().sfxVolume;
    const unsubs = [
      bus.on('combat:event', (ev) => this.playForEvent(ev)),
      bus.on('world:plantCut', () => {
        if (!this.tryPlayMp3Pool('plant_cut', vol() * 0.85)) this.playPlantCut();
      }),
      bus.on('player:pickup', () => {
        if (!this.tryPlayMp3Pool('pickup', vol() * 0.8)) this.playPickup();
      }),
      bus.on('player:punchSnap', ({ isCombo }) => {
        if (!this.tryPlayMp3Pool('punch_snap', vol() * (isCombo ? 1.0 : 0.78))) {
          this.playPunchSnap(isCombo);
        }
      }),
      bus.on('player:drinkGlug', () => {
        if (!this.tryPlayMp3Pool('drink_glug', vol() * 0.85)) this.playDrinkGlug();
      }),
      bus.on('player:waterFill', () => {
        if (!this.tryPlayMp3Pool('water_fill', vol() * 0.85)) this.playWaterFill();
      }),
      bus.on('player:chime', () => {
        if (!this.tryPlayMp3Pool('buff_activated', vol() * 0.9)) this.playBuffActivated();
      }),
      bus.on('player:sonicBoom', ({ intensity }) => {
        if (!this.tryPlayMp3Pool('sonic_boom', vol() * (0.65 + 0.35 * intensity))) {
          this.playSonicBoom(intensity);
        }
      }),
      bus.on('player:bowNock', ({ ammoCount }) => {
        if (!this.tryPlayMp3Pool('bow_nock', vol() * 0.8)) this.playBowNock(ammoCount);
      }),
      bus.on('player:bowTwang', ({ tension, isHeavy }) => {
        if (!this.tryPlayMp3Pool('bow_twang', vol() * (0.6 + 0.4 * tension))) {
          this.playBowTwang(tension, isHeavy);
        }
      }),
      bus.on('weather:lightning', ({ intensity }) => {
        if (!this.tryPlayMp3Pool('thunder', vol() * (0.65 + 0.35 * intensity), 0.08)) {
          this.playThunder(intensity);
        }
      }),
    ];

    return () => {
      for (const unsub of unsubs) unsub();
    };
  }

  /**
   * Pack 6/13 — Estalo elétrico inicial + trovão grave retumbante sintetizado via Web Audio.
   */
  public playThunder(intensity: number): void {
    const volume = this.settings.getSnapshot().sfxVolume;
    if (volume <= 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const dur = 1.45;
    const sampleCount = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    let brown = 0;
    for (let i = 0; i < sampleCount; i++) {
      const white = Math.random() * 2 - 1;
      brown = (brown + 0.04 * white) / 1.04;
      const t = i / sampleCount;
      const crack = t < 0.05 ? 1.0 - t / 0.05 : 0;
      const rumble = Math.sin(Math.min(1, t * 2.5) * Math.PI * 0.5) * Math.pow(1 - t, 1.4);
      data[i] = (white * crack * 0.65 + brown * 5.2 * rumble) * 0.85;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const lowpass = ctx.createBiquadFilter();
    lowpass.type = 'lowpass';
    lowpass.frequency.setValueAtTime(680, now);
    lowpass.frequency.exponentialRampToValueAtTime(110, now + dur);

    const gain = ctx.createGain();
    const peak = volume * (0.42 + 0.35 * intensity);
    gain.gain.setValueAtTime(peak, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    src.connect(lowpass);
    lowpass.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + dur);
  }

  public playForEvent(event: CombatEvent): void {
    const volume = this.settings.getSnapshot().sfxVolume;
    if (volume <= 0.01) return;

    const scaled = volume * (0.5 + 0.5 * event.intensity);
    if (event.kind === 'SWORD_CLASH' && this.tryPlayMp3Pool('sword_clash', scaled)) return;
    if (event.kind === 'SHIELD_BLOCK' && this.tryPlayMp3Pool('shield_block', scaled)) return;
    if (event.kind === 'BODY_HIT' && this.tryPlayMp3Pool('body_hit', scaled)) return;
    if (event.kind === 'PUNCH_HIT' && this.tryPlayMp3Pool('punch_hit', scaled)) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    if (event.kind === 'SWORD_CLASH') {
      this.playMetalClang(ctx, volume * (0.45 + 0.55 * event.intensity));
    } else if (event.kind === 'SHIELD_BLOCK') {
      this.playShieldThud(ctx, volume * (0.5 + 0.5 * event.intensity));
    } else if (event.kind === 'BODY_HIT') {
      this.playBodyHit(ctx, volume * (0.5 + 0.5 * event.intensity));
    } else if (event.kind === 'PUNCH_HIT') {
      this.playPunchImpact(ctx, volume * (0.55 + 0.45 * event.intensity), event.intensity >= 0.92);
    }
  }

  /**
   * Pack 3/13 — Estalo seco de madeira ao travar (LOCK 220°) a flecha na corda do arco.
   */
  public playBowNock(ammoCount: number): void {
    const volume = this.settings.getSnapshot().sfxVolume;
    if (volume <= 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    const baseFreq = 520 + ammoCount * 75;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.4, now + 0.045);
    gain.gain.setValueAtTime(volume * 0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  /**
   * Pack 3/13 — Vibração da corda (twang) + assobio da flecha proporcional à tensão!
   */
  public playBowTwang(tension: number, isHeavy: boolean): void {
    const volume = this.settings.getSnapshot().sfxVolume;
    if (volume <= 0.01) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const strength = 0.45 + 0.55 * Math.min(1, Math.max(0, tension));

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    const startFreq = isHeavy ? 145 : 220 + 95 * strength;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 0.52, now + 0.19);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1100 + 600 * strength, now);
    filter.frequency.exponentialRampToValueAtTime(280, now + 0.2);

    gain.gain.setValueAtTime(volume * 0.22 * strength, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.22);
  }

  /**
   * Pack 2/13 — Estouro sônico no arranque em super velocidade (sub-grave + rompimento de ar!).
   */
  public playSonicBoom(intensity: number): void {
    const volume = this.settings.getSnapshot().sfxVolume;
    if (volume <= 0.01) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const strength = 0.5 + 0.5 * Math.min(1, Math.max(0, intensity));

    // 1. Sub-grave de impacto de ar (thump sônico)
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(165 + 45 * strength, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.22);
    oscGain.gain.setValueAtTime(volume * 0.34 * strength, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.26);

    // 2. Ruído filtrado agudo simulando o estalo de vento rompido
    const dur = 0.24;
    const sampleCount = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      const env = Math.pow(1 - i / sampleCount, 1.8);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1400, now);
    filter.frequency.exponentialRampToValueAtTime(360, now + dur);
    filter.Q.value = 1.4;
    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(volume * 0.24 * strength, now);
    nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(ctx.destination);
    noise.start(now);
    noise.stop(now + dur + 0.01);
  }

  /**
   * Som seco de ar cortado ao disparar um soco rápido ou COMBO_PUNCH (Etapa 6.3).
   */
  public playPunchSnap(isCombo: boolean): void {
    const volume = this.settings.getSnapshot().sfxVolume;
    if (volume <= 0.01) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = isCombo ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(isCombo ? 380 : 250, now);
    osc.frequency.exponentialRampToValueAtTime(isCombo ? 115 : 95, now + (isCombo ? 0.11 : 0.07));

    gain.gain.setValueAtTime(volume * (isCombo ? 0.22 : 0.12), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isCombo ? 0.12 : 0.08));

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  /**
   * Som suave de gole ("glug") enquanto bebe a poção virada para a boca (Etapa 6.6).
   */
  public playDrinkGlug(): void {
    const volume = this.settings.getSnapshot().sfxVolume;
    if (volume <= 0.01) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const base = 290 + Math.random() * 50;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.55, now + 0.065);
    osc.frequency.exponentialRampToValueAtTime(base * 0.85, now + 0.11);

    gain.gain.setValueAtTime(volume * 0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  /**
   * Acorde cristalino ao terminar de beber completamente uma poção e ativar o buff!
   */
  public playBuffActivated(): void {
    const volume = this.settings.getSnapshot().sfxVolume;
    if (volume <= 0.01) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [523.25, 659.25, 783.99];
    for (let i = 0; i < notes.length; i++) {
      const t = now + i * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(notes[i], t);

      gain.gain.setValueAtTime(volume * 0.16, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.25);
    }
  }

  /**
   * Som nítido de folha/talo sendo cortado pela espada (Etapa 6.7).
   */
  public playPlantCut(): void {
    const volume = this.settings.getSnapshot().sfxVolume;
    if (volume <= 0.01) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(760 + Math.random() * 140, now);
    osc.frequency.exponentialRampToValueAtTime(220, now + 0.075);

    gain.gain.setValueAtTime(volume * 0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  /**
   * Som suave de água entrando na garrafa no lago (Etapa 6.7).
   */
  public playWaterFill(): void {
    const volume = this.settings.getSnapshot().sfxVolume;
    if (volume <= 0.01) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const base = 420 + Math.random() * 110;
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.45, now + 0.09);

    gain.gain.setValueAtTime(volume * 0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  /**
   * Som leve e tátil ao agarrar um item dropado do chão (Etapa 6.2).
   */
  public playPickup(): void {
    const volume = this.settings.getSnapshot().sfxVolume;
    if (volume <= 0.01) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(590, now + 0.075);

    gain.gain.setValueAtTime(volume * 0.16, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.09);
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;

    if (!this.audioCtx) {
      this.audioCtx = new Ctor();
      if (this.manifestLoaded) {
        void this.decodeAllManifestSamples(this.audioCtx);
      }
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume();
    }
    return this.audioCtx;
  }

  /**
   * Clang metálico agudo (dois osciladores inarmônicos com decay rápido).
   */
  private playMetalClang(ctx: AudioContext, gainPeak: number): void {
    const now = ctx.currentTime;
    const freqs = [1480 + Math.random() * 240, 2340 + Math.random() * 320];

    for (const freq of freqs) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.72, now + 0.16);

      gain.gain.setValueAtTime(gainPeak * 0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.18);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.19);
    }
  }

  /**
   * Pancada firme de escudo de madeira + aro metálico.
   */
  private playShieldThud(ctx: AudioContext, gainPeak: number): void {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(210, now);
    osc.frequency.exponentialRampToValueAtTime(72, now + 0.11);

    gain.gain.setValueAtTime(gainPeak * 0.34, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  /**
   * Impacto seco no corpo.
   */
  private playBodyHit(ctx: AudioContext, gainPeak: number): void {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(155, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.09);

    gain.gain.setValueAtTime(gainPeak * 0.24, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.11);
  }

  /**
   * Impacto pesado de soco no corpo (mais grave e explosivo no COMBO_PUNCH!).
   */
  private playPunchImpact(ctx: AudioContext, gainPeak: number, isCombo: boolean): void {
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(isCombo ? 185 : 145, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + (isCombo ? 0.15 : 0.1));

    gain.gain.setValueAtTime(gainPeak * (isCombo ? 0.42 : 0.3), now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (isCombo ? 0.16 : 0.11));

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.17);
  }
}
