/**
 * ============================================================================
 * ARQUIVO: src/core/world/DayNightCycle.ts
 * CAMADA: core/world (Simulação Pura — Ciclo de Dia e Noite)
 * RESPONSABILIDADE: Gerenciar o relógio solar do mundo com:
 *                   - 8 minutos (480s) de Dia (incluindo Amanhecer e Entardecer);
 *                   - 5 minutos (300s) de Noite (confortável e legível p/ duelos);
 *                   - Total: 13 minutos (780s) por ciclo completo.
 *                   Expor fatores normalizados (`nightFactor`, `duskFactor`,
 *                   `dawnFactor`) e tonalidade atmosférica para renderização
 *                   super leve (1 único overlay), além de controles de teste
 *                   para o Modo Desenvolvedor e gancho pronto para Tempestades (6/13).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts
 * - Usado por: PlayingScreen.ts, AmbientWildlifeSystem.ts
 * ============================================================================
 */

import { clamp, positiveMod, smoothstep } from '../math/MathUtils.ts';

export type DayPhase = 'DAWN' | 'DAY' | 'DUSK' | 'NIGHT';

export const DAY_DURATION_SEC = 8 * 60; // 480s (8 minutos de dia!)
export const NIGHT_DURATION_SEC = 5 * 60; // 300s (5 minutos de noite!)
export const FULL_CYCLE_SEC = DAY_DURATION_SEC + NIGHT_DURATION_SEC; // 780s

export interface DayNightTint {
  r: number;
  g: number;
  b: number;
  alpha: number;
}

export class DayNightCycle {
  /** Tempo atual dentro do ciclo [0, 780s). Começa no dia claro (95s). */
  public elapsedSec = 95;
  /** Multiplicador de velocidade (1 = tempo real; 0 = pausado; 15/60 = dev fast-forward) */
  public timeScale = 1;
  /** Gancho para Pack 6/13 (Chuvas e Raios): escurecimento extra de tempestade [0..1] */
  public stormDarkness = 0;

  /** 0 = dia pleno, 1 = noite plena */
  public nightFactor = 0;
  /** 0..1 pico no amanhecer */
  public dawnFactor = 0;
  /** 0..1 pico no entardecer (pôr do sol) */
  public duskFactor = 0;
  public phase: DayPhase = 'DAY';

  /** Scratch reutilizado da cor atmosférica (zero alocação por frame!) */
  public readonly tint: DayNightTint = { r: 0, g: 0, b: 0, alpha: 0 };

  constructor() {
    this.recomputeFactors();
  }

  public update(dt: number): void {
    if (this.timeScale > 0) {
      this.elapsedSec = positiveMod(this.elapsedSec + dt * this.timeScale, FULL_CYCLE_SEC);
    }
    this.recomputeFactors();
  }

  /** Retorna progresso normalizado [0..1) do ciclo inteiro */
  public getNormalizedTime(): number {
    return this.elapsedSec / FULL_CYCLE_SEC;
  }

  /** Define diretamente a posição do ciclo [0..1) (usado pelo slider do Modo Desenvolvedor!) */
  public setNormalizedTime(t: number): void {
    this.elapsedSec = clamp(t, 0, 0.9999) * FULL_CYCLE_SEC;
    this.recomputeFactors();
  }

  /** Pula imediatamente para uma fase específica (botões rápidos do Modo Desenvolvedor!) */
  public jumpToPhase(target: DayPhase): void {
    if (target === 'DAWN') {
      this.elapsedSec = 24;
    } else if (target === 'DAY') {
      this.elapsedSec = 180;
    } else if (target === 'DUSK') {
      this.elapsedSec = DAY_DURATION_SEC - 34;
    } else {
      this.elapsedSec = DAY_DURATION_SEC + NIGHT_DURATION_SEC * 0.45;
    }
    this.recomputeFactors();
  }

  public getPhaseLabel(): string {
    switch (this.phase) {
      case 'DAWN':
        return 'Amanhecer';
      case 'DAY':
        return 'Dia';
      case 'DUSK':
        return 'Entardecer';
      case 'NIGHT':
        return 'Noite';
    }
  }

  /** Retorna relógio legível mm:ss restante na metade atual (Dia ou Noite) */
  public getRemainingPhaseClock(): string {
    const rem =
      this.elapsedSec < DAY_DURATION_SEC
        ? DAY_DURATION_SEC - this.elapsedSec
        : FULL_CYCLE_SEC - this.elapsedSec;
    const total = Math.max(0, Math.ceil(rem));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  }

  private recomputeFactors(): void {
    const t = this.elapsedSec;
    // Transições suaves:
    // [0 .. 52s]       Amanhecer (noite -> dia dourado -> dia claro)
    // [52s .. 420s]    Dia pleno (claro e vibrante)
    // [420s .. 480s]   Entardecer (dia -> pôr do sol quente -> noite)
    // [480s .. 780s]   Noite (5 min confortáveis; últimos 25s começam a clarear suavemente)
    const dawnTransition = 52;
    const duskStart = DAY_DURATION_SEC - 60; // 420s
    const preDawnStart = FULL_CYCLE_SEC - 24; // 756s

    if (t < dawnTransition) {
      const k = t / dawnTransition;
      this.nightFactor = 1 - smoothstep(0.0, 0.72, k);
      this.dawnFactor = Math.sin(k * Math.PI);
      this.duskFactor = 0;
      this.phase = 'DAWN';
    } else if (t < duskStart) {
      this.nightFactor = 0;
      this.dawnFactor = 0;
      this.duskFactor = 0;
      this.phase = 'DAY';
    } else if (t < DAY_DURATION_SEC) {
      const k = (t - duskStart) / (DAY_DURATION_SEC - duskStart);
      this.nightFactor = smoothstep(0.28, 1.0, k);
      this.dawnFactor = 0;
      this.duskFactor = Math.sin(k * Math.PI);
      this.phase = 'DUSK';
    } else if (t < preDawnStart) {
      this.nightFactor = 1;
      this.dawnFactor = 0;
      this.duskFactor = 0;
      this.phase = 'NIGHT';
    } else {
      const k = (t - preDawnStart) / (FULL_CYCLE_SEC - preDawnStart);
      this.nightFactor = 1 - smoothstep(0.0, 1.0, k) * 0.12;
      this.dawnFactor = k * 0.25;
      this.duskFactor = 0;
      this.phase = 'NIGHT';
    }

    // Calcula tonalidade atmosférica final (confortável à noite: azul-índigo suave, max ~0.44 alpha!)
    const duskW = this.duskFactor * 0.22;
    const dawnW = this.dawnFactor * 0.16;
    const nightW = this.nightFactor * 0.44;
    const stormW = clamp(this.stormDarkness, 0, 1) * 0.28;

    const totalAlpha = clamp(nightW + duskW * 0.75 + dawnW * 0.65 + stormW, 0, 0.58);
    if (totalAlpha < 0.004) {
      this.tint.r = 0;
      this.tint.g = 0;
      this.tint.b = 0;
      this.tint.alpha = 0;
      return;
    }

    // Mistura ponderada das cores: Noite (14, 24, 58), Pôr do Sol (215, 112, 46), Amanhecer (235, 165, 108), Tempestade (28, 38, 52)
    const denom = nightW + duskW + dawnW + stormW + 1e-5;
    this.tint.r = Math.round(
      (14 * nightW + 218 * duskW + 238 * dawnW + 28 * stormW) / denom,
    );
    this.tint.g = Math.round(
      (24 * nightW + 108 * duskW + 168 * dawnW + 38 * stormW) / denom,
    );
    this.tint.b = Math.round(
      (58 * nightW + 42 * duskW + 108 * dawnW + 52 * stormW) / denom,
    );
    this.tint.alpha = totalAlpha;
  }
}
