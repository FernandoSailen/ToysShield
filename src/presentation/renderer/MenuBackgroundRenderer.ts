/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/MenuBackgroundRenderer.ts
 * CAMADA: presentation/renderer (Apresentação Visual 2D)
 * RESPONSABILIDADE: Renderizar o campo verde suave com hastes de grama
 *                   desenhadas à mão e rajadas de vento em tempo real no
 *                   Canvas 2D, obedecendo ao vivo às chaves de GameSettings.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/settings/GameSettings.ts
 * - Usado por: MainMenuScreen.ts, SettingsScreen.ts, OnlineScreen.ts,
 *              PlayingScreen.ts (esqueleto inicial até a Etapa 3)
 * ============================================================================
 */

import type { GameSettings } from '../../core/settings/GameSettings.ts';

interface GrassBlade {
  /** Posição normalizada X (0..1) na tela para se adaptar a qualquer resolução */
  nx: number;
  /** Posição normalizada Y (0..1) na tela */
  ny: number;
  /** Altura da haste em pixels */
  height: number;
  /** Curvatura natural da ponta */
  curve: number;
  /** Fase individual para não balançarem todas de forma robótica */
  phase: number;
  /** Destaque verde vivo (como os tufos mais claros da arte de referência) */
  bright: boolean;
}

interface WindStreak {
  /** Posição normalizada X (0..1) */
  nx: number;
  /** Posição normalizada Y (0..1) */
  ny: number;
  /** Comprimento da faixa de vento */
  length: number;
  /** Velocidade de deslocamento */
  speed: number;
  /** Opacidade máxima da rajada */
  alpha: number;
}

/**
 * Gerador pseudo-aleatório determinístico (LCG) para manter a distribuição
 * de grama harmônica e reprodutível a cada execução.
 */
function createSeededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export class MenuBackgroundRenderer {
  private readonly settings: GameSettings;
  private readonly blades: GrassBlade[] = [];
  private readonly windStreaks: WindStreak[] = [];
  private elapsedTime = 0;

  constructor(settings: GameSettings) {
    this.settings = settings;
    this.populateField();
  }

  /**
   * Popula o campo com hastes de grama agrupadas em tufos naturais e
   * faixas suaves de vento (seguindo a paleta da arte de referência do Ambiente).
   */
  private populateField(): void {
    const rand = createSeededRandom(4207);

    // 95 tufos espalhados com 3 a 5 hastes cada (~380 hastes super leves no Canvas 2D)
    for (let cluster = 0; cluster < 95; cluster++) {
      const cx = rand();
      const cy = rand();
      const brightCluster = rand() > 0.84;
      const bladeCount = 3 + Math.floor(rand() * 3);

      for (let b = 0; b < bladeCount; b++) {
        this.blades.push({
          nx: cx + (rand() - 0.5) * 0.045,
          ny: cy + (rand() - 0.5) * 0.045,
          height: 11 + rand() * 14,
          curve: (rand() - 0.35) * 14,
          phase: rand() * Math.PI * 2,
          bright: brightCluster && b % 2 === 0,
        });
      }
    }

    // 14 faixas sutis de vento que cruzam o campo em velocidades variadas
    for (let i = 0; i < 14; i++) {
      this.windStreaks.push({
        nx: rand(),
        ny: rand(),
        length: 65 + rand() * 95,
        speed: 0.07 + rand() * 0.09,
        alpha: 0.14 + rand() * 0.16,
      });
    }
  }

  /**
   * Atualiza o relógio interno do vento e desloca as rajadas visuais em tempo real.
   */
  public update(dt: number): void {
    this.elapsedTime += dt;

    const { visuals } = this.settings.getSnapshot();
    if (!visuals.windVisuals) {
      return;
    }

    for (const streak of this.windStreaks) {
      streak.nx += streak.speed * dt;
      streak.ny += Math.sin(this.elapsedTime * 0.8 + streak.ny * 6) * 0.008 * dt;
      if (streak.nx > 1.15) {
        streak.nx = -0.15;
      }
    }
  }

  /**
   * Desenha o campo verde suave, as hastes de grama e as rajadas de vento.
   * Note como respeita ao vivo settings.visuals.grassMotion e settings.visuals.windVisuals.
   */
  public render(ctx: CanvasRenderingContext2D, width: number, height: number): void {
    const { visuals } = this.settings.getSnapshot();

    // 1. Fundo verde suave fiel à arte de referência do ambiente
    const bgGradient = ctx.createRadialGradient(
      width * 0.5,
      height * 0.45,
      Math.min(width, height) * 0.08,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.78,
    );
    bgGradient.addColorStop(0, '#78a072');
    bgGradient.addColorStop(1, '#5e8459');
    ctx.fillStyle = bgGradient;
    ctx.fillRect(0, 0, width, height);

    // 2. Desenho das hastes de grama desenhadas à mão (curvas quadráticas leves)
    ctx.lineCap = 'round';
    for (const blade of this.blades) {
      const x = blade.nx * width;
      const y = blade.ny * height;

      // Onda espacial de vento cruzando o campo; se grassMotion estiver desligado, fica estática
      const windSway = visuals.grassMotion
        ? Math.sin(this.elapsedTime * 2.1 + blade.phase + blade.nx * 5.2 - blade.ny * 2.4) *
            6.5 +
          Math.sin(this.elapsedTime * 0.7 + blade.nx * 2.0) * 3.0
        : 0;

      const tipX = x + blade.curve + windSway;
      const tipY = y - blade.height;
      const ctrlX = x + (blade.curve + windSway) * 0.42;
      const ctrlY = y - blade.height * 0.58;

      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(ctrlX, ctrlY, tipX, tipY);

      if (blade.bright) {
        ctx.strokeStyle = 'rgba(136, 206, 98, 0.78)';
        ctx.lineWidth = 2.1;
      } else {
        ctx.strokeStyle = 'rgba(54, 88, 50, 0.62)';
        ctx.lineWidth = 1.6;
      }
      ctx.stroke();
    }

    // 3. Efeitos visuais sutis do vento (ligável/desligável nas Configurações)
    if (visuals.windVisuals) {
      ctx.lineCap = 'round';
      for (const streak of this.windStreaks) {
        const sx = streak.nx * width;
        const sy = streak.ny * height;
        const wave = Math.sin(this.elapsedTime * 2.5 + streak.ny * 10) * 9;

        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(
          sx + streak.length * 0.5,
          sy + wave,
          sx + streak.length,
          sy + wave * 0.35,
        );
        ctx.strokeStyle = `rgba(232, 245, 224, ${streak.alpha.toFixed(2)})`;
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }
  }
}
