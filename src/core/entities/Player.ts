/**
 * ============================================================================
 * ARQUIVO: src/core/entities/Player.ts
 * CAMADA: core/entities (Simulação Pura — Entidade Jogador)
 * RESPONSABILIDADE: Controlar posição, velocidade, orientação contínua em 360°
 *                   (yaw) e a máquina de estados completa de MOVIMENTAÇÃO (5/5):
 *                   1. SPRINT 360° (W, WD, D, SD, S, SA, A, WA + curvas suaves
 *                      com inclinação centrípeta mantendo a mesma fase u);
 *                   2. SKID_TURN -> PIVOT_3D -> ACCEL (< 0.8s) para inversões
 *                      opostas (>= 150°) em qualquer eixo (horizontal, vertical
 *                      e diagonais);
 *                   3. STOP_DECEL -> STOP_RECOVER -> IDLE vivo respirando ao
 *                      soltar todas as teclas (100% cancelável a qualquer frame).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts,
 *               src/core/math/Vector2.ts,
 *               src/core/world/WorldMap.ts
 * - Usado por: StickmanRenderer.ts, PlayingScreen.ts
 * ============================================================================
 */

import {
  clamp,
  DEG,
  lerp,
  positiveMod,
  shortestAngleDelta,
  smoothstep,
  TAU,
} from '../math/MathUtils.ts';
import { Vector2 } from '../math/Vector2.ts';
import type { WorldMap } from '../world/WorldMap.ts';

/**
 * Máquina de estados completa da aba MOVIMENTAÇÃO (5/5 validada).
 */
export type LocomotionState =
  | 'IDLE'
  | 'SPRINT'
  | 'STOP_DECEL'
  | 'STOP_RECOVER'
  | 'SKID_TURN'
  | 'PIVOT_3D'
  | 'ACCEL';

/**
 * Constantes biomecânicas compartilhadas entre simulação e animação para
 * garantir "no-slip" perfeito (o pé no chão nunca escorrega!).
 */
export const LOCOMOTION_CONSTANTS = {
  /** Escala visual distante do boneco (mantém a leitura 3D fiel à arte de Ambiente) */
  RENDER_SCALE: 0.36,
  /** Duração exata de 1 ciclo completo (2 passadas = 60 frames) */
  CYCLE_DURATION: 0.48,
  /** Velocidade no espaço do protótipo: (xF=55 + xB=57) / s=0.30 / 0.48s */
  PROTO_SPEED_PX_SEC: (55 + 57) / 0.3 / 0.48,
  /** Velocidade máxima no mundo (px/s): travada à passada do boneco escalado */
  MAX_SPEED: ((55 + 57) / 0.3 / 0.48) * 0.36,
  /** Distância no mundo percorrida em 1 ciclo completo (u: 0 -> 1) */
  CYCLE_DISTANCE_WORLD: ((55 + 57) / 0.3) * 0.36,

  /** Marcos temporais exatos da sequência de frenagem/giro (Missão 2 e 4) */
  T_SKID_START: 0.48,
  T_SKID_END: 0.96,
  T_PIVOT_END: 1.22,
  T_ACCEL_END: 1.92,

  /** Marcos temporais exatos da parada suave e recomposição (Missão 5) */
  T_STOP_START: 0.48,
  T_STOP_END: 0.96,
  T_RECOV_END: 1.48,
  T_STOP_TOTAL: 2.4,

  /**
   * Velocidade angular nas curvas suaves (Corrida Circular):
   * 187.5°/s na pista circular pura; 235°/s dá resposta ágil em combate mantendo
   * visível a rotação 3D suave entre cardinais e diagonais (W -> WD -> D).
   */
  TURN_RATE_RAD_SEC: 235 * DEG,
  /** Limiar angular de inversão oposta conforme doc da Corrida Circular */
  SKID_ANGLE_THRESHOLD_RAD: 150 * DEG,
} as const;

const COMPASS_LABELS = [
  'W ↑',
  'WD ↗',
  'D →',
  'SD ↘',
  'S ↓',
  'SA ↙',
  'A ←',
  'WA ↖',
] as const;

export class Player {
  /** Posição atual no mundo 2D (ponto do chão sob o quadril) */
  public readonly position: Vector2;
  /** Velocidade atual no mundo 2D (px/s) */
  public readonly velocity = new Vector2(0, 0);

  /**
   * Ângulo atual do corpo em 360° (convenção unificada da Corrida Circular):
   * 0 = W ↑ | π/4 = WD ↗ | π/2 = D → | π = S ↓ | 3π/2 = A ←
   * Começa em D → (90°) para leitura lateral imediata.
   */
  public yaw: number = Math.PI * 0.5;

  /** Sentido da curva atual (+1 horário, -1 anti-horário) para inclinação centrípeta */
  public turnDir: 1 | -1 = 1;

  /** Inclinação centrípeta atual em graus (0° em reta, até 11° em curvas) */
  public bankDeg = 0;

  /** Estado biomecânico atual */
  public locomotionState: LocomotionState = 'IDLE';

  /** Fase normalizada do ciclo de corrida (0..1 = 60 frames) */
  public cycleU = 0;

  /** Relógio contínuo usado na respiração calma do IDLE */
  public idleTime = 0;

  /**
   * Relógio local na linha do tempo da parada suave (0.48s .. 2.40s)
   * usado nos estados STOP_DECEL e STOP_RECOVER.
   */
  public stopTime: number = LOCOMOTION_CONSTANTS.T_STOP_START;

  /**
   * Relógio local na linha do tempo da frenagem com giro 3D (0.48s .. 1.92s)
   * usado nos estados SKID_TURN, PIVOT_3D e ACCEL.
   */
  public transitionTime: number = LOCOMOTION_CONSTANTS.T_SKID_START;

  /** Ângulo em que o jogador estava correndo ANTES de disparar a frenagem 360° */
  public skidOriginYaw: number = Math.PI * 0.5;

  /** Escalar atual de velocidade (0..MAX_SPEED) durante SPRINT normal */
  private currentSpeed = 0;

  /** Taxa de arrancada ao sair do parado (IDLE -> SPRINT) */
  private readonly startAcceleration = 1350;

  /** Limiar mínimo de velocidade (58% do sprint) para disparar derrapagem + giro 3D */
  private readonly skidSpeedThreshold = LOCOMOTION_CONSTANTS.MAX_SPEED * 0.58;

  constructor(startX = 0, startY = 0) {
    this.position = new Vector2(startX, startY);
  }

  /**
   * Atualiza física de movimento 360°, curvas suaves, frenagem/giro 3D e
   * parada/recomposição em dt segundos.
   *
   * @param dt Delta de tempo em segundos
   * @param movementIntent Vetor NORMALIZADO vindo do InputManager (WASD)
   * @param world Mapa atual para limitar as bordas físicas
   */
  public update(dt: number, movementIntent: Vector2, world: WorldMap): void {
    const hasInput = movementIntent.length() > 0.01;
    const targetYaw = hasInput
      ? positiveMod(Math.atan2(movementIntent.x, -movementIntent.y), TAU)
      : this.yaw;

    // 1. Sequência de Frenagem + Giro 3D + Arrancada (em qualquer direção 360°!)
    if (
      this.locomotionState === 'SKID_TURN' ||
      this.locomotionState === 'PIVOT_3D' ||
      this.locomotionState === 'ACCEL'
    ) {
      this.updateSkidSequence(dt, hasInput, targetYaw, world);
      return;
    }

    // 2. Sequência de Parada Suave e Recomposição (Sprint -> Idle)
    if (
      this.locomotionState === 'STOP_DECEL' ||
      this.locomotionState === 'STOP_RECOVER'
    ) {
      if (hasInput) {
        // 100% cancelável a qualquer instante ao apertar uma tecla!
        const delta = Math.abs(shortestAngleDelta(this.yaw, targetYaw));
        if (
          this.locomotionState === 'STOP_DECEL' &&
          this.currentSpeed >= this.skidSpeedThreshold &&
          delta >= LOCOMOTION_CONSTANTS.SKID_ANGLE_THRESHOLD_RAD
        ) {
          this.beginSkidTurn();
          this.updateSkidSequence(dt, hasInput, targetYaw, world);
          return;
        }

        // Retoma o sprint suavemente preservando a direção se ainda havia velocidade
        if (this.currentSpeed < 20) {
          this.yaw = targetYaw;
        }
        this.locomotionState = 'SPRINT';
      } else {
        this.updateStopSequence(dt, world);
        return;
      }
    }

    // 3. Estado IDLE (parado respirando vivo no último ângulo yaw)
    if (this.locomotionState === 'IDLE') {
      this.idleTime += dt;
      this.bankDeg = lerp(this.bankDeg, 0, 1 - Math.exp(-12 * dt));
      this.velocity.set(0, 0);
      this.currentSpeed = 0;

      if (!hasInput) {
        return;
      }

      // Sai do Idle direto na direção pedida
      this.yaw = targetYaw;
      this.cycleU = 0;
      this.locomotionState = 'SPRINT';
    }

    // 4. Estado SPRINT 360° (Corrida Circular Unificada)
    if (!hasInput) {
      // Soltou todas as teclas após correr -> entra na parada suave (SEM corte seco!)
      if (this.currentSpeed >= LOCOMOTION_CONSTANTS.MAX_SPEED * 0.22) {
        this.beginStopSequence();
        this.updateStopSequence(dt, world);
      } else {
        this.currentSpeed = 0;
        this.velocity.set(0, 0);
        this.locomotionState = 'IDLE';
        this.idleTime = 0;
      }
      return;
    }

    // Verifica diferença angular entre direção atual e nova direção desejada
    const angleDelta = shortestAngleDelta(this.yaw, targetYaw);
    const absDelta = Math.abs(angleDelta);

    // Regra da Corrida Circular: |Δθ| >= 150° em alta velocidade -> Frenada + Giro 3D!
    if (
      absDelta >= LOCOMOTION_CONSTANTS.SKID_ANGLE_THRESHOLD_RAD &&
      this.currentSpeed >= this.skidSpeedThreshold
    ) {
      this.beginSkidTurn();
      this.updateSkidSequence(dt, hasInput, targetYaw, world);
      return;
    }

    // Curva suave (|Δθ| < 150°): gira pelo arco mais curto mantendo a fase u!
    const maxStep = LOCOMOTION_CONSTANTS.TURN_RATE_RAD_SEC * dt;
    let targetBankDeg = 0;

    if (absDelta > 0.004) {
      this.turnDir = angleDelta >= 0 ? 1 : -1;
      const step = Math.min(absDelta, maxStep);
      this.yaw = positiveMod(this.yaw + this.turnDir * step, TAU);
      // Inclinação centrípeta proporcional ao esforço da curva (até os 11° validados!)
      targetBankDeg = clamp(absDelta / (35 * DEG), 0.25, 1) * 11;
    }

    this.bankDeg = lerp(this.bankDeg, targetBankDeg, 1 - Math.exp(-14 * dt));

    // Acelera até 100% da velocidade máxima (igual em retas e diagonais!)
    this.currentSpeed = Math.min(
      LOCOMOTION_CONSTANTS.MAX_SPEED,
      this.currentSpeed + this.startAcceleration * dt,
    );

    const dirX = Math.sin(this.yaw);
    const dirY = -Math.cos(this.yaw);
    this.velocity.set(dirX * this.currentSpeed, dirY * this.currentSpeed);

    // Integra posição no mundo e aplica limites físicos do campo
    this.position.x += this.velocity.x * dt;
    this.position.y += this.velocity.y * dt;
    world.clampPosition(this.position);

    // Avança a fase do ciclo travada à distância real percorrida -> ZERO foot slip!
    const distanceMoved = this.currentSpeed * dt;
    this.cycleU = positiveMod(
      this.cycleU + distanceMoved / LOCOMOTION_CONSTANTS.CYCLE_DISTANCE_WORLD,
      1,
    );
  }

  /**
   * Inicia a Parada Suave (Missão 5) entrando no ponto exato da curva de
   * desaceleração v(k) = V_MAX * (1 - k)^1.85 compatível com a velocidade atual.
   */
  private beginStopSequence(): void {
    const C = LOCOMOTION_CONSTANTS;
    const speedRatio = clamp(this.currentSpeed / C.MAX_SPEED, 0, 1);
    const kStart = 1 - Math.pow(speedRatio, 1 / 1.85);
    const decelDur = C.T_STOP_END - C.T_STOP_START;

    this.stopTime = C.T_STOP_START + kStart * decelDur;
    this.locomotionState = 'STOP_DECEL';
    this.bankDeg = 0;
  }

  /**
   * Avança os atos da Parada Suave:
   * - STOP_DECEL (0.48s -> 0.96s): desacelera até 0% deslizando suavemente no sentido de yaw;
   * - STOP_RECOVER (0.96s -> 1.48s): parado no chão, recolhe o pé num passo curto e ergue o corpo;
   * - IDLE (>= 1.48s): assenta na respiração calma contínua.
   */
  private updateStopSequence(dt: number, world: WorldMap): void {
    const C = LOCOMOTION_CONSTANTS;
    this.stopTime += dt;
    this.bankDeg = lerp(this.bankDeg, 0, 1 - Math.exp(-12 * dt));

    if (this.stopTime < C.T_STOP_END) {
      this.locomotionState = 'STOP_DECEL';
      const k = (this.stopTime - C.T_STOP_START) / (C.T_STOP_END - C.T_STOP_START);
      this.currentSpeed = C.MAX_SPEED * Math.pow(1 - k, 1.85);

      const dirX = Math.sin(this.yaw);
      const dirY = -Math.cos(this.yaw);
      this.velocity.set(dirX * this.currentSpeed, dirY * this.currentSpeed);

      this.position.x += this.velocity.x * dt;
      this.position.y += this.velocity.y * dt;
      world.clampPosition(this.position);
    } else if (this.stopTime < C.T_RECOV_END) {
      this.locomotionState = 'STOP_RECOVER';
      this.currentSpeed = 0;
      this.velocity.set(0, 0);
    } else {
      this.locomotionState = 'IDLE';
      this.currentSpeed = 0;
      this.velocity.set(0, 0);
      this.idleTime = 0;
    }
  }

  /**
   * Inicia a Frenagem + Giro 3D em 360° preservando o ângulo atual de corrida
   * e entrando na curva v(k) = V_MAX * (1 - k)^1.65 na velocidade real do player.
   */
  private beginSkidTurn(): void {
    const C = LOCOMOTION_CONSTANTS;
    this.skidOriginYaw = this.yaw;
    this.bankDeg = 0;

    const speedRatio = clamp(this.currentSpeed / C.MAX_SPEED, 0, 1);
    const kStart = 1 - Math.pow(speedRatio, 1 / 1.65);
    const skidDur = C.T_SKID_END - C.T_SKID_START;

    this.transitionTime = C.T_SKID_START + kStart * skidDur;
    this.locomotionState = 'SKID_TURN';
  }

  /**
   * Executa os atos SKID_TURN -> PIVOT_3D -> ACCEL ao longo do vetor skidOriginYaw.
   */
  private updateSkidSequence(
    dt: number,
    hasInput: boolean,
    targetYaw: number,
    world: WorldMap,
  ): void {
    const C = LOCOMOTION_CONSTANTS;
    this.transitionTime += dt;

    const originDirX = Math.sin(this.skidOriginYaw);
    const originDirY = -Math.cos(this.skidOriginYaw);
    const oppositeYaw = positiveMod(this.skidOriginYaw + Math.PI, TAU);

    let signedSpeed = 0;

    if (this.transitionTime < C.T_SKID_END) {
      this.locomotionState = 'SKID_TURN';
      const k = (this.transitionTime - C.T_SKID_START) / (C.T_SKID_END - C.T_SKID_START);
      signedSpeed = C.MAX_SPEED * Math.pow(1 - k, 1.65);
      this.yaw = this.skidOriginYaw;
    } else if (this.transitionTime < C.T_PIVOT_END) {
      this.locomotionState = 'PIVOT_3D';
      const k = (this.transitionTime - C.T_SKID_END) / (C.T_PIVOT_END - C.T_SKID_END);
      signedSpeed = -C.MAX_SPEED * 0.32 * smoothstep(0.6, 1.0, k);
      if (k > 0.5) {
        this.yaw = oppositeYaw;
      }
    } else if (this.transitionTime < C.T_ACCEL_END) {
      this.locomotionState = 'ACCEL';
      this.yaw = oppositeYaw;
      const k = (this.transitionTime - C.T_PIVOT_END) / (C.T_ACCEL_END - C.T_PIVOT_END);
      const accelRatio = 0.32 + 0.68 * smoothstep(0, 0.85, k);
      signedSpeed = -C.MAX_SPEED * accelRatio;

      // Se o jogador soltar as teclas durante a arrancada, entra na parada suave!
      if (!hasInput) {
        this.currentSpeed = Math.abs(signedSpeed);
        this.beginStopSequence();
        return;
      }

      // Se o jogador puxar uma curva diagonal durante a arrancada, ajusta suave o ângulo
      const deltaFromOpp = shortestAngleDelta(oppositeYaw, targetYaw);
      if (Math.abs(deltaFromOpp) > 25 * DEG && k > 0.25) {
        this.currentSpeed = Math.abs(signedSpeed);
        this.locomotionState = 'SPRINT';
        this.cycleU = 0.35;
        return;
      }
    } else {
      // Termina exatamente em 100% da velocidade no sprint da nova direção!
      this.yaw = oppositeYaw;
      this.currentSpeed = C.MAX_SPEED;
      this.locomotionState = 'SPRINT';
      this.cycleU = 0.42;
      signedSpeed = -C.MAX_SPEED;
    }

    this.currentSpeed = Math.abs(signedSpeed);
    this.velocity.set(originDirX * signedSpeed, originDirY * signedSpeed);

    this.position.x += this.velocity.x * dt;
    this.position.y += this.velocity.y * dt;
    world.clampPosition(this.position);
  }

  /**
   * Retorna o rótulo da bússola de 8 direções + ângulo atual (ex: "WD ↗ · 45°").
   */
  public getCompassLabel(): string {
    const deg = Math.round(positiveMod(this.yaw / DEG, 360)) % 360;
    const idx = Math.round(deg / 45) % 8;
    return `${COMPASS_LABELS[idx]} · ${deg}°`;
  }

  /**
   * Texto legível para o HUD de diagnóstico ao vivo.
   */
  public getStateLabel(): string {
    switch (this.locomotionState) {
      case 'IDLE':
        return 'Idle vivo';
      case 'SPRINT':
        return this.bankDeg > 2.5 ? 'Sprint · Curva 3D' : 'Sprint';
      case 'STOP_DECEL':
        return 'Desacelerando';
      case 'STOP_RECOVER':
        return 'Se recompondo';
      case 'SKID_TURN':
        return 'Frenagem · Derrapagem';
      case 'PIVOT_3D':
        return 'Giro 3D (180°)';
      case 'ACCEL':
        return 'Arrancada / Aceleração';
    }
  }
}
