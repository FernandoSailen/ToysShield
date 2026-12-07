/**
 * ============================================================================
 * ARQUIVO: src/core/world/WindField.ts
 * CAMADA: core/world (Simulação Pura — Campo de Vento Dinâmico)
 * RESPONSABILIDADE: Simular o vento que passa em momentos variados, em locais
 *                   diferentes do mapa e em sentidos variados (360°):
 *                   - Uma brisa ambiente suave que gira lentamente;
 *                   - Rajadas localizadas (WindGust) que nascem periodicamente
 *                     em regiões distintas do campo, atravessam o terreno numa
 *                     direção própria e se dissipam suavemente.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts, src/core/world/WorldMap.ts
 * - Usado por: GrassSimulation.ts, WorldRenderer.ts, PlayingScreen.ts
 * ============================================================================
 */

import { clamp, TAU } from '../math/MathUtils.ts';
import type { WorldMap } from './WorldMap.ts';

/**
 * Uma rajada de vento localizada que viaja por uma faixa do mapa numa
 * direção própria (dirX, dirY) e depois se dissipa naturalmente.
 */
export interface WindGust {
  /** Identificador estável (usado pelo renderizador para fitas visuais suaves) */
  readonly id: number;
  /** Posição central atual da rajada no mundo */
  x: number;
  y: number;
  /** Direção unitária de deslocamento da rajada (360° variados) */
  readonly dirX: number;
  readonly dirY: number;
  /** Velocidade de viagem da rajada no mapa (px/s) */
  readonly travelSpeed: number;
  /** Raio de influência sobre as hastes de grama */
  readonly radius: number;
  /** Intensidade máxima de empurrão da rajada (unidades de flexão) */
  readonly peakStrength: number;
  /** Tempo decorrido desde o nascimento */
  age: number;
  /** Duração total da rajada em segundos */
  readonly duration: number;
}

export interface WindSample {
  /** Componente X do empurrão do vento no ponto amostrado */
  fx: number;
  /** Componente Y do empurrão do vento no ponto amostrado */
  fy: number;
}

export class WindField {
  private readonly gusts: WindGust[] = [];
  private elapsedTime = 0;
  private nextGustTimer = 0.8;
  private nextGustId = 1;

  /**
   * Atualiza a brisa ambiente, desloca rajadas ativas, remove as expiradas
   * e gera novas rajadas periódicas em locais e sentidos variados do mapa.
   */
  public update(dt: number, world: WorldMap, focusX = 0, focusY = 0): void {
    this.elapsedTime += dt;

    // 1. Atualiza rajadas ativas e descarta as que já se dissiparam
    for (let i = this.gusts.length - 1; i >= 0; i--) {
      const gust = this.gusts[i];
      gust.age += dt;
      gust.x += gust.dirX * gust.travelSpeed * dt;
      gust.y += gust.dirY * gust.travelSpeed * dt;

      if (gust.age >= gust.duration) {
        this.gusts.splice(i, 1);
      }
    }

    // 2. Gera novas rajadas localizadas ao redor da região ativa da câmera (27 chunks!)
    this.nextGustTimer -= dt;
    if (this.nextGustTimer <= 0 && this.gusts.length < 4) {
      this.spawnGust(world, focusX, focusY);
      // Intervalo variado (entre 1.8s e 3.8s) para que o vento passe "em alguns momentos"
      this.nextGustTimer = 1.8 + Math.random() * 2.0;
    }
  }

  /**
   * Calcula a força instantânea do vento em qualquer coordenada (x, y) do mapa,
   * somando a brisa ambiente + todas as rajadas que alcançam aquele ponto.
   *
   * Obs: recebe um objeto `out` reutilizável para ZERO alocações no loop das 2.000 hastes!
   */
  public sampleInto(x: number, y: number, out: WindSample): void {
    // 1. Brisa ambiente bem suave que muda de direção muito lentamente ao longo do tempo
    const ambientAngle = this.elapsedTime * 0.14 + Math.sin(this.elapsedTime * 0.09) * 0.8;
    const ambientWave =
      0.55 +
      0.45 *
        Math.sin(
          this.elapsedTime * 1.45 +
            x * 0.0045 * Math.cos(ambientAngle) +
            y * 0.0045 * Math.sin(ambientAngle),
        );
    const ambientMag = 2.6 * ambientWave;

    let fx = Math.cos(ambientAngle) * ambientMag;
    let fy = Math.sin(ambientAngle) * ambientMag;

    // 2. Soma a influência espacial de cada rajada localizada ativa
    for (let i = 0; i < this.gusts.length; i++) {
      const gust = this.gusts[i];
      const dx = x - gust.x;
      const dy = y - gust.y;
      const distSq = dx * dx + dy * dy;
      const rSq = gust.radius * gust.radius;
      if (distSq >= rSq) {
        continue;
      }

      // Envelope temporal suave (seno: nasce em 0, atinge pico no meio, morre em 0)
      const lifeRatio = clamp(gust.age / gust.duration, 0, 1);
      const timeEnvelope = Math.sin(Math.PI * lifeRatio);

      // Envelope espacial suave (mais forte no centro da rajada, cai até 0 na borda)
      const distRatio = Math.sqrt(distSq) / gust.radius;
      const spatialFalloff = 1 - distRatio * distRatio;

      // Micro-ondulação interna dentro da própria rajada (sensação de "onda" na grama!)
      const along = dx * gust.dirX + dy * gust.dirY;
      const ripple = 0.78 + 0.22 * Math.sin(along * 0.032 - this.elapsedTime * 7.5);

      const mag = gust.peakStrength * timeEnvelope * spatialFalloff * ripple;
      fx += gust.dirX * mag;
      fy += gust.dirY * mag;
    }

    out.fx = fx;
    out.fy = fy;
  }

  /**
   * Retorna todas as rajadas ativas (somente leitura) para o WorldRenderer
   * desenhar os rastros visuais do vento exatamente onde elas passam.
   */
  public getActiveGusts(): readonly WindGust[] {
    return this.gusts;
  }

  /**
   * Cria uma nova rajada em uma região do mapa apontando para uma direção
   * variada em 360° (norte, sul, leste, oeste e diagonais).
   */
  private spawnGust(world: WorldMap, focusX: number, focusY: number): void {
    const angle = Math.random() * TAU;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    const travelSpeed = 190 + Math.random() * 140;
    const duration = 3.2 + Math.random() * 2.4;

    // Escolhe um ponto-alvo na região ativa ao redor da câmera!
    const targetX = focusX + (Math.random() - 0.5) * world.chunkWidth * 1.15;
    const targetY = focusY + (Math.random() - 0.5) * world.chunkHeight * 1.15;
    const halfTravel = travelSpeed * duration * 0.45;

    this.gusts.push({
      id: this.nextGustId++,
      x: targetX - dirX * halfTravel,
      y: targetY - dirY * halfTravel,
      dirX,
      dirY,
      travelSpeed,
      radius: 210 + Math.random() * 140,
      peakStrength: 13.5 + Math.random() * 8.0,
      age: 0,
      duration,
    });
  }
}
