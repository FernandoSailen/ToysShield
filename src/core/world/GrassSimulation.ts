/**
 * ============================================================================
 * ARQUIVO: src/core/world/GrassSimulation.ts
 * CAMADA: core/world (Simulação Pura — Física da Grama e Flores Reativas)
 * RESPONSABILIDADE: Atualizar a física de mola amortecida (spring-damper 2D)
 *                   das hastes de grama e flores, combinando:
 *                   1. Empurrão direcional e abertura radial causados pela
 *                      passagem do jogador (e futuras entidades online);
 *                   2. Força espacial e temporal do WindField (brisa + rajadas
 *                      direcionais variadas pelo mapa).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts,
 *               src/core/world/WorldMap.ts,
 *               src/core/world/WindField.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import { clamp } from '../math/MathUtils.ts';
import type { WindField, WindSample } from './WindField.ts';
import type { WorldMap } from './WorldMap.ts';

/**
 * Representa qualquer corpo físico em movimento capaz de dobrar a grama
 * ao passar por cima (hoje o Player; no futuro, outros jogadores online e NPCs).
 */
export interface GrassDisturber {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Raio de influência física ao redor dos pés do corpo */
  radius: number;
  /** Multiplicador extra de força (ex: 1.55 durante derrapagem/giro 3D) */
  intensity: number;
}

const MAX_BEND = 18.5;
const BASE_SPRING_K = 26.0;
const BASE_DAMPING = 5.4;

export class GrassSimulation {
  /** Buffer reutilizável para amostrar vento sem alocar objetos por frame */
  private readonly windBuf: WindSample = { fx: 0, fy: 0 };

  /**
   * Atualiza apenas a vegetação reativa dentro da BOLHA ATIVA da câmera (+ margem)!
   * Custo constante O(1) independente se o mundo tem 1 chunk ou 27 chunks!
   */
  public update(
    dt: number,
    world: WorldMap,
    windField: WindField,
    disturbers: readonly GrassDisturber[],
    enabled: boolean,
    viewCenterX = 0,
    viewCenterY = 0,
    viewWidth = 1400,
    viewHeight = 900,
  ): void {
    // Limita o passo da mola para garantir estabilidade numérica mesmo em lags pontuais
    const safeDt = Math.min(dt, 0.033);
    const simPad = 140;
    const minSimX = viewCenterX - viewWidth * 0.5 - simPad;
    const maxSimX = viewCenterX + viewWidth * 0.5 + simPad;
    const minSimY = viewCenterY - viewHeight * 0.5 - simPad;
    const maxSimY = viewCenterY + viewHeight * 0.5 + simPad;

    if (!enabled) {
      // Se o jogador desligou "Movimento das folhas e grama", estabiliza apenas a bolha ativa
      world.forEachGrassInRect(minSimX, minSimY, maxSimX, maxSimY, (b) => {
        b.bendX = 0;
        b.bendY = 0;
        b.velX = 0;
        b.velY = 0;
      });
      world.forEachFlowerInRect(minSimX, minSimY, maxSimX, maxSimY, (f) => {
        f.bendX = 0;
        f.bendY = 0;
        f.velX = 0;
        f.velY = 0;
      });
      return;
    }

    // ------------------------------------------------------------------------
    // PASSO 1: Interação física dos corpos em movimento (via Grade Espacial!)
    // Só testa as ~20-40 hastes próximas a cada jogador -> super leve mesmo online!
    // ------------------------------------------------------------------------
    for (let dIdx = 0; dIdx < disturbers.length; dIdx++) {
      const body = disturbers[dIdx];
      const r = body.radius;
      const rSq = r * r;
      const bodySpeed = Math.hypot(body.vx, body.vy);
      const speedNorm = clamp(bodySpeed / 260, 0, 1.35);
      const moveDirX = bodySpeed > 8 ? body.vx / bodySpeed : 0;
      const moveDirY = bodySpeed > 8 ? body.vy / bodySpeed : 0;

      // Gramas no raio do corpo
      world.forEachGrassInRect(
        body.x - r,
        body.y - r,
        body.x + r,
        body.y + r,
        (blade) => {
          const dx = blade.x - body.x;
          const dy = blade.y - body.y;
          const distSq = dx * dx + dy * dy;
          if (distSq >= rSq) return;

          const dist = Math.sqrt(distSq);
          const falloff = 1 - dist / r;

          // 1) Abertura radial: empurra as hastes para fora dos pés
          let radX = 0;
          let radY = 0;
          if (dist > 0.5) {
            radX = dx / dist;
            radY = dy / dist;
          } else {
            radX = Math.cos(blade.phase);
            radY = Math.sin(blade.phase);
          }

          // 2) Arrasto direcional: inclina no sentido em que o jogador está passando!
          const partingStrength = (42 + 95 * speedNorm) * body.intensity * falloff;
          const wakeStrength = 175 * speedNorm * body.intensity * falloff;

          blade.velX += (radX * partingStrength + moveDirX * wakeStrength) * safeDt;
          blade.velY += (radY * partingStrength + moveDirY * wakeStrength) * safeDt;
        },
      );

      // Flores no raio do corpo
      world.forEachFlowerInRect(
        body.x - r,
        body.y - r,
        body.x + r,
        body.y + r,
        (flower) => {
          const dx = flower.x - body.x;
          const dy = flower.y - body.y;
          const distSq = dx * dx + dy * dy;
          if (distSq >= rSq) return;

          const dist = Math.sqrt(distSq);
          const falloff = 1 - dist / r;
          const radX = dist > 0.5 ? dx / dist : Math.cos(flower.phase);
          const radY = dist > 0.5 ? dy / dist : Math.sin(flower.phase);

          const push = (36 + 80 * speedNorm) * body.intensity * falloff;
          const wake = 135 * speedNorm * body.intensity * falloff;

          flower.velX += (radX * push + moveDirX * wake) * safeDt;
          flower.velY += (radY * push + moveDirY * wake) * safeDt;
        },
      );
    }

    // ------------------------------------------------------------------------
    // PASSO 2: Integração da mola amortecida + vento dinâmico APENAS na bolha ativa!
    // ------------------------------------------------------------------------
    world.forEachGrassInRect(minSimX, minSimY, maxSimX, maxSimY, (blade) => {
      windField.sampleInto(blade.x, blade.y, this.windBuf);

      // Micro-variação por fase individual para evitar que hastes vizinhas pareçam coladas
      const windX = this.windBuf.fx * (0.85 + 0.15 * Math.sin(blade.phase));
      const windY = this.windBuf.fy * (0.85 + 0.15 * Math.cos(blade.phase));

      const k = BASE_SPRING_K * blade.stiffness;
      const ax = (windX - blade.bendX) * k - blade.velX * BASE_DAMPING;
      const ay = (windY - blade.bendY) * k - blade.velY * BASE_DAMPING;

      blade.velX += ax * safeDt;
      blade.velY += ay * safeDt;
      blade.bendX = clamp(blade.bendX + blade.velX * safeDt, -MAX_BEND, MAX_BEND);
      blade.bendY = clamp(blade.bendY + blade.velY * safeDt, -MAX_BEND, MAX_BEND);
    });

    world.forEachFlowerInRect(minSimX, minSimY, maxSimX, maxSimY, (flower) => {
      windField.sampleInto(flower.x, flower.y, this.windBuf);

      // Flores balançam um pouco mais devagar e com caules mais elásticos
      const targetX = this.windBuf.fx * 0.78;
      const targetY = this.windBuf.fy * 0.78;

      const ax = (targetX - flower.bendX) * 20.0 - flower.velX * 4.4;
      const ay = (targetY - flower.bendY) * 20.0 - flower.velY * 4.4;

      flower.velX += ax * safeDt;
      flower.velY += ay * safeDt;
      flower.bendX = clamp(flower.bendX + flower.velX * safeDt, -13, 13);
      flower.bendY = clamp(flower.bendY + flower.velY * safeDt, -13, 13);
    });
  }
}
