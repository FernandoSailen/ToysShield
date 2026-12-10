/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/AmbientWildlifeRenderer.ts
 * CAMADA: presentation/renderer (Fauna Ambiente e Tonalidade Dia/Noite)
 * RESPONSABILIDADE: Renderizar com custo mínimo (zero alocação por frame!):
 *                   - Borboletas nas 4 cores (azul, vermelha, branca, laranja)
 *                     fiéis à arte `borboletas e suas variações de cores`;
 *                   - Pássaros nas 4 cores (marrom, amarelo, verde, azul)
 *                     fiéis à arte `Passaro.png`;
 *                   - Overlay atmosférico leve do Ciclo Dia/Noite;
 *                   - Vagalumes noturnos usando sprite de luz pré-renderizado
 *                     1× em offscreen (zero createRadialGradient por frame!).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/Vector2.ts,
 *               src/core/world/AmbientWildlifeSystem.ts,
 *               src/core/world/DayNightCycle.ts,
 *               src/presentation/renderer/Camera2D.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import { Vector2 } from '../../core/math/Vector2.ts';
import type {
  AmbientBird,
  AmbientButterfly,
  AmbientWildlifeSystem,
  BirdColor,
  ButterflyColor,
} from '../../core/world/AmbientWildlifeSystem.ts';
import type { DayNightCycle } from '../../core/world/DayNightCycle.ts';
import type { Camera2D } from './Camera2D.ts';

const BUTTERFLY_PALETTE: Record<
  ButterflyColor,
  { upper: string; lower: string; vein: string }
> = {
  blue: { upper: '#0aa8eb', lower: '#078cc9', vein: '#066696' },
  red: { upper: '#e6262b', lower: '#c41d22', vein: '#8c1216' },
  white: { upper: '#f7f7f7', lower: '#e2e5ea', vein: '#9ea5b0' },
  orange: { upper: '#f78420', lower: '#db6c12', vein: '#9e4708' },
};

const BIRD_PALETTE: Record<BirdColor, { body: string; wing: string; tail: string }> = {
  brown: { body: '#b3754e', wing: '#875739', tail: '#945f3e' },
  yellow: { body: '#f5e225', wing: '#d4bd11', tail: '#dec818' },
  green: { body: '#27b04b', wing: '#1b8536', tail: '#1f963e' },
  blue: { body: '#12a3eb', wing: '#0b7eb8', tail: '#0f8cc9' },
};

export class AmbientWildlifeRenderer {
  private readonly projScratch = new Vector2(0, 0);
  /** Sprite offscreen pré-renderizado 1× para o brilho suave dos vagalumes (zero GC/gradiente!) */
  private fireflyGlowCanvas: HTMLCanvasElement | null = null;

  /**
   * Desenha borboletas e pássaros visíveis (pousados no chão ou fugindo no ar).
   * Só renderiza estritamente o que está dentro do viewport!
   */
  public renderDayWildlife(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    wildlife: AmbientWildlifeSystem,
  ): void {
    const z = camera.zoom;
    const p = this.projScratch;
    const camYaw = camera.yaw;

    // 1. Borboletas
    const bfs = wildlife.butterflies;
    for (let i = 0; i < bfs.length; i++) {
      const b = bfs[i];
      if (!b.active) continue;

      camera.worldToScreenInto(b.x, b.y, width, height, p);
      if (p.x < -30 || p.x > width + 30 || p.y < -40 || p.y > height + 40) continue;

      this.drawButterfly(ctx, b, p.x, p.y, z, camYaw);
    }

    // 2. Pássaros
    const birds = wildlife.birds;
    for (let i = 0; i < birds.length; i++) {
      const bird = birds[i];
      if (!bird.active) continue;

      camera.worldToScreenInto(bird.x, bird.y, width, height, p);
      if (p.x < -40 || p.x > width + 40 || p.y < -50 || p.y > height + 50) continue;

      this.drawBird(ctx, bird, p.x, p.y, z);
    }
  }

  /**
   * Aplica a tonalidade atmosférica super leve do Ciclo Dia/Noite (1 único fillRect!)
   * e desenha por cima as luzinhas sutis dos vagalumes noturnos!
   */
  public renderAtmosphereAndFireflies(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    dayNight: DayNightCycle,
    wildlife: AmbientWildlifeSystem,
  ): void {
    // 1. Tonalidade atmosférica leve (Dia / Entardecer / Noite / Amanhecer)
    const { r, g, b, alpha } = dayNight.tint;
    if (alpha > 0.004) {
      ctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    }

    // 2. Vagalumes noturnos (apenas luzes suaves piscando bem devagar — super leve!)
    if (dayNight.nightFactor <= 0.25) return;

    const glowSprite = this.getFireflyGlowCanvas();
    const z = camera.zoom;
    const p = this.projScratch;
    const fireflies = wildlife.fireflies;

    ctx.save();
    for (let i = 0; i < fireflies.length; i++) {
      const f = fireflies[i];
      if (!f.active || f.glow < 0.03) continue;

      camera.worldToScreenInto(f.x, f.y, width, height, p);
      if (p.x < -20 || p.x > width + 20 || p.y < -20 || p.y > height + 20) continue;

      const sy = p.y - f.z * 0.55 * z;
      const haloSize = (9 + f.glow * 8) * z;

      ctx.globalAlpha = f.glow * 0.72;
      ctx.drawImage(
        glowSprite,
        p.x - haloSize * 0.5,
        sy - haloSize * 0.5,
        haloSize,
        haloSize,
      );

      // Micro núcleo amarelo-esverdeado sutil no pico da piscada
      if (f.glow > 0.45) {
        ctx.globalAlpha = (f.glow - 0.35) * 0.9;
        ctx.fillStyle = '#fff570';
        ctx.beginPath();
        ctx.arc(p.x, sy, 1.45 * z, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  private drawButterfly(
    ctx: CanvasRenderingContext2D,
    b: AmbientButterfly,
    sx: number,
    sy: number,
    zoom: number,
    camYaw: number,
  ): void {
    const pal = BUTTERFLY_PALETTE[b.color];
    const s = 0.62 * b.scale * zoom;
    const flyY = sy - b.z * 0.7 * zoom;

    // Sombra sutil no solo quando voa
    if (b.z > 1) {
      ctx.fillStyle = 'rgba(20, 32, 18, 0.20)';
      ctx.beginPath();
      ctx.ellipse(sx, sy + 1, 4.5 * zoom, 2 * zoom, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Batida das asas (aberta ou fechando no plano vertical)
    const flap =
      b.state !== 'PERCHED'
        ? 0.28 + Math.abs(Math.sin(b.wingPhase)) * 0.72
        : 0.78 + Math.sin(b.wingPhase) * 0.22;

    ctx.save();
    ctx.translate(sx, flyY);
    ctx.rotate(b.facingAngle - camYaw);
    ctx.scale(s, s);

    // Asa inferior (levemente mais escura)
    ctx.fillStyle = pal.lower;
    ctx.strokeStyle = '#121212';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-1, 11 * flap, 7, 13 * flap, 8, 5 * flap);
    ctx.bezierCurveTo(13, 9 * flap, 15, 2 * flap, 11, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Asa superior (mais vibrante — fiel à arte do usuário!)
    ctx.fillStyle = pal.upper;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.bezierCurveTo(-1, -13 * flap, 8, -14 * flap, 8, -6 * flap);
    ctx.bezierCurveTo(13, -10 * flap, 15, -2 * flap, 11, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Pequenas riscas internas sutis
    ctx.strokeStyle = pal.vein;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(4, -3 * flap);
    ctx.lineTo(5, -7 * flap);
    ctx.moveTo(4, 3 * flap);
    ctx.lineTo(5, 6 * flap);
    ctx.stroke();

    // Cabecinha preta redonda na ponta esquerda
    ctx.fillStyle = '#111111';
    ctx.beginPath();
    ctx.arc(-2.2, 0, 2.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  private drawBird(
    ctx: CanvasRenderingContext2D,
    bird: AmbientBird,
    sx: number,
    sy: number,
    zoom: number,
  ): void {
    const pal = BIRD_PALETTE[bird.color];
    const s = 0.68 * bird.scale * zoom;
    const flyY = sy - bird.z * 0.72 * zoom;

    // Sombra no chão (encolhe conforme o pássaro sobe)
    const shScale = Math.max(0.35, 1 - bird.z / 140) * zoom;
    ctx.fillStyle = 'rgba(20, 32, 18, 0.24)';
    ctx.beginPath();
    ctx.ellipse(sx, sy + 1 * zoom, 7 * shScale, 2.8 * shScale, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.save();
    ctx.translate(sx, flyY);
    ctx.scale(bird.facingDir * s, s);

    if (bird.state === 'PERCHED') {
      // Perninhas palito (fiel à Passaro.png!)
      ctx.strokeStyle = '#141414';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(-2.5, -1);
      ctx.lineTo(-3, 6);
      ctx.moveTo(-6, 6);
      ctx.lineTo(0, 6);
      ctx.moveTo(2.5, -1);
      ctx.lineTo(2.2, 6);
      ctx.moveTo(-0.5, 6);
      ctx.lineTo(5.5, 6);
      ctx.stroke();

      if (bird.isPecking) {
        ctx.translate(2, 2);
        ctx.rotate(0.35);
      }
    } else {
      ctx.rotate(-0.18);
    }

    // Rabinho levantado
    ctx.fillStyle = pal.tail;
    ctx.strokeStyle = '#141414';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(-7, -6);
    ctx.lineTo(-15, -11);
    ctx.lineTo(-12, -5);
    ctx.lineTo(-7, -3);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Corpo gordinho arredondado + cabeça
    ctx.fillStyle = pal.body;
    ctx.beginPath();
    ctx.ellipse(0, -6, 8.5, 6.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Cabeça + topetinho fofo (fiel à Passaro.png!)
    ctx.beginPath();
    ctx.arc(8, -9.5, 4.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Topetinho
    ctx.strokeStyle = '#141414';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(8, -14);
    ctx.lineTo(9, -17);
    ctx.moveTo(10, -13.5);
    ctx.lineTo(12, -16);
    ctx.stroke();

    // Bico alaranjado
    ctx.fillStyle = '#f2a16b';
    ctx.strokeStyle = '#141414';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(11.5, -9.5);
    ctx.lineTo(15.2, -7.2);
    ctx.lineTo(11.2, -6.4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Olhinho preto
    ctx.fillStyle = '#111111';
    ctx.beginPath();
    ctx.arc(9.4, -10.2, 1.15, 0, Math.PI * 2);
    ctx.fill();

    // Asa (fechada no corpo quando pousado, batendo quando fugindo!)
    ctx.fillStyle = pal.wing;
    ctx.strokeStyle = '#141414';
    ctx.lineWidth = 1.4;
    if (bird.state === 'PERCHED') {
      ctx.beginPath();
      ctx.ellipse(-0.5, -7.5, 5.2, 3.2, -0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      const flapY = Math.sin(bird.wingPhase) * 10;
      ctx.beginPath();
      ctx.moveTo(2, -8);
      ctx.quadraticCurveTo(-5, -10 - flapY, -10, -6 - flapY);
      ctx.quadraticCurveTo(-4, -5, 2, -6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  private getFireflyGlowCanvas(): HTMLCanvasElement {
    if (this.fireflyGlowCanvas) {
      return this.fireflyGlowCanvas;
    }
    const off = document.createElement('canvas');
    off.width = 32;
    off.height = 32;
    const g = off.getContext('2d');
    if (g) {
      const grad = g.createRadialGradient(16, 16, 1, 16, 16, 15);
      grad.addColorStop(0, 'rgba(255, 245, 90, 0.95)');
      grad.addColorStop(0.35, 'rgba(232, 245, 70, 0.45)');
      grad.addColorStop(0.7, 'rgba(180, 235, 65, 0.14)');
      grad.addColorStop(1, 'rgba(180, 235, 65, 0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 32, 32);
    }
    this.fireflyGlowCanvas = off;
    return off;
  }
}
