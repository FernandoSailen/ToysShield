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

export class SoundEffects {
  private readonly settings: GameSettings;
  private audioCtx: AudioContext | null = null;

  constructor(settings: GameSettings) {
    this.settings = settings;
  }

  /**
   * Inscreve todos os efeitos sonoros no GameEventBus (Observer),
   * desacoplando completamente áudio da lógica de simulação!
   */
  public bindToEventBus(bus: GameEventBus): () => void {
    const unsubs = [
      bus.on('combat:event', (ev) => this.playForEvent(ev)),
      bus.on('world:plantCut', () => this.playPlantCut()),
      bus.on('player:pickup', () => this.playPickup()),
      bus.on('player:punchSnap', ({ isCombo }) => this.playPunchSnap(isCombo)),
      bus.on('player:drinkGlug', () => this.playDrinkGlug()),
      bus.on('player:waterFill', () => this.playWaterFill()),
      bus.on('player:chime', () => this.playBuffActivated()),
      bus.on('player:sonicBoom', ({ intensity }) => this.playSonicBoom(intensity)),
      bus.on('player:bowNock', ({ ammoCount }) => this.playBowNock(ammoCount)),
      bus.on('player:bowTwang', ({ tension, isHeavy }) => this.playBowTwang(tension, isHeavy)),
      bus.on('weather:lightning', ({ intensity }) => this.playThunder(intensity)),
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
