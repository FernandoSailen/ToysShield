/**
 * ============================================================================
 * ARQUIVO: src/core/entities/Player.ts
 * CAMADA: core/entities (Simulação Pura — Entidade Jogador)
 * RESPONSABILIDADE: Controlar posição, velocidade, normalização WASD e a
 *                   máquina de estados de locomoção do boneco (IDLE, SPRINT
 *                   horizontal/vertical e a transição validada SKID_TURN ->
 *                   PIVOT_3D -> ACCEL ao inverter D <-> A em alta velocidade).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts,
 *               src/core/math/Vector2.ts,
 *               src/core/world/WorldMap.ts
 * - Usado por: StickmanRenderer.ts, PlayingScreen.ts
 * ============================================================================
 */

import { clamp, positiveMod, smoothstep } from '../math/MathUtils.ts';
import { Vector2 } from '../math/Vector2.ts';
import type { WorldMap } from '../world/WorldMap.ts';

/**
 * Estados oficiais de locomoção do personagem.
 * Alinhados 1:1 com a documentação biomecânica validada em docs/referencias/.
 */
export type LocomotionState =
  | 'IDLE'
  | 'SPRINT_HORIZONTAL'
  | 'SPRINT_UP'
  | 'SPRINT_DOWN'
  | 'SKID_TURN'
  | 'PIVOT_3D'
  | 'ACCEL';

/**
 * Constantes biomecânicas compartilhadas entre simulação e animação para
 * garantir "no-slip" perfeito (o pé no chão nunca escorrega!).
 */
export const LOCOMOTION_CONSTANTS = {
  /** Escala visual distante do boneco em relação aos protótipos de 165px */
  RENDER_SCALE: 0.36,
  /** Duração exata de 1 ciclo completo (2 passadas = 60 frames) */
  CYCLE_DURATION: 0.48,
  /** Velocidade no espaço do protótipo: (xF=55 + xB=57) / s=0.30 / 0.48s */
  PROTO_SPEED_PX_SEC: (55 + 57) / 0.3 / 0.48,
  /** Velocidade máxima no mundo (px/s): travada à passada do boneco escalado */
  MAX_SPEED: ((55 + 57) / 0.3 / 0.48) * 0.36,
  /** Distância no mundo percorrida em 1 ciclo completo (u: 0 -> 1) */
  CYCLE_DISTANCE_WORLD: ((55 + 57) / 0.3) * 0.36,

  /** Marcos temporais exatos da sequência de frenagem/giro (Missão 2) */
  T_RUN_END: 0.48,
  T_SKID_END: 0.96,
  T_PIVOT_END: 1.22,
  T_ACCEL_END: 1.92,
} as const;

export class Player {
  /** Posição atual no mundo 2D (ponto do chão sob o quadril) */
  public readonly position: Vector2;
  /** Velocidade atual no mundo 2D (px/s) */
  public readonly velocity = new Vector2(0, 0);

  /** Direção horizontal que o boneco está olhando: +1 (direita) ou -1 (esquerda) */
  public facingX: 1 | -1 = 1;

  /** Estado biomecânico atual */
  public locomotionState: LocomotionState = 'IDLE';

  /** Fase normalizada do ciclo de corrida (0..1 = 60 frames) */
  public cycleU = 0;

  /** Relógio contínuo para respiração em IDLE e micro-variações */
  public stateTime = 0;

  /**
   * Relógio local na linha do tempo da transição validada (0.48s .. 1.92s)
   * usado nos estados SKID_TURN, PIVOT_3D e ACCEL.
   */
  public transitionTime: number = LOCOMOTION_CONSTANTS.T_RUN_END;

  /** Direção em que o jogador estava correndo ANTES de acionar a freada (+1 ou -1) */
  public skidOriginDir: 1 | -1 = 1;

  /** Taxa de aceleração/desaceleração normal em controle livre */
  private readonly freeAcceleration = 1350;
  private readonly freeDeceleration = 1500;

  /** Limiar mínimo de velocidade horizontal (58% do sprint) para disparar derrapagem */
  private readonly skidThreshold = LOCOMOTION_CONSTANTS.MAX_SPEED * 0.58;

  constructor(startX = 0, startY = 0) {
    this.position = new Vector2(startX, startY);
  }

  /**
   * Atualiza física de movimento, máquina de estados de corrida/frenagem e
   * limites do campo em dt segundos.
   *
   * @param dt Delta de tempo em segundos
   * @param movementIntent Vetor NORMALIZADO vindo do InputManager (WASD)
   * @param world Mapa atual para limitar as bordas físicas
   */
  public update(dt: number, movementIntent: Vector2, world: WorldMap): void {
    this.stateTime += dt;

    // 1. Se estivermos na sequência validada de Frenagem -> Giro 3D -> Arrancada
    if (
      this.locomotionState === 'SKID_TURN' ||
      this.locomotionState === 'PIVOT_3D' ||
      this.locomotionState === 'ACCEL'
    ) {
      this.updateSkidSequence(dt, movementIntent, world);
      return;
    }

    // 2. Verifica gatilho da troca rápida D -> A ou A -> D em alta velocidade
    const wantsOppositeX =
      Math.abs(movementIntent.x) > 0.35 &&
      Math.abs(this.velocity.x) >= this.skidThreshold &&
      Math.sign(movementIntent.x) !== Math.sign(this.velocity.x);

    if (wantsOppositeX) {
      this.beginSkidTurn();
      this.updateSkidSequence(dt, movementIntent, world);
      return;
    }

    // 3. Movimento livre normalizado (retas e diagonais com exatamente a mesma velocidade!)
    const maxSpeed = LOCOMOTION_CONSTANTS.MAX_SPEED;
    const hasInput = movementIntent.length() > 0.01;

    if (hasInput) {
      const targetVx = movementIntent.x * maxSpeed;
      const targetVy = movementIntent.y * maxSpeed;
      const step = this.freeAcceleration * dt;

      this.velocity.x = approach(this.velocity.x, targetVx, step);
      this.velocity.y = approach(this.velocity.y, targetVy, step);

      if (Math.abs(movementIntent.x) > 0.1) {
        this.facingX = movementIntent.x >= 0 ? 1 : -1;
      }
    } else {
      // Desacelera suavemente até parar ao soltar todas as teclas
      const currentSpeed = this.velocity.length();
      const drop = this.freeDeceleration * dt;
      if (currentSpeed <= drop) {
        this.velocity.set(0, 0);
      } else {
        const scale = (currentSpeed - drop) / currentSpeed;
        this.velocity.x *= scale;
        this.velocity.y *= scale;
      }
    }

    // 4. Integra posição no mundo e aplica limites físicos do campo
    this.position.x += this.velocity.x * dt;
    this.position.y += this.velocity.y * dt;
    world.clampPosition(this.position);

    // 5. Atualiza estado visual e avança a fase do ciclo sem escorregar o pé!
    const speed = this.velocity.length();
    if (speed < 14) {
      this.locomotionState = 'IDLE';
      this.cycleU = 0;
    } else {
      // Decide se o movimento dominante é vertical (W/S) ou lateral (A/D)
      if (Math.abs(this.velocity.y) > Math.abs(this.velocity.x) * 1.15) {
        this.locomotionState = this.velocity.y < 0 ? 'SPRINT_UP' : 'SPRINT_DOWN';
      } else {
        this.locomotionState = 'SPRINT_HORIZONTAL';
      }

      // Avança cycleU exatamente proporcional à distância percorrida -> ZERO deslize!
      const distanceMoved = speed * dt;
      this.cycleU = positiveMod(
        this.cycleU + distanceMoved / LOCOMOTION_CONSTANTS.CYCLE_DISTANCE_WORLD,
        1,
      );
    }
  }

  /**
   * Inicia o estado SKID_TURN exatamente conforme a fórmula da Missão 2:
   * preserva a velocidade atual entrando no ponto proporcional da curva de freada
   * k = 1 - (|vx| / V_MAX)^(1 / 1.65).
   */
  private beginSkidTurn(): void {
    this.skidOriginDir = this.velocity.x >= 0 ? 1 : -1;
    const speedRatio = clamp(
      Math.abs(this.velocity.x) / LOCOMOTION_CONSTANTS.MAX_SPEED,
      0,
      1,
    );
    const kStart = 1 - Math.pow(speedRatio, 1 / 1.65);
    const skidDuration =
      LOCOMOTION_CONSTANTS.T_SKID_END - LOCOMOTION_CONSTANTS.T_RUN_END;

    this.transitionTime = LOCOMOTION_CONSTANTS.T_RUN_END + kStart * skidDuration;
    this.locomotionState = 'SKID_TURN';
  }

  /**
   * Executa os atos SKID_TURN (0.48..0.96s) -> PIVOT_3D (0.96..1.22s) -> ACCEL (1.22..1.92s)
   * mantendo o deslocamento físico casado à velocidade validada.
   */
  private updateSkidSequence(
    dt: number,
    movementIntent: Vector2,
    world: WorldMap,
  ): void {
    const C = LOCOMOTION_CONSTANTS;
    this.transitionTime += dt;

    // Permite um controle sutil no eixo Y caso o jogador segure diagonal durante a troca
    const targetVy = movementIntent.y * C.MAX_SPEED * 0.45;
    this.velocity.y = approach(this.velocity.y, targetVy, 900 * dt);

    if (this.transitionTime < C.T_SKID_END) {
      this.locomotionState = 'SKID_TURN';
      const k = (this.transitionTime - C.T_RUN_END) / (C.T_SKID_END - C.T_RUN_END);
      this.velocity.x = this.skidOriginDir * C.MAX_SPEED * Math.pow(1 - k, 1.65);
    } else if (this.transitionTime < C.T_PIVOT_END) {
      this.locomotionState = 'PIVOT_3D';
      const k = (this.transitionTime - C.T_SKID_END) / (C.T_PIVOT_END - C.T_SKID_END);
      this.velocity.x =
        -this.skidOriginDir * C.MAX_SPEED * 0.32 * smoothstep(0.6, 1.0, k);
      if (k > 0.5) {
        this.facingX = this.skidOriginDir === 1 ? -1 : 1;
      }
    } else if (this.transitionTime < C.T_ACCEL_END) {
      this.locomotionState = 'ACCEL';
      this.facingX = this.skidOriginDir === 1 ? -1 : 1;
      const k = (this.transitionTime - C.T_PIVOT_END) / (C.T_ACCEL_END - C.T_PIVOT_END);
      const accelRatio = 0.32 + 0.68 * smoothstep(0, 0.85, k);
      this.velocity.x = -this.skidOriginDir * C.MAX_SPEED * accelRatio;

      // Se o jogador soltar todas as teclas no meio da arrancada, devolve controle livre
      if (movementIntent.length() < 0.05) {
        this.locomotionState = 'SPRINT_HORIZONTAL';
        this.cycleU = 0.3;
      }
    } else {
      // Concluiu a transição com 100% da velocidade e ritmo do sprint na nova direção!
      this.facingX = this.skidOriginDir === 1 ? -1 : 1;
      this.velocity.x = this.facingX * C.MAX_SPEED;
      this.locomotionState = 'SPRINT_HORIZONTAL';
      // Fase final calibrada para emendar sem salto com o sprint horizontal
      this.cycleU = 0.42;
    }

    this.position.x += this.velocity.x * dt;
    this.position.y += this.velocity.y * dt;
    world.clampPosition(this.position);
  }

  /**
   * Texto legível para o HUD de diagnóstico ao vivo.
   */
  public getStateLabel(): string {
    switch (this.locomotionState) {
      case 'IDLE':
        return 'Parado (Idle)';
      case 'SPRINT_HORIZONTAL':
        return this.facingX === 1 ? 'Sprint Direita →' : 'Sprint Esquerda ←';
      case 'SPRINT_UP':
        return 'Sprint Costas ↑ (W)';
      case 'SPRINT_DOWN':
        return 'Sprint Frente ↓ (S)';
      case 'SKID_TURN':
        return 'Frenagem · Derrapagem';
      case 'PIVOT_3D':
        return 'Giro 3D (180°)';
      case 'ACCEL':
        return 'Arrancada / Aceleração';
    }
  }
}

function approach(current: number, target: number, maxDelta: number): number {
  if (current < target) {
    return Math.min(current + maxDelta, target);
  }
  return Math.max(current - maxDelta, target);
}
