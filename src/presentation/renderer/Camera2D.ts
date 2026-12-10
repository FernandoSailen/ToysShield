/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/Camera2D.ts
 * CAMADA: presentation/renderer (Câmera 2D de Acompanhamento)
 * RESPONSABILIDADE: Seguir suavemente a posição do jogador no mundo com
 *                   amortecimento independente de FPS e converter coordenadas
 *                   entre espaço do Mundo e espaço da Tela (já preparando
 *                   screenToWorld para o controle do mouse na Etapa 4).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts,
 *               src/core/math/Vector2.ts,
 *               src/core/world/WorldMap.ts
 * - Usado por: WorldRenderer.ts, StickmanRenderer.ts, PlayingScreen.ts
 * ============================================================================
 */

import {
  TAU,
  clamp,
  lerp,
  positiveMod,
  shortestAngleDelta,
} from '../../core/math/MathUtils.ts';
import { Vector2 } from '../../core/math/Vector2.ts';
import type { WorldMap } from '../../core/world/WorldMap.ts';

export class Camera2D {
  /** Centro atual da câmera em coordenadas de mundo */
  public readonly position = new Vector2(0, 0);

  /**
   * Zoom fixo de câmera em 150% (não reversível!):
   * aproxima a ação, destaca detalhes artesanais e reduz em ~55% a área do mundo
   * processada/renderizada por frame (grande ganho de FPS!).
   */
  public readonly zoom = 1.5;

  /**
   * Ângulo atual da câmera em radianos [0, 2π) — rotação orbital 2.5D (Pack 4/13).
   * - 0       = Norte (W ↑)
   * - π/2     = Leste (D →)
   * - π       = Sul   (S ↓)
   * - 3π/2    = Oeste (A ←)
   */
  public yaw = 0;
  /** Ângulo alvo da câmera para amortecimento suave (exponencial) */
  public targetYaw = 0;
  /** Cache trigonométrico atualizado 1× por frame (zero sin/cos por sprite!) */
  private cosYaw = 1;
  private sinYaw = 0;

  /** Velocidade angular atual em rad/s (mola criticamente amortecida p/ inércia real!) */
  private angularVelocity = 0;
  /** Intensidade normalizada da rotação atual (0..1) p/ Vinheta Periférica de Conforto */
  private rotationIntensity = 0;

  /** Velocidade de acompanhamento exponencial (maior = mais colada no boneco) */
  private readonly followSpeed = 8.5;

  /**
   * Posiciona a câmera instantaneamente sobre um alvo (ex: ao entrar no jogo).
   */
  public snapTo(target: Vector2): void {
    this.position.set(target.x, target.y);
  }

  /** Incrementa o ângulo alvo da câmera (ex: ±45° no scroll do mouse) */
  public rotateTargetBy(deltaRad: number): void {
    this.targetYaw = positiveMod(this.targetYaw + deltaRad, TAU);
  }

  /** Define o ângulo alvo da câmera (ex: alinhamento automático pelo escudo ou 0°) */
  public setTargetYaw(rad: number): void {
    this.targetYaw = positiveMod(rad, TAU);
  }

  /** Reseta o alvo da câmera suavemente para o Norte (0°) */
  public resetYaw(): void {
    this.targetYaw = 0;
  }

  /** Reseta instantaneamente ângulo e velocidade angular (ao entrar/reiniciar tela) */
  public snapYawToZero(): void {
    this.yaw = 0;
    this.targetYaw = 0;
    this.angularVelocity = 0;
    this.rotationIntensity = 0;
    this.cosYaw = 1;
    this.sinYaw = 0;
  }

  /** Retorna true se a câmera estiver efetivamente em 0° (caminho rápido zero sin/cos) */
  public isAxisAligned(): boolean {
    return this.yaw < 1e-4 || TAU - this.yaw < 1e-4;
  }

  public getCosYaw(): number {
    return this.cosYaw;
  }

  public getSinYaw(): number {
    return this.sinYaw;
  }

  /** Retorna 0 quando parada e até 1.0 durante giro ativo (alimenta a Vinheta Anti-Tontura) */
  public getRotationIntensity(): number {
    return this.rotationIntensity;
  }

  /**
   * Move a câmera suavemente em direção ao alvo respeitando os limites do mapa
   * e interpola a rotação orbital `yaw` usando mola criticamente amortecida
   * (zero tranco no 1º frame, sem overshoot, inércia configurável + pivô travado
   * no personagem durante o giro para evitar tontura!).
   */
  public follow(
    target: Vector2,
    dt: number,
    viewportWidth: number,
    viewportHeight: number,
    world: WorldMap,
    yawSmoothness = 0.55,
  ): void {
    const safeDt = Math.min(dt, 0.05);

    // 1. Rotação orbital com mola criticamente amortecida (inércia real configurável!)
    //    smoothness 0.15 -> omega ~4.0 (pesada / inércia longa)
    //    smoothness 0.55 -> omega ~10.5 (equilibrada e orgânica)
    //    smoothness 1.00 -> omega ~26.0 (seca / colada no scroll — estilo Snap Comfort)
    const sNorm = clamp((yawSmoothness - 0.15) / 0.85, 0, 1);
    const omega = 3.8 + sNorm * sNorm * 22.5 + sNorm * 3.5;

    const yawDelta = shortestAngleDelta(this.yaw, this.targetYaw);
    if (Math.abs(yawDelta) < 0.0008 && Math.abs(this.angularVelocity) < 0.01) {
      this.yaw = this.targetYaw;
      this.angularVelocity = 0;
    } else if (sNorm >= 0.99 && Math.abs(yawDelta) > 0.0008) {
      // Em 100% (Seca/Linear), transição ultrarrápida sem inércia residual
      const snapAlpha = 1 - Math.exp(-32 * safeDt);
      const step = yawDelta * snapAlpha;
      this.angularVelocity = step / Math.max(safeDt, 1e-4);
      this.yaw = positiveMod(this.yaw + step, TAU);
    } else {
      // Equação analítica de mola criticamente amortecida (zero overshoot em qualquer FPS!)
      const expTerm = Math.exp(-omega * safeDt);
      const err = -yawDelta; // x(0) = current - target
      const v0 = this.angularVelocity;
      const newErr = (err + (v0 + omega * err) * safeDt) * expTerm;
      this.angularVelocity = (v0 - omega * (v0 + omega * err) * safeDt) * expTerm;
      this.yaw = positiveMod(this.targetYaw + newErr, TAU);
    }

    if (this.isAxisAligned() && Math.abs(this.angularVelocity) < 0.01) {
      this.yaw = 0;
      this.cosYaw = 1;
      this.sinYaw = 0;
    } else {
      this.cosYaw = Math.cos(this.yaw);
      this.sinYaw = Math.sin(this.yaw);
    }

    // Intensidade normalizada do giro (suavizada p/ fade in/out orgânico da Vinheta de Conforto)
    const rawIntensity = clamp(Math.abs(this.angularVelocity) / 3.2, 0, 1);
    const vigRate = rawIntensity > this.rotationIntensity ? 16 : 6.5;
    this.rotationIntensity = lerp(
      this.rotationIntensity,
      rawIntensity,
      1 - Math.exp(-vigRate * safeDt),
    );
    if (this.rotationIntensity < 0.004) {
      this.rotationIntensity = 0;
    }

    // 2. Protocolo Anti-Tontura (Anchor-Locked Pivot):
    //    Enquanto gira, crava rapidamente o pivô nos pés do jogador para que o olho
    //    tenha um ponto central 100% estacionário sem bambolear em espiral!
    const effectiveFollow =
      this.rotationIntensity > 0.04
        ? lerp(this.followSpeed, 28.0, Math.min(1, this.rotationIntensity * 1.4))
        : this.followSpeed;
    const alpha = 1 - Math.exp(-effectiveFollow * safeDt);
    this.position.x = lerp(this.position.x, target.x, alpha);
    this.position.y = lerp(this.position.y, target.y, alpha);

    // Limita o enquadramento aos limites globais do mundo expandido (27 chunks!)
    // considerando o zoom fixo de 150% (área visível menor -> menos chunks e mais FPS!)
    const outerMargin = 100;
    const effHalfW = (viewportWidth * 0.5) / this.zoom;
    const effHalfH = (viewportHeight * 0.5) / this.zoom;
    const minCamX = world.minWorldX - outerMargin + effHalfW;
    const maxCamX = world.maxWorldX + outerMargin - effHalfW;
    const minCamY = world.minWorldY - outerMargin + effHalfH;
    const maxCamY = world.maxWorldY + outerMargin - effHalfH;

    this.position.x =
      minCamX < maxCamX ? clamp(this.position.x, minCamX, maxCamX) : (minCamX + maxCamX) * 0.5;
    this.position.y =
      minCamY < maxCamY ? clamp(this.position.y, minCamY, maxCamY) : (minCamY + maxCamY) * 0.5;
  }

  /**
   * Converte um ponto do Mundo (wx, wy) para coordenadas em pixels da Tela
   * escrevendo direto em `out` (zero alocação por frame!).
   * Aplica o zoom fixo de 150% e usa caminho rápido em `yaw === 0`.
   */
  public worldToScreenInto(
    wx: number,
    wy: number,
    viewportWidth: number,
    viewportHeight: number,
    out: Vector2,
  ): Vector2 {
    const dx = wx - this.position.x;
    const dy = wy - this.position.y;
    const z = this.zoom;
    if (this.yaw === 0) {
      return out.set(dx * z + viewportWidth * 0.5, dy * z + viewportHeight * 0.5);
    }
    const c = this.cosYaw * z;
    const s = this.sinYaw * z;
    return out.set(
      dx * c + dy * s + viewportWidth * 0.5,
      -dx * s + dy * c + viewportHeight * 0.5,
    );
  }

  /**
   * Converte um ponto do Mundo (wx, wy) para coordenadas em pixels da Tela.
   */
  public worldToScreen(
    wx: number,
    wy: number,
    viewportWidth: number,
    viewportHeight: number,
  ): Vector2 {
    const out = new Vector2(0, 0);
    return this.worldToScreenInto(wx, wy, viewportWidth, viewportHeight, out);
  }

  /**
   * Converte um ponto da Tela (sx, sy) — ex: cursor do mouse — para o Mundo.
   */
  public screenToWorld(
    sx: number,
    sy: number,
    viewportWidth: number,
    viewportHeight: number,
  ): Vector2 {
    const invZ = 1 / this.zoom;
    const lx = (sx - viewportWidth * 0.5) * invZ;
    const ly = (sy - viewportHeight * 0.5) * invZ;
    if (this.yaw === 0) {
      return new Vector2(this.position.x + lx, this.position.y + ly);
    }
    const c = this.cosYaw;
    const s = this.sinYaw;
    return new Vector2(
      this.position.x + lx * c - ly * s,
      this.position.y + lx * s + ly * c,
    );
  }
}
