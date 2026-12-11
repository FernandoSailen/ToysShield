/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/WeatherRenderer.ts
 * CAMADA: presentation/renderer (Renderização Leve de Chuva, Respingos e Raios)
 * RESPONSABILIDADE: Desenhar respingos de chuva no solo, gotas inclinadas em
 *                   screen-space, relâmpagos ramificados com brilho elétrico e
 *                   flash atmosférico no céu (zero alocação por frame!).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/Vector2.ts,
 *               src/core/world/WeatherSystem.ts,
 *               src/presentation/renderer/Camera2D.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import { Vector2 } from '../../core/math/Vector2.ts';
import type { WeatherSystem } from '../../core/world/WeatherSystem.ts';
import type { Camera2D } from './Camera2D.ts';

export class WeatherRenderer {
  private readonly projScratch = new Vector2(0, 0);

  /**
   * Desenha respingos sutis da chuva no chão (camada sobre o solo/lagos).
   */
  public renderGroundSplashes(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    weather: WeatherSystem,
  ): void {
    if (weather.rainIntensity <= 0.01) return;

    const z = camera.zoom;
    const p = this.projScratch;
    const splashes = weather.splashes;

    ctx.save();
    ctx.lineWidth = 1.2 * z;
    for (let i = 0; i < splashes.length; i++) {
      const sp = splashes[i];
      if (!sp.active) continue;

      camera.worldToScreenInto(sp.worldX, sp.worldY, width, height, p);
      if (p.x < -16 || p.x > width + 16 || p.y < -16 || p.y > height + 16) continue;

      const t = sp.age / sp.life;
      const r = sp.maxRadius * (0.25 + 0.75 * t) * z;
      const alpha = (1 - t) * 0.36 * weather.rainIntensity;
      ctx.strokeStyle = `rgba(215, 236, 250, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, r, r * 0.46, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Desenha gotas de chuva inclinadas, raio ramificado ativo e flash do céu!
   */
  public renderRainAndLightning(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    weather: WeatherSystem,
  ): void {
    // 1. Gotas de chuva inclinadas (em 1 único beginPath -> super leve em FPS!)
    if (weather.rainIntensity > 0.01) {
      const activeDropCount = Math.ceil(weather.drops.length * weather.rainIntensity);
      const slantX = -4.5 - weather.stormIntensity * 5.5;
      const alpha = (0.22 + weather.rainIntensity * 0.24).toFixed(2);

      ctx.save();
      ctx.strokeStyle = `rgba(205, 228, 246, ${alpha})`;
      ctx.lineWidth = weather.stormIntensity > 0.4 ? 1.45 : 1.15;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i < activeDropCount; i++) {
        const d = weather.drops[i];
        const sx = d.nx * width;
        const sy = d.ny * height;
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + slantX, sy + d.length);
      }
      ctx.stroke();
      ctx.restore();
    }

    // 2. Raio ramificado vetorial caindo no ponto do mundo
    const strike = weather.activeStrike;
    if (strike.active && strike.segments.length > 0) {
      const p = camera.worldToScreenInto(
        strike.worldX,
        strike.worldY,
        width,
        height,
        this.projScratch,
      );
      const t = strike.age / strike.duration;
      // Duplo piscar orgânico de relâmpago real!
      const flicker = t < 0.22 ? 1.0 : t < 0.36 ? 0.35 : (1 - t) * 1.15;
      const z = camera.zoom;

      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.scale(z, z);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Aura azul-elétrica externa
      ctx.strokeStyle = `rgba(128, 198, 255, ${(0.55 * flicker).toFixed(2)})`;
      ctx.lineWidth = 7.5;
      ctx.beginPath();
      for (let i = 0; i < strike.segments.length; i++) {
        const seg = strike.segments[i];
        if (seg.isBranch) continue;
        ctx.moveTo(seg.x1, seg.y1);
        ctx.lineTo(seg.x2, seg.y2);
      }
      ctx.stroke();

      // Núcleo branco-azulado brilhante + ramificações
      ctx.strokeStyle = `rgba(248, 252, 255, ${(0.95 * flicker).toFixed(2)})`;
      for (let i = 0; i < strike.segments.length; i++) {
        const seg = strike.segments[i];
        ctx.lineWidth = seg.isBranch ? 1.8 : 3.2;
        ctx.beginPath();
        ctx.moveTo(seg.x1, seg.y1);
        ctx.lineTo(seg.x2, seg.y2);
        ctx.stroke();
      }

      // Clarão no ponto de impacto no chão
      ctx.fillStyle = `rgba(210, 238, 255, ${(0.55 * flicker).toFixed(2)})`;
      ctx.beginPath();
      ctx.ellipse(0, 0, 22 * (1 - t * 0.3), 10 * (1 - t * 0.3), 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }

    // 3. Clarão luminoso bem perceptível no céu (com leve duplo pulso de tempestade real!)
    if (weather.lightningFlash > 0.02) {
      const f = weather.lightningFlash;
      const doublePulse = f > 0.72 ? 1.0 : f > 0.52 ? 0.45 : f * 1.1;
      const flashAlpha = Math.min(0.62, Math.pow(f, 1.15) * 0.58 * doublePulse + f * 0.14);
      ctx.fillStyle = `rgba(232, 244, 255, ${flashAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    }
  }
}
