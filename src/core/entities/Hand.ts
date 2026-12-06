/**
 * ============================================================================
 * ARQUIVO: src/core/entities/Hand.ts
 * CAMADA: core/entities (Simulação Pura — Entidade Mão e Item Equipado)
 * RESPONSABILIDADE: Representar uma das duas mãos do personagem (LEFT ou RIGHT),
 *                   seu item equipado (Espada, Escudo, Poção ou Vazia), posição
 *                   física relativa ao ombro, velocidade linear/angular, ângulo
 *                   da arma/escudo, classificação tática do movimento e rastro
 *                   visual curto da lâmina.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts
 * - Usado por: DualHandController.ts, StickmanBiomechanics.ts,
 *              StickmanRenderer.ts, PlayingScreen.ts
 * ============================================================================
 */

import { clamp, shortestAngleDelta } from '../math/MathUtils.ts';
import type { GameItem, PotionColor } from './Item.ts';

export type HandSide = 'LEFT' | 'RIGHT';

/**
 * Tipos de item que uma mão pode segurar.
 * Na Etapa 5 (Inventário/Bolsa), o jogador poderá trocar livremente qualquer
 * item entre a bolsa e os slots da Mão Esquerda e Mão Direita.
 */
export type EquippedItemKind =
  | 'EMPTY'
  | 'SWORD'
  | 'SHIELD'
  | 'POTION'
  | 'BOTTLE_EMPTY'
  | 'BOTTLE_WATER'
  | 'FLOWER';

/**
 * Classificação biomecânica e tática do movimento atual da mão:
 * - RELAXED: botão solto, braço segue a animação natural do corpo;
 * - CONTROLLED: movimento lento/estratégico -> ZERO gasto de stamina;
 * - THRUST: movimento curto e reto para frente -> "estocada linear" sem girar;
 * - SWING: corte em arco com velocidade angular moderada/alta;
 * - FRENETIC: giro frenético de alta intensidade -> dreno alto de stamina;
 * - GUARD_ACTIVE: escudo firmado ativamente à frente do corpo;
 * - HIGH_GUARD: mão vazia erguida em guarda alta de combate perto do rosto;
 * - PUNCH: soco agressivo de grande impulso com a mão vazia;
 * - COMBO_PUNCH: soco direito turbinado no timing após soltar a mão esquerda!
 * - DRINKING: segurando e levantando poção com o bico voltado para a boca;
 * - FILLING_WATER: agachado na beira do lago apontando garrafa vazia para baixo!
 */
export type HandMotionMode =
  | 'RELAXED'
  | 'CONTROLLED'
  | 'THRUST'
  | 'SWING'
  | 'FRENETIC'
  | 'GUARD_ACTIVE'
  | 'HIGH_GUARD'
  | 'PUNCH'
  | 'COMBO_PUNCH'
  | 'DRINKING'
  | 'FILLING_WATER';

export interface WeaponTrailPoint {
  /** Posição relativa ao centro do quadril/chão do boneco (unidades do protótipo) */
  x: number;
  y: number;
  /** Idade do ponto em segundos */
  age: number;
  /** Modo de ataque que originou este ponto (muda cor/estilo do rastro) */
  mode: 'THRUST' | 'SWING' | 'FRENETIC' | 'PUNCH' | 'COMBO_PUNCH';
}

/** Alcance máximo anatômico do braço em unidades do protótipo (UA=40 + FA=32 -> 71) */
export const HAND_MAX_REACH = 71;
/** Distância mínima do ombro para evitar dobra invertida brusca no cotovelo */
export const HAND_MIN_REACH = 16;

export class Hand {
  public readonly side: HandSide;
  public equippedItem: EquippedItemKind;
  /** Nome amigável do item equipado (ex: "Poção Verde (Fôlego)", "Espada Curta" ou "Vazia") */
  public equippedItemName: string;
  /** Cor da poção quando equippedItem === 'POTION' */
  public equippedPotionColor?: PotionColor;
  /** Nível de líquido atual na garrafa equipada (0 = vazia, 1 = cheia — Etapa 6.6) */
  public potionFill = 0;
  /** Inclinação do bico da garrafa em direção à boca ao levantar o mouse (0..1) */
  public drinkTilt = 0;
  /** True enquanto o personagem está ativamente bebendo a poção levantada */
  public isDrinking = false;
  /** Preenchido no frame exato em que a poção termina de ser bebida completamente */
  public justFinishedPotionColor: PotionColor | null = null;
  /** Etapa 6.7: progresso de enchimento de água no lago (0..1) ao agachar com garrafa vazia */
  public waterFillProgress = 0;
  public isFillingWater = false;

  /** True enquanto o botão do mouse desta mão estiver pressionado */
  public isActive = false;

  /**
   * Fator de mistura (0 = 100% animação de corrida/idle, 1 = 100% controle do mouse).
   * Garante transição suave sem "teleporte" ao apertar ou soltar o clique!
   */
  public controlBlend = 0;

  /**
   * Etapa 6.2 — Esticada automática da mão vazia em direção a um drop no chão:
   * - reachBlend (0..1): intensidade da esticada automática rumo ao item;
   * - reachTargetLocalX / Y: posição do drop no espaço local do boneco relativo
   *   aos pés (unidades do protótipo, para IK exata a partir do ombro real!).
   * - Jamais ativa quando a mão está ocupada (exceto retração suave pós-pegar).
   */
  public reachBlend = 0;
  public reachTargetLocalX = 0;
  public reachTargetLocalY = 0;

  /**
   * Etapa 6.3 — Combate Desarmado (Mãos Vazias):
   * - punchImpulse (0..1.3): impulso cinético do soco atual (para empurrão e dano);
   * - comboChargeTimer: tempo restante de soco turbinado da mão direita (COMBO_PUNCH);
   * - comboReadyGlow (0..1): brilho breve na mão direita avisando que a janela de
   *   combo após soltar a mão esquerda está aberta!
   */
  public punchImpulse = 0;
  public comboChargeTimer = 0;
  public comboReadyGlow = 0;

  /** Alvo desejado relativo ao ombro (unidades do protótipo, +x direita, +y baixo) */
  public targetX: number;
  public targetY: number;

  /** Posição física atual suavizada da mão relativa ao ombro */
  public currentX: number;
  public currentY: number;

  /** Velocidade instantânea da mão (unidades do protótipo / segundo) */
  public vx = 0;
  public vy = 0;

  /** Velocidade escalar filtrada (para evitar ruído de 1 frame do mouse) */
  public smoothedSpeed = 0;

  /** Velocidade angular em torno do ombro (rad/s) */
  public angularSpeed = 0;

  /** Ângulo atual da arma/escudo em radianos (0 = direita, +π/2 = baixo) */
  public itemAngle = 0;

  /** Estado tático atual detectado pela física de movimento */
  public motionMode: HandMotionMode = 'RELAXED';

  /** Intensidade de esforço (0..1) usada para feedback visual e stamina */
  public intensity = 0;

  /** Rastro curto da ponta da arma (para leitura cristalina de estocada vs. giro) */
  public readonly trail: WeaponTrailPoint[] = [];

  /**
   * Etapa 6.5 — Física "Dever Seguir" (deflexão física real em choques):
   * Em vez de a arma teletransportar instantaneamente para o cursor como se nada
   * a bloqueasse, um impacto mais forte projeta a mão na direção da força maior
   * (deflectVx/Vy) e reduz temporariamente a rigidez de retorno ao mouse
   * (deflectYieldTimer), fazendo o braço lutar para voltar à mira do jogador!
   */
  public deflectVx = 0;
  public deflectVy = 0;
  public deflectYieldTimer = 0;
  private deflectYieldDuration = 0.22;

  /** Posição anterior da polar do ombro para calcular velocidade angular */
  private prevPolarAngle = 0;
  private hasPrevAngle = false;
  /** Acumulador de fase para tremor muscular orgânico durante a fadiga de 5s */
  private fatigueTremorClock = 0;

  constructor(side: HandSide, initialItem: EquippedItemKind) {
    this.side = side;
    this.equippedItem = initialItem;
    this.equippedItemName =
      initialItem === 'SHIELD'
        ? 'Escudo Portátil'
        : initialItem === 'SWORD'
          ? 'Espada Curta'
          : 'Vazia';

    // Postura inicial neutra (esquerda levemente à frente-esquerda, direita à direita)
    const dir = side === 'LEFT' ? -1 : 1;
    this.targetX = dir * 32;
    this.targetY = 18;
    this.currentX = this.targetX;
    this.currentY = this.targetY;
    this.itemAngle = Math.atan2(this.targetY, this.targetX);
  }

  /**
   * Sincroniza o item equipado na mão com o InventorySystem.
   */
  public syncEquippedItem(item: GameItem | null): void {
    if (!item) {
      this.equippedItem = 'EMPTY';
      this.equippedItemName = 'Vazia';
      this.equippedPotionColor = undefined;
      this.potionFill = 0;
      this.drinkTilt = 0;
      this.isDrinking = false;
      this.trail.length = 0;
      return;
    }

    this.equippedItem = item.kind;
    this.equippedItemName = item.name;
    this.equippedPotionColor = item.potionColor;
    this.potionFill =
      item.kind === 'POTION'
        ? (item.potionFill ?? 1)
        : item.kind === 'BOTTLE_WATER'
          ? 1
          : 0;
    if (item.kind !== 'POTION') {
      this.drinkTilt = 0;
      this.isDrinking = false;
    }
    if (item.kind !== 'BOTTLE_EMPTY') {
      this.waterFillProgress = 0;
      this.isFillingWater = false;
    }
    if (item.kind !== 'SWORD') {
      this.trail.length = 0;
    }
  }

  /**
   * Alcance máximo efetivo do braço: em COMBO_PUNCH (mão direita após soltar a
   * esquerda no timer certo), o ombro avança e o braço estica ainda mais longe!
   */
  public getEffectiveMaxReach(): number {
    if (this.equippedItem !== 'EMPTY') {
      return HAND_MAX_REACH;
    }
    if (this.comboChargeTimer > 0) {
      return HAND_MAX_REACH + 18;
    }
    if (this.motionMode === 'PUNCH') {
      return HAND_MAX_REACH + 6;
    }
    return HAND_MAX_REACH;
  }

  /**
   * Define o alvo imediato da mão (ex: no instante do clique inicial),
   * já respeitando o alcance anatômico [HAND_MIN_REACH, getEffectiveMaxReach()].
   */
  public setTargetClamped(x: number, y: number): void {
    const dist = Math.hypot(x, y);
    if (dist < 1e-4) {
      this.targetX = this.side === 'LEFT' ? -HAND_MIN_REACH : HAND_MIN_REACH;
      this.targetY = 0;
      return;
    }

    const clamped = clamp(dist, HAND_MIN_REACH, this.getEffectiveMaxReach());
    const scale = clamped / dist;
    this.targetX = x * scale;
    this.targetY = y * scale;
  }

  /**
   * Desloca o alvo atual pelo delta do mouse multiplicado pela sensibilidade
   * independente desta mão.
   */
  public moveTargetBy(dx: number, dy: number): void {
    this.setTargetClamped(this.targetX + dx, this.targetY + dy);
  }

  /**
   * Etapa 6.5: Aplica projeção/deflexão física real nesta mão quando ela perde
   * um choque contra uma espada mais forte ou um escudo firme.
   * A arma é jogada no sentido `(dirX, dirY)` da força dominante enquanto o alvo
   * do mouse mantém a intenção ("dever seguir"), forçando o braço a se recompor!
   */
  public applyDeflection(
    dirX: number,
    dirY: number,
    impulseSpeed: number,
    yieldSeconds: number,
    targetNudge = 0,
  ): void {
    const len = Math.hypot(dirX, dirY) || 1;
    const nx = dirX / len;
    const ny = dirY / len;

    this.deflectVx = nx * impulseSpeed;
    this.deflectVy = ny * impulseSpeed;
    this.deflectYieldDuration = Math.max(0.08, yieldSeconds);
    this.deflectYieldTimer = Math.max(this.deflectYieldTimer, yieldSeconds);

    // Pequeno deslocamento opcional na posição imediata para leitura instantânea no frame do choque
    this.currentX += nx * Math.min(14, impulseSpeed * 0.018);
    this.currentY += ny * Math.min(14, impulseSpeed * 0.018);
    const curDist = Math.hypot(this.currentX, this.currentY) || 1;
    const clampedDist = clamp(curDist, HAND_MIN_REACH, this.getEffectiveMaxReach());
    this.currentX = (this.currentX / curDist) * clampedDist;
    this.currentY = (this.currentY / curDist) * clampedDist;

    if (targetNudge > 0) {
      this.moveTargetBy(nx * targetNudge, ny * targetNudge);
    }

    // Inclina brevemente a lâmina/escudo no sentido do impacto sofrido
    const deflectAngle = Math.atan2(ny, nx);
    this.itemAngle += shortestAngleDelta(this.itemAngle, deflectAngle) * 0.32;
  }

  /**
   * Atualiza suavemente a esticada automática da mão vazia em direção a um drop
   * no chão (Etapa 6.2). Se targetBlend === 0, relaxa suavemente de volta à
   * animação natural do corpo.
   */
  public stepAutoReach(
    dt: number,
    targetBlend: number,
    targetLocalX: number,
    targetLocalY: number,
    blendSpeed = 12,
  ): void {
    const safeDt = Math.max(dt, 1e-4);
    const clampedTarget = clamp(targetBlend, 0, 1);

    if (clampedTarget > 0.005) {
      if (this.reachBlend <= 0.02) {
        // Inicia já apontando para o drop sem arrastar de uma coordenada antiga
        this.reachTargetLocalX = targetLocalX;
        this.reachTargetLocalY = targetLocalY;
      } else {
        const posAlpha = 1 - Math.exp(-18 * safeDt);
        this.reachTargetLocalX += (targetLocalX - this.reachTargetLocalX) * posAlpha;
        this.reachTargetLocalY += (targetLocalY - this.reachTargetLocalY) * posAlpha;
      }
    }

    const rate = clampedTarget > this.reachBlend ? blendSpeed : Math.max(8, blendSpeed * 0.85);
    this.reachBlend += (clampedTarget - this.reachBlend) * (1 - Math.exp(-rate * safeDt));
    if (clampedTarget <= 0.001 && this.reachBlend < 0.008) {
      this.reachBlend = 0;
    }
  }

  /**
   * Integra a física da mão em direção ao alvo, calcula velocidades radial,
   * tangencial e angular, classifica o golpe (CONTROLLED / THRUST / SWING /
   * FRENETIC / GUARD_ACTIVE) e orienta o ângulo da espada ou do escudo.
   *
   * Durante a fadiga de 5s (fatigueFactor: 0 -> 1), a arma fica progressivamente
   * mais pesada/lenta, perde força (intensity) e treme fisicamente na mão!
   *
   * Retorna o custo de stamina calculado para este frame (0 em movimento lento!).
   */
  public stepPhysics(
    dt: number,
    powerFactor: number,
    fatigueFactor = 0,
    handSpeedMultiplier = 1.0,
  ): number {
    const safeDt = Math.max(dt, 1e-4);
    const clampedFatigue = clamp(fatigueFactor, 0, 1);
    this.justFinishedPotionColor = null;

    // 1. Transição suave de controle (blend sobe rápido ao ativar e desce suave ao soltar)
    const blendRate = this.isActive ? 14 : 7.5;
    const blendTarget = this.isActive ? 1 : 0;
    this.controlBlend += (blendTarget - this.controlBlend) * (1 - Math.exp(-blendRate * safeDt));
    if (!this.isActive && this.controlBlend < 0.01) {
      this.controlBlend = 0;
    }

    // 2. Atualiza rastro existente (fade out rápido em 0.14s) e timers de combo/deflexão
    this.comboChargeTimer = Math.max(0, this.comboChargeTimer - safeDt);
    this.comboReadyGlow = Math.max(0, this.comboReadyGlow - safeDt * 2.4);
    this.deflectYieldTimer = Math.max(0, this.deflectYieldTimer - safeDt);

    for (let i = this.trail.length - 1; i >= 0; i--) {
      this.trail[i].age += safeDt;
      if (this.trail[i].age > 0.14) {
        this.trail.splice(i, 1);
      }
    }

    if (!this.isActive) {
      this.vx *= Math.exp(-12 * safeDt);
      this.vy *= Math.exp(-12 * safeDt);
      this.deflectVx *= Math.exp(-14 * safeDt);
      this.deflectVy *= Math.exp(-14 * safeDt);
      this.smoothedSpeed *= Math.exp(-12 * safeDt);
      this.angularSpeed = 0;
      this.intensity = 0;
      this.punchImpulse = 0;
      this.isDrinking = false;
      this.drinkTilt *= Math.exp(-12 * safeDt);
      if (this.drinkTilt < 0.01) this.drinkTilt = 0;
      this.motionMode = 'RELAXED';
      this.hasPrevAngle = false;
      return 0;
    }

    // 3. Acompanhamento físico do alvo ("Dever Seguir" — Etapa 6.5):
    //    - Mão vazia (soco) é super leve e explosiva (38, e 1.48x mais rápida no COMBO_PUNCH!);
    //    - Com powerFactor caindo (1.0 -> 0.68 -> 0.22 nos 5s de exaustão), fica mais pesada!
    //    - Quando rebatida por um golpe mais forte (deflectYieldTimer > 0), a rigidez de
    //      retorno ao mouse cede temporariamente enquanto a arma é projetada pela força maior!
    const isUnarmed = this.equippedItem === 'EMPTY';
    const isComboActive = isUnarmed && this.comboChargeTimer > 0;
    const baseFollow =
      this.equippedItem === 'SHIELD'
        ? 22
        : isUnarmed
          ? isComboActive
            ? 56
            : 38
          : 28;
    const agilityCurve = 0.14 + 0.86 * powerFactor * powerFactor;
    const yieldRatio =
      this.deflectYieldTimer > 0
        ? clamp(this.deflectYieldTimer / this.deflectYieldDuration, 0, 1)
        : 0;
    // Durante o auge da deflexão, o braço luta para retomar a trajetória do mouse (22% -> 100%)
    const deflectFollowMult = 1 - yieldRatio * 0.78;
    const followRate = baseFollow * agilityCurve * deflectFollowMult * handSpeedMultiplier;
    const alpha = 1 - Math.exp(-followRate * safeDt);

    // Tremor muscular progressivo nos 5s de fadiga antes do drop da arma/escudo
    let tremorTargetX = 0;
    let tremorTargetY = 0;
    let tremorAngle = 0;
    if (clampedFatigue > 0.03 && this.equippedItem !== 'EMPTY') {
      this.fatigueTremorClock += safeDt * (32 + clampedFatigue * 34);
      const sideOffset = this.side === 'LEFT' ? 1.7 : 0;
      const posAmp = clampedFatigue * clampedFatigue * 7.5 + clampedFatigue * 2.4;
      tremorTargetX = Math.sin(this.fatigueTremorClock + sideOffset) * posAmp;
      tremorTargetY = Math.cos(this.fatigueTremorClock * 1.29 + sideOffset) * posAmp;
      tremorAngle =
        Math.sin(this.fatigueTremorClock * 1.47 + sideOffset) * (0.04 + clampedFatigue * 0.16);
    }

    const prevX = this.currentX;
    const prevY = this.currentY;

    // Integra primeiro o impulso da deflexão física (se houver) + retorno elástico ao mouse
    if (Math.hypot(this.deflectVx, this.deflectVy) > 2) {
      this.currentX += this.deflectVx * safeDt;
      this.currentY += this.deflectVy * safeDt;
      const deflectDecay = Math.exp(-9.5 * safeDt);
      this.deflectVx *= deflectDecay;
      this.deflectVy *= deflectDecay;
    } else {
      this.deflectVx = 0;
      this.deflectVy = 0;
    }

    this.currentX += (this.targetX + tremorTargetX - this.currentX) * alpha;
    this.currentY += (this.targetY + tremorTargetY - this.currentY) * alpha;

    // Mantém a mão sempre dentro dos limites anatômicos do braço mesmo após projeção forte
    const postDist = Math.hypot(this.currentX, this.currentY);
    const maxReach = this.getEffectiveMaxReach();
    if (postDist > maxReach) {
      this.currentX = (this.currentX / postDist) * maxReach;
      this.currentY = (this.currentY / postDist) * maxReach;
    } else if (postDist > 1e-4 && postDist < HAND_MIN_REACH) {
      this.currentX = (this.currentX / postDist) * HAND_MIN_REACH;
      this.currentY = (this.currentY / postDist) * HAND_MIN_REACH;
    }

    this.vx = (this.currentX - prevX) / safeDt;
    this.vy = (this.currentY - prevY) / safeDt;

    const instantSpeed = Math.hypot(this.vx, this.vy);
    this.smoothedSpeed += (instantSpeed - this.smoothedSpeed) * (1 - Math.exp(-18 * safeDt));

    // 4. Decomposição física: componente RADIAL (estocada) vs TANGENCIAL (giro)
    const radius = Math.hypot(this.currentX, this.currentY) || 1;
    const radX = this.currentX / radius;
    const radY = this.currentY / radius;
    const tanX = -radY;
    const tanY = radX;

    // Velocidade radial positiva = empurrando para fora (estocada direta!)
    const radialSpeed = this.vx * radX + this.vy * radY;
    const tangentialSpeed = this.vx * tanX + this.vy * tanY;

    const polarAngle = Math.atan2(this.currentY, this.currentX);
    if (this.hasPrevAngle) {
      const dAng = shortestAngleDelta(this.prevPolarAngle, polarAngle);
      const instAngSpeed = dAng / safeDt;
      this.angularSpeed += (instAngSpeed - this.angularSpeed) * (1 - Math.exp(-16 * safeDt));
    } else {
      this.angularSpeed = 0;
      this.hasPrevAngle = true;
    }
    this.prevPolarAngle = polarAngle;

    const absAngSpeed = Math.abs(this.angularSpeed);
    const absTanSpeed = Math.abs(tangentialSpeed);

    // 5. Classificação tática + orientação da arma/escudo + custo de stamina
    let staminaCost = 0;

    if (
      this.equippedItem === 'BOTTLE_EMPTY' ||
      this.equippedItem === 'BOTTLE_WATER' ||
      this.equippedItem === 'FLOWER'
    ) {
      this.itemAngle += shortestAngleDelta(this.itemAngle, polarAngle) * (1 - Math.exp(-16 * safeDt));
      this.intensity = 0;
      this.motionMode = this.isFillingWater ? 'FILLING_WATER' : 'CONTROLLED';
      return 0;
    }

    if (this.equippedItem === 'POTION') {
      // Etapa 6.6: segurar e levantar o mouse para cima inclina o bico da garrafa
      // em direção à boca até beber completamente (1.45s)!
      const raiseTarget = clamp((-this.currentY - 8) / 34, 0, 1);
      this.drinkTilt += (raiseTarget - this.drinkTilt) * (1 - Math.exp(-12 * safeDt));

      this.itemAngle += shortestAngleDelta(this.itemAngle, polarAngle) * (1 - Math.exp(-14 * safeDt));
      this.intensity = 0;

      if (this.drinkTilt >= 0.56 && this.potionFill > 0.001) {
        this.isDrinking = true;
        this.motionMode = 'DRINKING';
        this.potionFill = Math.max(0, this.potionFill - safeDt / 1.45);
        if (this.potionFill <= 0.001) {
          this.potionFill = 0;
          this.isDrinking = false;
          this.justFinishedPotionColor = this.equippedPotionColor ?? 'green';
        }
      } else {
        this.isDrinking = false;
        this.motionMode = 'CONTROLLED';
      }
      return 0;
    }

    if (this.equippedItem === 'EMPTY') {
      // Etapa 6.3 — Combate Desarmado: guarda alta firme perto do rosto e socos
      // agressivos de grande impulso (além do COMBO_PUNCH turbinado da mão direita!)
      const punchAngle =
        this.smoothedSpeed > 110 ? Math.atan2(this.vy, this.vx) : polarAngle;
      this.itemAngle += shortestAngleDelta(this.itemAngle, punchAngle) * (1 - Math.exp(-26 * safeDt));

      const isComboStrike =
        this.comboChargeTimer > 0 &&
        (radialSpeed > 65 || this.smoothedSpeed > 130 || radius > 40);
      const isAggressivePunch =
        (radialSpeed > 120 || this.smoothedSpeed > 205) && radius > 26;

      if (isComboStrike) {
        this.motionMode = 'COMBO_PUNCH';
        this.intensity = clamp(0.88 + this.smoothedSpeed / 920, 0.88, 1.0) * powerFactor;
        this.punchImpulse = clamp(0.95 + this.smoothedSpeed / 780, 0.95, 1.3) * powerFactor;
        // Timing bem encaixado gasta menos stamina que socos aleatórios!
        staminaCost = 5.5 * safeDt;
      } else if (isAggressivePunch) {
        this.motionMode = 'PUNCH';
        this.intensity = clamp(this.smoothedSpeed / 440, 0.5, 0.96) * powerFactor;
        this.punchImpulse = clamp(this.smoothedSpeed / 400, 0.58, 1.08) * powerFactor;
        const excess = Math.max(0, this.smoothedSpeed - 210) / 110;
        staminaCost = (7.2 + excess * 4.5) * safeDt;
      } else {
        this.motionMode = 'HIGH_GUARD';
        this.intensity = clamp(this.smoothedSpeed / 260, 0, 0.25) * powerFactor;
        this.punchImpulse = 0;
        staminaCost = 0;
      }
      if (this.deflectYieldTimer > 0.04) {
        return 0;
      }
      return staminaCost;
    }

    if (this.equippedItem === 'SHIELD') {
      // Escudo portátil: ao ativar com o clique, firma à frente do corpo protegendo
      // perpendicularmente ao vetor ombro->mão, com custo zero em movimento estratégico!
      this.motionMode = 'GUARD_ACTIVE';
      const targetAngle = polarAngle + tremorAngle;
      const dItem = shortestAngleDelta(this.itemAngle, targetAngle);
      this.itemAngle += dItem * (1 - Math.exp(-20 * safeDt));

      this.intensity = clamp(this.smoothedSpeed / 420, 0.15, 1) * powerFactor;
      // Só gasta um mínimo de stamina se o jogador chacoalhar o escudo freneticamente
      if (this.smoothedSpeed > 440) {
        staminaCost = ((this.smoothedSpeed - 440) / 140) * 9 * safeDt;
      }
      if (this.deflectYieldTimer > 0.04) {
        return 0;
      }
      return staminaCost;
    }

    // Regras para Espada (ou mão livre / outros itens):
    const isLinearThrust =
      radialSpeed > 185 &&
      absTanSpeed < radialSpeed * 0.7 &&
      absAngSpeed < 4.2;

    const isFrenetic = absAngSpeed > 10.5 || this.smoothedSpeed > 660;
    const isSwing = !isLinearThrust && (absTanSpeed > 210 || absAngSpeed > 4.6);

    if (isFrenetic) {
      this.motionMode = 'FRENETIC';
      // No giro frenético, a lâmina inclina seguindo o impulso tangencial do giro
      const swingLead = clamp(this.angularSpeed * 0.06, -0.78, 0.78);
      const targetAngle = polarAngle + swingLead + tremorAngle;
      this.itemAngle += shortestAngleDelta(this.itemAngle, targetAngle) * (1 - Math.exp(-22 * safeDt));

      this.intensity = 1.0 * powerFactor;
      const excess = Math.max(0, this.smoothedSpeed - 300) / 100;
      staminaCost = (14 + excess * excess * 4.5) * safeDt;
    } else if (isLinearThrust) {
      // REGRA DO DESIGN: movimento curto e direto -> espada NÃO gira, segue linha reta ("facada/espadada direta")!
      this.motionMode = 'THRUST';
      const thrustAngle = Math.atan2(this.vy, this.vx) + tremorAngle;
      this.itemAngle += shortestAngleDelta(this.itemAngle, thrustAngle) * (1 - Math.exp(-26 * safeDt));

      this.intensity = clamp((radialSpeed - 150) / 360, 0.35, 0.9) * powerFactor;
      // Estocada precisa consome pouca stamina (recompensa precisão!)
      staminaCost = (5.5 + (radialSpeed - 185) * 0.015) * safeDt;
    } else if (isSwing) {
      this.motionMode = 'SWING';
      const swingLead = clamp(this.angularSpeed * 0.055, -0.58, 0.58);
      const targetAngle = polarAngle + swingLead + tremorAngle;
      this.itemAngle += shortestAngleDelta(this.itemAngle, targetAngle) * (1 - Math.exp(-20 * safeDt));

      this.intensity = clamp(this.smoothedSpeed / 560, 0.4, 0.88) * powerFactor;
      const excess = Math.max(0, this.smoothedSpeed - 220) / 110;
      staminaCost = (8 + excess * 7.5) * safeDt;
    } else {
      // REGRA DO DESIGN: movimento lento/estratégico -> stamina permanece preservada (0 gasto!)
      this.motionMode = 'CONTROLLED';
      this.itemAngle +=
        shortestAngleDelta(this.itemAngle, polarAngle + tremorAngle) * (1 - Math.exp(-16 * safeDt));
      this.intensity = clamp(this.smoothedSpeed / 260, 0, 0.3) * powerFactor;
      staminaCost = 0;
    }

    // Enquanto a mão está cedendo/rebatida por um golpe mais forte, não cobra
    // stamina de "giro frenético" falso gerado pela própria velocidade da deflexão!
    if (this.deflectYieldTimer > 0.04) {
      return 0;
    }

    return staminaCost;
  }

  /**
   * Registra a posição atual da ponta da espada (ou do punho em soco!) no rastro.
   */
  public pushTrailTip(tipLocalX: number, tipLocalY: number): void {
    const isSwordAttack =
      this.equippedItem === 'SWORD' &&
      (this.motionMode === 'THRUST' ||
        this.motionMode === 'SWING' ||
        this.motionMode === 'FRENETIC');
    const isPunchAttack =
      this.equippedItem === 'EMPTY' &&
      (this.motionMode === 'PUNCH' || this.motionMode === 'COMBO_PUNCH');

    if (!isSwordAttack && !isPunchAttack) {
      return;
    }

    this.trail.push({
      x: tipLocalX,
      y: tipLocalY,
      age: 0,
      mode: this.motionMode as WeaponTrailPoint['mode'],
    });

    if (this.trail.length > 10) {
      this.trail.shift();
    }
  }

  public getModeLabel(): string {
    switch (this.motionMode) {
      case 'RELAXED':
        return 'Livre';
      case 'CONTROLLED':
        return 'Controlado (0 stamina)';
      case 'THRUST':
        return 'Estocada Linear';
      case 'SWING':
        return 'Corte / Giro';
      case 'FRENETIC':
        return 'Giro Frenético!';
      case 'GUARD_ACTIVE':
        return 'Escudo Firme';
      case 'HIGH_GUARD':
        return 'Guarda Alta';
      case 'PUNCH':
        return 'Soco Direto!';
      case 'COMBO_PUNCH':
        return '⚡ COMBO POTENTE!';
      case 'DRINKING':
        return `Bebendo (${Math.round(this.potionFill * 100)}%)`;
      case 'FILLING_WATER':
        return `Enchendo Água (${Math.round(this.waterFillProgress * 100)}%)`;
    }
  }
}
