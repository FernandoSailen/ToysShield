/**
 * ============================================================================
 * ARQUIVO: src/core/world/WeatherSystem.ts
 * CAMADA: core/world (Simulação Pura — Chuvas, Tempestades e Raios)
 * RESPONSABILIDADE: Gerenciar transições orgânicas de clima (CLEAR, RAIN,
 *                   STORM), pool O(1) de gotas/respingos e geração de raios
 *                   ramificados com flash atmosférico (preparando o cenário
 *                   para a lenda do Mjölnir em packs futuros!).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts
 * - Usado por: PlayingScreen.ts, WeatherRenderer.ts
 * ============================================================================
 */

import { clamp, lerp } from '../math/MathUtils.ts';

export type WeatherState = 'CLEAR' | 'RAIN' | 'STORM';

export interface RainDrop {
  /** Posição normalizada [0..1] na tela (independe da resolução e gira leve com o vento) */
  nx: number;
  ny: number;
  speed: number;
  length: number;
}

export interface RainSplash {
  active: boolean;
  worldX: number;
  worldY: number;
  age: number;
  life: number;
  maxRadius: number;
}

export interface LightningSegment {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  isBranch: boolean;
}

export interface LightningStrike {
  active: boolean;
  worldX: number;
  worldY: number;
  age: number;
  duration: number;
  segments: LightningSegment[];
}

export interface LightningTriggerEvent {
  worldX: number;
  worldY: number;
  intensity: number;
}

const RAIN_DROP_POOL_SIZE = 105;
const RAIN_SPLASH_POOL_SIZE = 26;

export class WeatherSystem {
  public targetState: WeatherState = 'CLEAR';
  /** Intensidade suave atual da chuva [0..1] */
  public rainIntensity = 0;
  /** Intensidade suave atual de tempestade (escurecimento + raios) [0..1] */
  public stormIntensity = 0;
  /** Flash de luz branca/azulada no céu durante um raio [0..1] */
  public lightningFlash = 0;

  public readonly drops: RainDrop[] = [];
  public readonly splashes: RainSplash[] = [];
  public readonly activeStrike: LightningStrike = {
    active: false,
    worldX: 0,
    worldY: 0,
    age: 0,
    duration: 0.26,
    segments: [],
  };

  /** Tempo restante até a próxima mudança climática automática */
  private nextAutoTransitionTimer = 110 + Math.random() * 90;
  /** Cooldown entre relâmpagos naturais durante tempestade */
  private nextLightningTimer = 4.5 + Math.random() * 5.0;
  private splashSpawnAcc = 0;
  private splashCursor = 0;
  private pendingStrikeEvent: LightningTriggerEvent | null = null;

  constructor() {
    for (let i = 0; i < RAIN_DROP_POOL_SIZE; i++) {
      this.drops.push({
        nx: Math.random(),
        ny: Math.random(),
        speed: 0.95 + Math.random() * 0.55,
        length: 14 + Math.random() * 14,
      });
    }

    for (let i = 0; i < RAIN_SPLASH_POOL_SIZE; i++) {
      this.splashes.push({
        active: false,
        worldX: 0,
        worldY: 0,
        age: 0,
        life: 0.26,
        maxRadius: 5,
      });
    }
  }

  public setWeather(state: WeatherState): void {
    this.targetState = state;
    // Adia transição automática quando o usuário/dev escolhe o clima manualmente
    this.nextAutoTransitionTimer = 180;
    if (state === 'STORM') {
      this.nextLightningTimer = Math.min(this.nextLightningTimer, 2.2);
    }
  }

  public getWeatherLabel(): string {
    if (this.stormIntensity > 0.35 || this.targetState === 'STORM') return 'Tempestade';
    if (this.rainIntensity > 0.2 || this.targetState === 'RAIN') return 'Chuva';
    return 'Limpo';
  }

  /**
   * Dispara um relâmpago durante a tempestade:
   * - `forceVisualBolt = false` (natural): apenas 10% de chance de o raio cair visível na tela;
   *   nos outros 90%, gera apenas o clarão atmosférico bem perceptível + trovão!
   * - `forceVisualBolt = true` (botão Raio! do Modo Dev): sempre mostra o raio na tela.
   */
  public triggerLightningNear(
    camX: number,
    camY: number,
    viewHalfW: number,
    viewHalfH: number,
    forceVisualBolt = false,
  ): void {
    const wx = camX + (Math.random() * 2 - 1) * (viewHalfW * 0.68);
    const wy = camY + (Math.random() * 2 - 1) * (viewHalfH * 0.58);
    const showBolt = forceVisualBolt || Math.random() < 0.1;

    if (showBolt) {
      const strike = this.activeStrike;
      strike.active = true;
      strike.worldX = wx;
      strike.worldY = wy;
      strike.age = 0;
      strike.duration = 0.28;
      strike.segments.length = 0;

      const steps = 8;
      let curX = (Math.random() - 0.5) * 90;
      let curY = -480;
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const nextX = s === steps ? 0 : lerp(curX, 0, t * 0.65) + (Math.random() - 0.5) * 62;
        const nextY = lerp(-480, 0, t);
        strike.segments.push({
          x1: curX,
          y1: curY,
          x2: nextX,
          y2: nextY,
          isBranch: false,
        });

        if (s >= 2 && s <= steps - 2 && Math.random() < 0.6) {
          const dir = Math.random() < 0.5 ? -1 : 1;
          const bx = nextX + dir * (28 + Math.random() * 44);
          const by = nextY + 34 + Math.random() * 38;
          strike.segments.push({
            x1: nextX,
            y1: nextY,
            x2: bx,
            y2: by,
            isBranch: true,
          });
        }

        curX = nextX;
        curY = nextY;
      }
    }

    this.lightningFlash = 1.0;
    this.pendingStrikeEvent = {
      worldX: wx,
      worldY: wy,
      intensity: showBolt ? 0.95 : 0.65 + Math.random() * 0.25,
    };
  }

  /** Consome o evento de raio disparado neste frame (para SFX de trovão, shake e faíscas!) */
  public consumeLightningEvent(): LightningTriggerEvent | null {
    const ev = this.pendingStrikeEvent;
    this.pendingStrikeEvent = null;
    return ev;
  }

  public update(
    dt: number,
    camX: number,
    camY: number,
    viewHalfW: number,
    viewHalfH: number,
    enabled: boolean,
  ): void {
    if (!enabled) {
      this.rainIntensity = 0;
      this.stormIntensity = 0;
      this.lightningFlash = 0;
      this.activeStrike.active = false;
      this.pendingStrikeEvent = null;
      return;
    }

    // 1. Ciclo climático automático orgânico (longos períodos limpos, chuvas ocasionais e tempestades raras)
    this.nextAutoTransitionTimer -= dt;
    if (this.nextAutoTransitionTimer <= 0) {
      const r = Math.random();
      if (this.targetState === 'CLEAR') {
        this.targetState = r < 0.68 ? 'RAIN' : 'STORM';
        this.nextAutoTransitionTimer = 45 + Math.random() * 45;
      } else if (this.targetState === 'RAIN') {
        this.targetState = r < 0.35 ? 'STORM' : 'CLEAR';
        this.nextAutoTransitionTimer = this.targetState === 'CLEAR' ? 110 + Math.random() * 90 : 35 + Math.random() * 30;
      } else {
        this.targetState = r < 0.5 ? 'RAIN' : 'CLEAR';
        this.nextAutoTransitionTimer = this.targetState === 'CLEAR' ? 120 + Math.random() * 90 : 30 + Math.random() * 30;
      }
    }

    // 2. Interpolação suave da chuva e tempestade
    const targetRain = this.targetState === 'CLEAR' ? 0 : this.targetState === 'RAIN' ? 0.65 : 1.0;
    const targetStorm = this.targetState === 'STORM' ? 1.0 : 0;
    const rate = 1 - Math.exp(-0.55 * dt);
    this.rainIntensity = lerp(this.rainIntensity, targetRain, rate);
    this.stormIntensity = lerp(this.stormIntensity, targetStorm, rate);
    if (this.rainIntensity < 0.005) this.rainIntensity = 0;
    if (this.stormIntensity < 0.005) this.stormIntensity = 0;

    // 3. Atualiza gotas de chuva (somente as ativas proporcionalmente à intensidade!)
    if (this.rainIntensity > 0.01) {
      const activeDropCount = Math.ceil(RAIN_DROP_POOL_SIZE * this.rainIntensity);
      const windDriftX = -0.18 - this.stormIntensity * 0.22;
      for (let i = 0; i < activeDropCount; i++) {
        const d = this.drops[i];
        d.ny += d.speed * (1.1 + this.stormIntensity * 0.45) * dt;
        d.nx += windDriftX * dt;
        if (d.ny > 1.04) {
          d.ny -= 1.08;
          d.nx = Math.random();
        }
        if (d.nx < -0.04) d.nx += 1.08;
        else if (d.nx > 1.04) d.nx -= 1.08;
      }

      // Respingos sutis no chão
      this.splashSpawnAcc += dt * (18 + this.stormIntensity * 22) * this.rainIntensity;
      while (this.splashSpawnAcc >= 1) {
        this.splashSpawnAcc -= 1;
        const sp = this.splashes[this.splashCursor];
        this.splashCursor = (this.splashCursor + 1) % RAIN_SPLASH_POOL_SIZE;
        sp.active = true;
        sp.worldX = camX + (Math.random() * 2 - 1) * viewHalfW;
        sp.worldY = camY + (Math.random() * 2 - 1) * viewHalfH;
        sp.age = 0;
        sp.life = 0.2 + Math.random() * 0.14;
        sp.maxRadius = 4 + Math.random() * 3.5;
      }
    }

    // Atualiza respingos ativos
    for (let i = 0; i < RAIN_SPLASH_POOL_SIZE; i++) {
      const sp = this.splashes[i];
      if (!sp.active) continue;
      sp.age += dt;
      if (sp.age >= sp.life) {
        sp.active = false;
      }
    }

    // 4. Raios durante Tempestade
    if (this.stormIntensity > 0.45) {
      this.nextLightningTimer -= dt;
      if (this.nextLightningTimer <= 0) {
        this.triggerLightningNear(camX, camY, viewHalfW, viewHalfH);
        this.nextLightningTimer = 5.5 + Math.random() * 7.5;
      }
    }

    if (this.activeStrike.active) {
      this.activeStrike.age += dt;
      if (this.activeStrike.age >= this.activeStrike.duration) {
        this.activeStrike.active = false;
      }
    }

    if (this.lightningFlash > 0) {
      this.lightningFlash = clamp(this.lightningFlash - dt * 3.6, 0, 1);
    }
  }
}
