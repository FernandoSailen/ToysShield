/**
 * ============================================================================
 * ARQUIVO: src/core/entities/Player.ts
 * CAMADA: core/entities (Simulação Pura — Entidade Jogador)
 * RESPONSABILIDADE: Controlar posição, velocidade, orientação contínua 360° e
 *                   toda a máquina de estados de locomoção + guarda parada:
 *                   - Clique único em Shift alterna ANDAR (WALK) <-> CORRER (SPRINT);
 *                   - WALK: anda mais devagar em 360° e para suavemente apenas
 *                     reduzindo a velocidade (reaproveitando o ciclo -> Idle);
 *                   - SPRINT: corrida 360° com curvas centrípetas, frenagem/giro
 *                     3D (< 0.8s) em inversões >= 150° e parada com recomposição;
 *                   - GUARD_STANCE: quando parado e o mouse está ativo, entra na
 *                     Base de Guarda 3D ("um pé à frente e outro atrás") rodando
 *                     360° conforme a mira com micro-passos nos pés!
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
 * Máquina de estados unificada de MOVIMENTAÇÃO + GUARDA ESTÁTICA.
 */
export type LocomotionState =
  | 'IDLE'
  | 'GUARD_STANCE'
  | 'WALK'
  | 'SPRINT_LAUNCH'
  | 'SPRINT'
  | 'STOP_DECEL'
  | 'STOP_RECOVER'
  | 'SKID_TURN'
  | 'PIVOT_3D'
  | 'ACCEL';

/**
 * Informações de mira do mouse passadas ao Player para comandar a Base de Guarda
 * quando o personagem está parado e o mouse está ativo.
 */
export interface PlayerGuardInput {
  /** True se Mão Esquerda (Escudo) está ativa via clique esquerdo */
  shieldActive: boolean;
  /** True se Mão Direita (Espada) está ativa via clique direito */
  swordActive: boolean;
  /** Ângulo 3D da mira no plano XZ (mesma convenção: 0 = W ↑, π/2 = D →) */
  aimYaw: number;
  /** Elevação vertical da mira [-0.45..+0.55] */
  aimElev: number;
  /** Intensidade de projeção/avanço à frente (0..1, sobe ao clicar/estocar) */
  thrustIntensity: number;
}

export const LOCOMOTION_CONSTANTS = {
  /** Escala visual distante do boneco (mantém a leitura 3D fiel à arte de Ambiente) */
  RENDER_SCALE: 0.36,
  /** Duração exata de 1 ciclo de sprint (2 passadas = 60 frames) */
  CYCLE_DURATION: 0.48,
  /** Velocidade no espaço do protótipo: (xF=55 + xB=57) / s=0.30 / 0.48s */
  PROTO_SPEED_PX_SEC: (55 + 57) / 0.3 / 0.48,
  /** Velocidade máxima correndo no mundo (px/s) */
  MAX_SPEED: ((55 + 57) / 0.3 / 0.48) * 0.36,
  /** Velocidade de caminhada (~46% da corrida — natural, tática e controlada) */
  WALK_SPEED: ((55 + 57) / 0.3 / 0.48) * 0.36 * 0.46,
  /** Distância no mundo por ciclo de sprint (no-slip perfeito) */
  CYCLE_DISTANCE_WORLD: ((55 + 57) / 0.3) * 0.36,
  /** Distância no mundo por ciclo de caminhada (passada mais curta -> no-slip!) */
  WALK_CYCLE_DISTANCE_WORLD: ((34 + 34) / 0.56) * 0.36,

  /** Duração exata da Arrancada Exponencial (Parado -> Sprint 100% em 0.50s!) */
  T_LAUNCH_DURATION: 0.5,

  /** Marcos temporais exatos da frenagem/giro 3D (Missões 2 e 4) */
  T_SKID_START: 0.48,
  T_SKID_END: 0.96,
  T_PIVOT_END: 1.22,
  T_ACCEL_END: 1.92,

  /** Marcos temporais exatos da parada suave e recomposição (Missão 5) */
  T_STOP_START: 0.48,
  T_STOP_END: 0.96,
  T_RECOV_END: 1.48,
  T_STOP_TOTAL: 2.4,

  /** Velocidade angular nas curvas suaves (rad/s) */
  TURN_RATE_RAD_SEC: 235 * DEG,
  /** Velocidade angular caminhando (curva mais fechada e ágil no lugar) */
  WALK_TURN_RATE_RAD_SEC: 390 * DEG,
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

  /** Modo alternado por clique único em Shift: false = ANDAR, true = CORRER */
  public sprintMode = false;

  /**
   * Etapa 6.4 — Postura de Agachar (0 = em pé, 1 = agachado pleno):
   * - Permite ataques baixos, defesa linear baixa com escudo e alcançar o lago!
   */
  public crouchAmount = 0;
  public isCrouching = false;

  /**
   * Refinamento de Combate — Reação Física Real ao Tomar Golpe ou Bloquear:
   * - knockbackVx / Vy: impulso de recuo físico que NÃO é apagado em IDLE/GUARD_STANCE!
   * - hitRecoil (0..1): chicoteio do tronco para trás ao sofrer dano no corpo;
   * - blockRecoil (0..1): absorção nos joelhos e tronco ao aparar golpe no escudo.
   */
  public knockbackVx = 0;
  public knockbackVy = 0;
  public hitRecoil = 0;
  public hitRecoilDirX = 0;
  public hitRecoilDirY = 0;
  public blockRecoil = 0;

  /**
   * Mistura contínua entre caminhada (0) e sprint (1) para transição fluida ao
   * apertar Shift em movimento sem corte seco!
   */
  public gaitBlend = 0;

  /**
   * Peso da caminhada (0 = parado/Idle, 1 = caminhando pleno).
   * Permite parar da caminhada apenas reduzindo a velocidade e fundindo ao Idle!
   */
  public walkWeight = 0;

  /** Ângulo atual do corpo em 360° (0 = W ↑, π/2 = D →, π = S ↓, 3π/2 = A ←) */
  public yaw: number = Math.PI * 0.5;
  public turnDir: 1 | -1 = 1;
  public bankDeg = 0;

  /** Estado biomecânico atual */
  public locomotionState: LocomotionState = 'IDLE';

  /** Fase normalizada do ciclo de locomoção (0..1) */
  public cycleU = 0;

  /** Relógio contínuo usado na respiração do IDLE e da Base de Guarda */
  public idleTime = 0;

  /** Relógio da parada suave (STOP_DECEL / STOP_RECOVER) */
  public stopTime: number = LOCOMOTION_CONSTANTS.T_STOP_START;

  /** Relógio da arrancada exponencial (SPRINT_LAUNCH: 0 -> 0.50s -> SPRINT em u=0.0) */
  public launchTime = 0;

  /** Intensidade normalizada de super velocidade ativa (0 = normal, 0..1 = Poção Azul+) */
  public superSpeedFactor = 0;

  /** Multiplicador de inércia de frenagem capturado ao frear em alta velocidade (1.0..2.35) */
  public stopInertiaMult = 1.0;

  /** Flag de consumo único para disparar o estouro sônico ao arrancar em super velocidade */
  private pendingSonicLaunchIntensity = 0;

  /** Relógio da frenagem com giro 3D (SKID_TURN / PIVOT_3D / ACCEL) */
  public transitionTime: number = LOCOMOTION_CONSTANTS.T_SKID_START;
  public skidOriginYaw: number = Math.PI * 0.5;

  /** Pack 7/13 — Profundidade atual na água do lago (0 = terra firme, 1 = submerso até o torso!) */
  public waterDepth = 0;

  // ==================== ESTADO DA BASE DE GUARDA PARADO (ATAQUE-GUARDA-MOUSE) ====================
  /** Ativação suave da Base de Guarda (0 = Idle relaxado, 1 = Base de Guarda firme) */
  public guardActiveAmt = 0;
  /** Projeção à frente do quadril/espada ao clicar (0..1) */
  public guardThrustAmt = 0;
  /** Direção 3D suavizada da mira durante a guarda parada */
  public guardAimYaw: number = Math.PI * 0.5;
  /** Elevação vertical suavizada da mira [-0.45..+0.55] */
  public guardAimElev = 0;
  /** Fase acumulada dos micro-passos alternados nos pés ao girar o mouse 360° */
  public guardFootStep = 0;
  public guardShieldOn = false;
  public guardSwordOn = false;

  private currentSpeed = 0;
  private readonly walkAcceleration = 680;
  private readonly walkDeceleration = 540;
  private readonly sprintAcceleration = 1350;
  private readonly skidSpeedThreshold = LOCOMOTION_CONSTANTS.MAX_SPEED * 0.58;

  constructor(startX = 0, startY = 0) {
    this.position = new Vector2(startX, startY);
  }

  public consumeSonicLaunchTrigger(): number {
    const v = this.pendingSonicLaunchIntensity;
    this.pendingSonicLaunchIntensity = 0;
    return v;
  }

  /**
   * Clique único na tecla Shift alterna entre modo ANDAR e modo CORRER.
   */
  public toggleSprintMode(): void {
    this.sprintMode = !this.sprintMode;
  }

  /**
   * Aplica recuo físico real (knockback) + reação corporal ao tomar golpe ou bloquear!
   */
  public applyCombatRecoil(
    knockVx: number,
    knockVy: number,
    kind: 'HIT' | 'BLOCK',
    intensity = 1,
  ): void {
    this.knockbackVx += knockVx;
    this.knockbackVy += knockVy;
    const len = Math.hypot(knockVx, knockVy) || 1;
    this.hitRecoilDirX = knockVx / len;
    this.hitRecoilDirY = knockVy / len;

    if (kind === 'HIT') {
      this.hitRecoil = Math.max(this.hitRecoil, clamp(0.65 + intensity * 0.35, 0.65, 1.0));
    } else {
      this.blockRecoil = Math.max(this.blockRecoil, clamp(0.45 + intensity * 0.4, 0.45, 0.9));
    }
  }

  /**
   * Atualiza locomoção 360° (Andar / Correr / Curvas / Frenagem 3D / Parada)
   * e a Base de Guarda Parado quando o mouse está ativo.
   */
  public update(
    dt: number,
    movementIntent: Vector2,
    world: WorldMap,
    guardInput: PlayerGuardInput,
    crouchInput = false,
    moveSpeedMultiplier = 1.0,
  ): void {
    // 0. Integra recuo físico real de combate (knockback) + decaimento da reação corporal!
    this.hitRecoil = Math.max(0, this.hitRecoil - dt * 3.1);
    this.blockRecoil = Math.max(0, this.blockRecoil - dt * 5.2);
    if (Math.hypot(this.knockbackVx, this.knockbackVy) > 2) {
      this.position.x += this.knockbackVx * dt;
      this.position.y += this.knockbackVy * dt;
      world.clampPosition(this.position);
      const kbDecay = Math.exp(-9.5 * dt);
      this.knockbackVx *= kbDecay;
      this.knockbackVy *= kbDecay;
    } else {
      this.knockbackVx = 0;
      this.knockbackVy = 0;
    }

    // Pack 7/13 — Profundidade gradual dentro dos lagos (0 = terra firme, 1 = submerso até o torso!)
    const targetWaterDepth = world.getLakeWaterDepth(this.position.x, this.position.y);
    this.waterDepth += (targetWaterDepth - this.waterDepth) * (1 - Math.exp(-10 * dt));
    if (targetWaterDepth === 0 && this.waterDepth < 0.01) {
      this.waterDepth = 0;
    }

    // Dentro d'água profunda: arrasto aquático natural e desativa sprint explosivo!
    if (this.waterDepth > 0.42 && this.sprintMode) {
      this.sprintMode = false;
    }
    moveSpeedMultiplier *= lerp(1.0, 0.54, this.waterDepth);
    const effectiveSpeedMult = moveSpeedMultiplier;

    // Etapa 6.4: Atualiza suavemente a postura de Agachar (reflexo ágil para bloquear golpes baixos!)
    const targetCrouch = crouchInput && this.waterDepth < 0.35 ? 1 : 0;
    const crouchRate = crouchInput ? 15 : 12;
    this.crouchAmount += (targetCrouch - this.crouchAmount) * (1 - Math.exp(-crouchRate * dt));
    if (!crouchInput && this.crouchAmount < 0.01) {
      this.crouchAmount = 0;
    }
    this.isCrouching = this.crouchAmount > 0.45;

    // Agachado não dispara sprint pleno (caminhada baixa tática!)
    if (crouchInput && this.sprintMode) {
      this.sprintMode = false;
    }

    const hasInput = movementIntent.length() > 0.01;
    const mouseEngaged = guardInput.shieldActive || guardInput.swordActive;
    const targetYaw = hasInput
      ? positiveMod(Math.atan2(movementIntent.x, -movementIntent.y), TAU)
      : this.yaw;

    // 1. Sequência de Frenagem + Giro 3D + Arrancada (exclusiva de alta velocidade em SPRINT)
    if (
      this.locomotionState === 'SKID_TURN' ||
      this.locomotionState === 'PIVOT_3D' ||
      this.locomotionState === 'ACCEL'
    ) {
      this.guardActiveAmt = lerp(this.guardActiveAmt, 0, 1 - Math.exp(-14 * dt));
      this.updateSkidSequence(dt, hasInput, targetYaw, world);
      return;
    }

    // 1.5. Arrancada Exponencial (Parado -> Sprint 100% em 0.50s, entregando u = 0.0 sem tranco!)
    if (this.locomotionState === 'SPRINT_LAUNCH') {
      this.guardActiveAmt = lerp(this.guardActiveAmt, 0, 1 - Math.exp(-14 * dt));
      this.updateSprintLaunch(dt, hasInput, targetYaw, world, effectiveSpeedMult);
      return;
    }

    // 2. Parada suave pós-sprint (STOP_DECEL -> STOP_RECOVER -> IDLE)
    if (
      this.locomotionState === 'STOP_DECEL' ||
      this.locomotionState === 'STOP_RECOVER'
    ) {
      if (hasInput) {
        const delta = Math.abs(shortestAngleDelta(this.yaw, targetYaw));
        if (
          this.sprintMode &&
          this.locomotionState === 'STOP_DECEL' &&
          this.currentSpeed >= this.skidSpeedThreshold &&
          delta >= LOCOMOTION_CONSTANTS.SKID_ANGLE_THRESHOLD_RAD
        ) {
          this.beginSkidTurn();
          this.updateSkidSequence(dt, hasInput, targetYaw, world);
          return;
        }

        if (this.currentSpeed < 20) {
          this.yaw = targetYaw;
          if (this.sprintMode) {
            this.beginSprintLaunch(targetYaw, effectiveSpeedMult);
            this.updateSprintLaunch(dt, hasInput, targetYaw, world, effectiveSpeedMult);
            return;
          }
        }
        this.locomotionState = this.sprintMode ? 'SPRINT' : 'WALK';
      } else if (mouseEngaged && this.locomotionState === 'STOP_RECOVER') {
        // Se ativar o mouse já parado na recomposição, entra direto na Base de Guarda!
        this.enterGuardStance(guardInput);
        this.updateGuardStance(dt, guardInput);
        return;
      } else {
        this.updateStopSequence(dt, world);
        return;
      }
    }

    // 3. Base de Guarda Parado (mouse ativo sem WASD!)
    if (this.locomotionState === 'GUARD_STANCE') {
      if (hasInput) {
        // Sai imediatamente da guarda para arrancada (se Shift ligado) ou caminhada!
        this.yaw = targetYaw;
        this.guardActiveAmt = 0;
        this.guardThrustAmt = 0;
        this.cycleU = 0;
        if (this.sprintMode) {
          this.beginSprintLaunch(targetYaw, moveSpeedMultiplier);
          this.updateSprintLaunch(dt, hasInput, targetYaw, world, moveSpeedMultiplier);
          return;
        }
        this.locomotionState = 'WALK';
      } else {
        this.updateGuardStance(dt, guardInput);
        return;
      }
    }

    // 4. Estado IDLE (parado respirando no último ângulo yaw)
    if (this.locomotionState === 'IDLE') {
      this.idleTime += dt;
      this.bankDeg = lerp(this.bankDeg, 0, 1 - Math.exp(-12 * dt));
      this.walkWeight = lerp(this.walkWeight, 0, 1 - Math.exp(-12 * dt));
      this.gaitBlend = lerp(this.gaitBlend, this.sprintMode ? 1 : 0, 1 - Math.exp(-8 * dt));
      this.velocity.set(0, 0);
      this.currentSpeed = 0;
      this.superSpeedFactor = 0;

      if (hasInput) {
        this.yaw = targetYaw;
        this.cycleU = 0;
        if (this.sprintMode) {
          this.beginSprintLaunch(targetYaw, moveSpeedMultiplier);
          this.updateSprintLaunch(dt, hasInput, targetYaw, world, moveSpeedMultiplier);
          return;
        }
        this.locomotionState = 'WALK';
      } else if (mouseEngaged) {
        this.enterGuardStance(guardInput);
        this.updateGuardStance(dt, guardInput);
        return;
      } else {
        return;
      }
    }

    // 5. Locomoção Ativa: WALK (andar) ou SPRINT (correr via toggle Shift)
    this.guardActiveAmt = lerp(this.guardActiveAmt, 0, 1 - Math.exp(-14 * dt));

    if (!hasInput) {
      // Soltou todas as teclas:
      // - Se estava CORRENDO rápido -> usa Parada Suave + Recomposição (Missão 5);
      // - Se estava ANDANDO -> apenas reduz a velocidade reaproveitando a animação de caminhada!
      if (this.gaitBlend > 0.55 && this.currentSpeed >= LOCOMOTION_CONSTANTS.MAX_SPEED * 0.45) {
        this.beginStopSequence();
        this.updateStopSequence(dt, world);
        return;
      }

      // Desaceleração suave da caminhada até 0% -> funde organicamente no Idle!
      this.locomotionState = 'WALK';
      this.gaitBlend = lerp(this.gaitBlend, 0, 1 - Math.exp(-9 * dt));
      this.bankDeg = lerp(this.bankDeg, 0, 1 - Math.exp(-12 * dt));
      this.currentSpeed = Math.max(0, this.currentSpeed - this.walkDeceleration * dt);

      const dirX = Math.sin(this.yaw);
      const dirY = -Math.cos(this.yaw);
      this.velocity.set(dirX * this.currentSpeed, dirY * this.currentSpeed);
      this.position.x += this.velocity.x * dt;
      this.position.y += this.velocity.y * dt;
      world.clampPosition(this.position);

      this.walkWeight = clamp(this.currentSpeed / LOCOMOTION_CONSTANTS.WALK_SPEED, 0, 1);
      if (this.currentSpeed > 4) {
        this.cycleU = positiveMod(
          this.cycleU +
            (this.currentSpeed * dt) / LOCOMOTION_CONSTANTS.WALK_CYCLE_DISTANCE_WORLD,
          1,
        );
      } else {
        this.currentSpeed = 0;
        this.velocity.set(0, 0);
        this.walkWeight = 0;
        this.idleTime = 0;
        this.locomotionState = mouseEngaged ? 'GUARD_STANCE' : 'IDLE';
        if (mouseEngaged) {
          this.enterGuardStance(guardInput);
        }
      }
      return;
    }

    // Tecla WASD pressionada: verifica se está no modo SPRINT ou WALK
    const desiredGait = this.sprintMode ? 1 : 0;
    this.gaitBlend = lerp(this.gaitBlend, desiredGait, 1 - Math.exp(-8.5 * dt));

    const angleDelta = shortestAngleDelta(this.yaw, targetYaw);
    const absDelta = Math.abs(angleDelta);

    // Só aciona derrapagem/frenagem 3D em inversão >= 150° quando está em SPRINT rápido!
    if (
      this.sprintMode &&
      this.gaitBlend > 0.55 &&
      absDelta >= LOCOMOTION_CONSTANTS.SKID_ANGLE_THRESHOLD_RAD &&
      this.currentSpeed >= this.skidSpeedThreshold
    ) {
      this.beginSkidTurn();
      this.updateSkidSequence(dt, hasInput, targetYaw, world);
      return;
    }

    // Curva suave 360° (mais fechada andando, com inclinação centrípeta correndo)
    const turnRate = lerp(
      LOCOMOTION_CONSTANTS.WALK_TURN_RATE_RAD_SEC,
      LOCOMOTION_CONSTANTS.TURN_RATE_RAD_SEC,
      this.gaitBlend,
    );
    const maxStep = turnRate * dt;
    let targetBankDeg = 0;

    if (absDelta > 0.004) {
      this.turnDir = angleDelta >= 0 ? 1 : -1;
      const step = Math.min(absDelta, maxStep);
      this.yaw = positiveMod(this.yaw + this.turnDir * step, TAU);
      targetBankDeg =
        clamp(absDelta / (35 * DEG), 0.2, 1) * lerp(3.5, 11.0, this.gaitBlend);
    }
    this.bankDeg = lerp(this.bankDeg, targetBankDeg, 1 - Math.exp(-14 * dt));

    // Velocidade alvo interpolada entre WALK_SPEED e MAX_SPEED (com agachar e Poção Azul!)
    const crouchSpeedMult = lerp(1.0, 0.58, this.crouchAmount);
    const targetSpeed =
      lerp(
        LOCOMOTION_CONSTANTS.WALK_SPEED,
        LOCOMOTION_CONSTANTS.MAX_SPEED,
        this.gaitBlend,
      ) *
      crouchSpeedMult *
      moveSpeedMultiplier;
    const accelRate =
      this.currentSpeed < targetSpeed
        ? lerp(this.walkAcceleration, this.sprintAcceleration, this.gaitBlend)
        : 920;

    if (this.currentSpeed < targetSpeed) {
      this.currentSpeed = Math.min(targetSpeed, this.currentSpeed + accelRate * dt);
    } else {
      this.currentSpeed = Math.max(targetSpeed, this.currentSpeed - accelRate * dt);
    }

    this.walkWeight = clamp(this.currentSpeed / LOCOMOTION_CONSTANTS.WALK_SPEED, 0, 1);
    this.superSpeedFactor = clamp(
      (this.currentSpeed / LOCOMOTION_CONSTANTS.MAX_SPEED - 1.04) / 0.72,
      0,
      1,
    );
    this.locomotionState = this.gaitBlend >= 0.5 ? 'SPRINT' : 'WALK';

    const dirX = Math.sin(this.yaw);
    const dirY = -Math.cos(this.yaw);
    this.velocity.set(dirX * this.currentSpeed, dirY * this.currentSpeed);
    this.position.x += this.velocity.x * dt;
    this.position.y += this.velocity.y * dt;
    world.clampPosition(this.position);

    // Avança cycleU travado à distância real da passada (sem escorregar em Walk nem Sprint!)
    const cycleDist = lerp(
      LOCOMOTION_CONSTANTS.WALK_CYCLE_DISTANCE_WORLD,
      LOCOMOTION_CONSTANTS.CYCLE_DISTANCE_WORLD,
      this.gaitBlend,
    );
    this.cycleU = positiveMod(this.cycleU + (this.currentSpeed * dt) / cycleDist, 1);
  }

  private enterGuardStance(guardInput: PlayerGuardInput): void {
    this.locomotionState = 'GUARD_STANCE';
    this.currentSpeed = 0;
    this.velocity.set(0, 0);
    this.walkWeight = 0;
    this.guardAimYaw = this.yaw;
    this.guardAimElev = guardInput.aimElev;
    this.guardShieldOn = guardInput.shieldActive;
    this.guardSwordOn = guardInput.swordActive;
  }

  /**
   * Atualiza a Base de Guarda 3D parado (Ataque-Guarda-Mouse):
   * - Gira o corpo em 360° seguindo a mira do mouse com micro-passos nos pés;
   * - Transiciona suavemente do Idle (activeAmt: 0 -> 1) e volta ao Idle quando
   *   os dois botões são soltos, preservando a última orientação yaw!
   */
  private updateGuardStance(dt: number, guardInput: PlayerGuardInput): void {
    this.idleTime += dt;
    const engaged = guardInput.shieldActive || guardInput.swordActive;

    if (engaged) {
      this.guardShieldOn = guardInput.shieldActive;
      this.guardSwordOn = guardInput.swordActive;

      const dYaw = shortestAngleDelta(this.guardAimYaw, guardInput.aimYaw);
      const stepYaw = dYaw * (1 - Math.exp(-12 * dt));
      this.guardAimYaw = positiveMod(this.guardAimYaw + stepYaw, TAU);
      this.yaw = this.guardAimYaw;

      // Micro-passos alternados nos pés ao rotacionar o mouse em 360° parado!
      if (Math.abs(stepYaw) > 0.002) {
        this.guardFootStep = (this.guardFootStep + Math.abs(stepYaw) * 0.65) % 100;
      } else {
        // Assenta suavemente os pés no chão quando para de girar
        this.guardFootStep = lerp(this.guardFootStep, Math.round(this.guardFootStep), 1 - Math.exp(-10 * dt));
      }

      this.guardAimElev = lerp(this.guardAimElev, guardInput.aimElev, 1 - Math.exp(-12 * dt));
      this.guardActiveAmt = lerp(this.guardActiveAmt, 1, 1 - Math.exp(-11 * dt));
      this.guardThrustAmt = lerp(
        this.guardThrustAmt,
        clamp(guardInput.thrustIntensity, 0, 1),
        1 - Math.exp(-12 * dt),
      );
    } else {
      // Soltou os botões do mouse: retorna suavemente da Base de Guarda para o Idle vivo
      this.guardActiveAmt = lerp(this.guardActiveAmt, 0, 1 - Math.exp(-9 * dt));
      this.guardThrustAmt = lerp(this.guardThrustAmt, 0, 1 - Math.exp(-12 * dt));
      this.guardFootStep = lerp(this.guardFootStep, Math.round(this.guardFootStep), 1 - Math.exp(-10 * dt));

      if (this.guardActiveAmt < 0.02) {
        this.guardActiveAmt = 0;
        this.guardThrustAmt = 0;
        this.guardShieldOn = false;
        this.guardSwordOn = false;
        this.locomotionState = 'IDLE';
      }
    }
  }

  private beginStopSequence(): void {
    const C = LOCOMOTION_CONSTANTS;
    // Pack 2/13: captura o multiplicador real de super velocidade (Poção Azul+) para
    // prolongar linearmente a inércia de frenagem e o rastro percorrido!
    this.stopInertiaMult = clamp(this.currentSpeed / C.MAX_SPEED, 1.0, 2.35);
    const speedRatio = clamp(this.currentSpeed / (C.MAX_SPEED * this.stopInertiaMult), 0, 1);
    const kStart = 1 - Math.pow(speedRatio, 1 / 1.85);
    const decelDur = C.T_STOP_END - C.T_STOP_START;

    this.stopTime = C.T_STOP_START + kStart * decelDur;
    this.locomotionState = 'STOP_DECEL';
    this.bankDeg = 0;
  }

  private updateStopSequence(dt: number, world: WorldMap): void {
    const C = LOCOMOTION_CONSTANTS;
    // Quanto maior a velocidade da poção, mais tempo e distância leva para vencer a inércia!
    const decelTimeScale =
      this.stopTime < C.T_STOP_END ? 1 / this.stopInertiaMult : 1.0;
    this.stopTime += dt * decelTimeScale;
    this.bankDeg = lerp(this.bankDeg, 0, 1 - Math.exp(-12 * dt));

    if (this.stopTime < C.T_STOP_END) {
      this.locomotionState = 'STOP_DECEL';
      const k = (this.stopTime - C.T_STOP_START) / (C.T_STOP_END - C.T_STOP_START);
      this.currentSpeed = C.MAX_SPEED * this.stopInertiaMult * Math.pow(1 - k, 1.85);
      this.superSpeedFactor = clamp((this.currentSpeed / C.MAX_SPEED - 1.04) / 0.72, 0, 1);

      const dirX = Math.sin(this.yaw);
      const dirY = -Math.cos(this.yaw);
      this.velocity.set(dirX * this.currentSpeed, dirY * this.currentSpeed);

      this.position.x += this.velocity.x * dt;
      this.position.y += this.velocity.y * dt;
      world.clampPosition(this.position);
    } else if (this.stopTime < C.T_RECOV_END) {
      this.locomotionState = 'STOP_RECOVER';
      this.currentSpeed = 0;
      this.superSpeedFactor = 0;
      this.velocity.set(0, 0);
    } else {
      this.locomotionState = 'IDLE';
      this.currentSpeed = 0;
      this.superSpeedFactor = 0;
      this.stopInertiaMult = 1.0;
      this.velocity.set(0, 0);
      this.idleTime = 0;
    }
  }

  private beginSkidTurn(): void {
    const C = LOCOMOTION_CONSTANTS;
    this.skidOriginYaw = this.yaw;
    this.bankDeg = 0;
    this.stopInertiaMult = clamp(this.currentSpeed / C.MAX_SPEED, 1.0, 2.35);

    const speedRatio = clamp(this.currentSpeed / (C.MAX_SPEED * this.stopInertiaMult), 0, 1);
    const kStart = 1 - Math.pow(speedRatio, 1 / 1.65);
    const skidDur = C.T_SKID_END - C.T_SKID_START;

    this.transitionTime = C.T_SKID_START + kStart * skidDur;
    this.locomotionState = 'SKID_TURN';
  }

  private updateSkidSequence(
    dt: number,
    hasInput: boolean,
    targetYaw: number,
    world: WorldMap,
  ): void {
    const C = LOCOMOTION_CONSTANTS;
    const skidTimeScale =
      this.transitionTime < C.T_SKID_END ? 1 / this.stopInertiaMult : 1.0;
    this.transitionTime += dt * skidTimeScale;

    const originDirX = Math.sin(this.skidOriginYaw);
    const originDirY = -Math.cos(this.skidOriginYaw);
    const oppositeYaw = positiveMod(this.skidOriginYaw + Math.PI, TAU);

    let signedSpeed = 0;

    if (this.transitionTime < C.T_SKID_END) {
      this.locomotionState = 'SKID_TURN';
      const k = (this.transitionTime - C.T_SKID_START) / (C.T_SKID_END - C.T_SKID_START);
      signedSpeed = C.MAX_SPEED * this.stopInertiaMult * Math.pow(1 - k, 1.65);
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

      if (!hasInput) {
        this.currentSpeed = Math.abs(signedSpeed);
        this.beginStopSequence();
        return;
      }

      const deltaFromOpp = shortestAngleDelta(oppositeYaw, targetYaw);
      if (Math.abs(deltaFromOpp) > 25 * DEG && k > 0.25) {
        this.currentSpeed = Math.abs(signedSpeed);
        this.locomotionState = this.sprintMode ? 'SPRINT' : 'WALK';
        this.cycleU = 0.35;
        return;
      }
    } else {
      this.yaw = oppositeYaw;
      this.currentSpeed = C.MAX_SPEED;
      this.locomotionState = this.sprintMode ? 'SPRINT' : 'WALK';
      this.cycleU = 0.42;
      signedSpeed = -C.MAX_SPEED;
    }

    this.currentSpeed = Math.abs(signedSpeed);
    this.velocity.set(originDirX * signedSpeed, originDirY * signedSpeed);

    this.position.x += this.velocity.x * dt;
    this.position.y += this.velocity.y * dt;
    world.clampPosition(this.position);
  }

  private beginSprintLaunch(targetYaw: number, moveSpeedMultiplier = 1.0): void {
    this.locomotionState = 'SPRINT_LAUNCH';
    this.launchTime = 0;
    this.yaw = targetYaw;
    this.gaitBlend = 1;
    this.bankDeg = 0;
    this.currentSpeed = 0;
    this.cycleU = 0;
    if (moveSpeedMultiplier > 1.12) {
      this.pendingSonicLaunchIntensity = clamp((moveSpeedMultiplier - 1.05) / 0.75, 0.4, 1.0);
    }
  }

  /**
   * Atualiza a Arrancada Exponencial (Parado -> Sprint 100% em 0.50s).
   * Ao concluir 0.50s, conecta exatamente em u = 0.0 na nossa corrida validada (SPRINT)!
   */
  private updateSprintLaunch(
    dt: number,
    hasInput: boolean,
    targetYaw: number,
    world: WorldMap,
    moveSpeedMultiplier: number,
  ): void {
    const T_LAUNCH = LOCOMOTION_CONSTANTS.T_LAUNCH_DURATION;

    // Se o jogador desligou Shift ou agachou no meio da arrancada, transita suave para WALK
    if (!this.sprintMode) {
      this.locomotionState = 'WALK';
      this.gaitBlend = 0.35;
      return;
    }

    // Se soltou WASD durante a arrancada: freia se já embalou ou volta suave ao Idle/Walk
    if (!hasInput) {
      if (this.currentSpeed >= LOCOMOTION_CONSTANTS.MAX_SPEED * 0.45) {
        this.beginStopSequence();
        this.updateStopSequence(dt, world);
      } else {
        this.locomotionState = 'WALK';
        this.gaitBlend = 0.2;
      }
      return;
    }

    // Permite ajustar direção suavemente durante a arrancada (nunca trava o jogador num trilho!)
    const angleDelta = shortestAngleDelta(this.yaw, targetYaw);
    const absDelta = Math.abs(angleDelta);
    if (absDelta > 0.004) {
      this.turnDir = angleDelta >= 0 ? 1 : -1;
      const step = Math.min(absDelta, LOCOMOTION_CONSTANTS.TURN_RATE_RAD_SEC * dt);
      this.yaw = positiveMod(this.yaw + this.turnDir * step, TAU);
    }

    this.launchTime += dt;
    const s = clamp(this.launchTime / T_LAUNCH, 0, 1);
    const cad = s <= 0 ? 0 : s >= 1 ? 1 : smoothstep(0, 1, Math.pow(s, 0.315));
    const amp = s <= 0 ? 0 : s >= 1 ? 1 : smoothstep(0, 1, Math.pow(s, 1.05));
    const speedNorm = cad * amp;

    const crouchSpeedMult = lerp(1.0, 0.58, this.crouchAmount);
    this.currentSpeed =
      LOCOMOTION_CONSTANTS.MAX_SPEED * speedNorm * crouchSpeedMult * moveSpeedMultiplier;
    this.superSpeedFactor = clamp(
      (this.currentSpeed / LOCOMOTION_CONSTANTS.MAX_SPEED - 1.04) / 0.72,
      0,
      1,
    );

    const dirX = Math.sin(this.yaw);
    const dirY = -Math.cos(this.yaw);
    this.velocity.set(dirX * this.currentSpeed, dirY * this.currentSpeed);
    this.position.x += this.velocity.x * dt;
    this.position.y += this.velocity.y * dt;
    world.clampPosition(this.position);

    // Conexão matemática exata (u = 0.0, 100% velocidade) direto na nossa corrida validada!
    if (this.launchTime >= T_LAUNCH) {
      this.locomotionState = 'SPRINT';
      this.gaitBlend = 1;
      this.cycleU = 0;
      this.currentSpeed =
        LOCOMOTION_CONSTANTS.MAX_SPEED * crouchSpeedMult * moveSpeedMultiplier;
    }
  }

  public getCompassLabel(): string {
    const deg = Math.round(positiveMod(this.yaw / DEG, 360)) % 360;
    const idx = Math.round(deg / 45) % 8;
    return `${COMPASS_LABELS[idx]} · ${deg}°`;
  }

  public getStateLabel(): string {
    switch (this.locomotionState) {
      case 'IDLE':
        return 'Idle vivo';
      case 'GUARD_STANCE':
        if (this.guardShieldOn && this.guardSwordOn) return 'Guarda Dupla (Esq+Dir)';
        if (this.guardSwordOn) return 'Guarda · Espada';
        if (this.guardShieldOn) return 'Guarda · Escudo';
        return 'Saindo da Guarda';
      case 'WALK':
        return this.walkWeight < 0.7 ? 'Andando (Parando)' : 'Caminhando';
      case 'SPRINT_LAUNCH':
        return 'Arrancada explosiva';
      case 'SPRINT':
        return this.bankDeg > 2.5 ? 'Correndo · Curva 3D' : 'Correndo';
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
