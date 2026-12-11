/**
 * ============================================================================
 * ARQUIVO: src/core/world/TreeInteractionSystem.ts
 * CAMADA: core/world (Simulação Pura — Corte de Árvores, Folhas, Tronco Pesado e 2 Fatias)
 * RESPONSABILIDADE: Orquestrar todo o ciclo interativo do Pack 8/13 de forma
 *                   100% horizontal e zero-alocação no hot loop:
 *                   1. Golpe de Machado em árvore STANDING -> tremor + lascas ->
 *                      ao zerar HP, entra em FALLING (animação de queda gravitacional!);
 *                   2. Árvore caída FALLEN_WITH_LEAVES -> cortar a copa/folhas com
 *                      machado (ou espada) -> transforma em tronco inteiro limpo (LOG_WHOLE);
 *                   3. Tronco pesado (LOG_WHOLE) no chão:
 *                      - Tecla [F] agarra/solta para PUXAR/ARRASTAR atrás do personagem
 *                        (reduzindo a velocidade pelo peso da madeira!);
 *                      - 2 golpes de Machado partem o tronco inteiro em 2 FATIAS (LOG_SLICE)!
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Hand.ts,
 *               src/core/entities/Player.ts,
 *               src/core/events/GameEventBus.ts,
 *               src/core/math/MathUtils.ts,
 *               src/core/world/WorldMap.ts
 * - Usado por: PlayingScreen.ts, WorldRenderer.ts
 * ============================================================================
 */

import type { Hand } from '../entities/Hand.ts';
import { LOCOMOTION_CONSTANTS, type Player } from '../entities/Player.ts';
import type { GameEventBus } from '../events/GameEventBus.ts';
import { clamp } from '../math/MathUtils.ts';
import type { WorldMap, WorldPineTree } from './WorldMap.ts';

export type WoodLogKind = 'WHOLE' | 'SLICE';

export interface WoodLogEntity {
  readonly id: number;
  kind: WoodLogKind;
  x: number;
  y: number;
  angle: number;
  length: number;
  radius: number;
  hp: number;
  maxHp: number;
  hitShakeTimer: number;
  /** True quando o jogador está arrastando este tronco pesado com LMB+RMB */
  draggedByPlayer: boolean;
}

const SCALE = LOCOMOTION_CONSTANTS.RENDER_SCALE;

export class TreeInteractionSystem {
  private readonly world: WorldMap;
  private readonly eventBus: GameEventBus;

  /** Árvores atualmente em animação de queda ou tremendo (lista pequena, custo O(active)!) */
  private readonly animatedTrees: WorldPineTree[] = [];
  /** Troncos inteiros (LOG_WHOLE) e fatias (LOG_SLICE) livres no chão */
  public readonly logs: WoodLogEntity[] = [];
  private nextLogId = 1;
  private chopCooldown = 0;

  /** Referência ao tronco atualmente sendo puxado/arrastado pelo jogador */
  private draggedLog: WoodLogEntity | null = null;

  constructor(world: WorldMap, eventBus: GameEventBus) {
    this.world = world;
    this.eventBus = eventBus;
  }

  public isDraggingHeavyLog(): boolean {
    return this.draggedLog !== null;
  }

  public getDraggedMoveMultiplier(): number {
    if (!this.draggedLog) return 1.0;
    return this.draggedLog.kind === 'WHOLE' ? 0.58 : 0.78;
  }

  public getDraggedLog(): WoodLogEntity | null {
    return this.draggedLog;
  }

  public reset(): void {
    this.animatedTrees.length = 0;
    this.logs.length = 0;
    this.draggedLog = null;
    this.chopCooldown = 0;
  }

  /**
   * Pack 8/13 (Refinado) — Agarrar e puxar/rotacionar troncos e fatias com as
   * DUAS MÃOS LIVRES segurando AMBOS os cliques do mouse (LMB + RMB)!
   * - Ao segurar LMB + RMB perto de um tronco/fatia: as 2 mãos agarram a madeira,
   *   permitindo puxar andando e rotacionar para qualquer ângulo com o mouse;
   * - Ao soltar qualquer botão do mouse: o tronco é solto/derrubado no chão!
   */
  public updateLogGrabAndDrag(
    dt: number,
    player: Player,
    leftHand: Hand,
    rightHand: Hand,
    bothButtonsDown: boolean,
    cursorWorldX: number,
    cursorWorldY: number,
    cameraYaw: number,
    isPlayingActive: boolean,
  ): boolean {
    const bothHandsFree =
      leftHand.equippedItem === 'EMPTY' && rightHand.equippedItem === 'EMPTY';

    if (!isPlayingActive || !bothButtonsDown || !bothHandsFree) {
      if (this.draggedLog) {
        this.draggedLog.draggedByPlayer = false;
        this.draggedLog = null;
        this.eventBus.emit('player:pickup', {});
      }
      return false;
    }

    // Se ainda não está segurando, tenta agarrar o tronco/fatia mais próximo do cursor (dentro do alcance!)
    if (!this.draggedLog) {
      let best: WoodLogEntity | null = null;
      let bestScore = Infinity;
      for (let i = 0; i < this.logs.length; i++) {
        const log = this.logs[i];
        const distPlayer = Math.hypot(log.x - player.position.x, log.y - player.position.y);
        if (distPlayer > 88) continue;
        const distCursor = Math.hypot(log.x - cursorWorldX, log.y - cursorWorldY);
        const score = distCursor * 0.7 + distPlayer * 0.3;
        if (distCursor < 110 && score < bestScore) {
          bestScore = score;
          best = log;
        }
      }
      if (!best) return false;
      best.draggedByPlayer = true;
      this.draggedLog = best;
      this.eventBus.emit('player:pickup', {});
    }

    const log = this.draggedLog;
    const toCursorX = cursorWorldX - player.position.x;
    const toCursorY = cursorWorldY - player.position.y;
    const cursorDist = Math.hypot(toCursorX, toCursorY);
    const dirX = cursorDist > 4 ? toCursorX / cursorDist : Math.cos(log.angle);
    const dirY = cursorDist > 4 ? toCursorY / cursorDist : Math.sin(log.angle);

    // Puxa o tronco suavemente acompanhando o corpo e rotaciona livremente conforme o mouse!
    const holdDist = log.kind === 'WHOLE' ? 30 : 23;
    const targetX = player.position.x + dirX * holdDist;
    const targetY = player.position.y + dirY * holdDist;
    const followRate = log.kind === 'WHOLE' ? 9.5 : 14.0;
    const blend = Math.min(1, dt * followRate);
    log.x += (targetX - log.x) * blend;
    log.y += (targetY - log.y) * blend;

    // Rotação contínua do tronco (perpendicular ao braço de puxada para segurar com as 2 mãos, girável 360°!)
    const desiredAngle = Math.atan2(dirY, dirX) + Math.PI * 0.5;
    let diff = ((desiredAngle - log.angle + Math.PI) % (Math.PI * 2)) - Math.PI;
    if (diff < -Math.PI) diff += Math.PI * 2;
    log.angle += diff * Math.min(1, dt * (log.kind === 'WHOLE' ? 7.5 : 11.5));

    // Posiciona FISICAMENTE as duas mãos do personagem segurando a madeira!
    const gripSpan = Math.min(log.length * 0.32, 16);
    const axisX = Math.cos(log.angle);
    const axisY = Math.sin(log.angle);
    const grip1WorldX = log.x - axisX * gripSpan;
    const grip1WorldY = log.y - axisY * gripSpan;
    const grip2WorldX = log.x + axisX * gripSpan;
    const grip2WorldY = log.y + axisY * gripSpan;

    // Converte world -> screen-space relativo ao ombro do personagem (compensando cameraYaw!)
    const cCam = cameraYaw === 0 ? 1 : Math.cos(cameraYaw);
    const sCam = cameraYaw === 0 ? 0 : Math.sin(cameraYaw);
    const shoulderWorldY = player.position.y - 38;

    const toHandLocal = (wx: number, wy: number): [number, number] => {
      const rx = wx - player.position.x;
      const ry = wy - shoulderWorldY;
      const sx = cameraYaw === 0 ? rx : rx * cCam + ry * sCam;
      const sy = cameraYaw === 0 ? ry : -rx * sCam + ry * cCam;
      return [clamp(sx / SCALE, -92, 92), clamp(sy / SCALE, -88, 92)];
    };

    const [lx, ly] = toHandLocal(grip1WorldX, grip1WorldY);
    const [rx, ry] = toHandLocal(grip2WorldX, grip2WorldY);

    leftHand.isActive = true;
    rightHand.isActive = true;
    leftHand.controlBlend = 1.0;
    rightHand.controlBlend = 1.0;
    leftHand.currentX = lx;
    leftHand.currentY = ly;
    leftHand.targetX = lx;
    leftHand.targetY = ly;
    leftHand.motionMode = 'GUARD_ACTIVE';
    rightHand.currentX = rx;
    rightHand.currentY = ry;
    rightHand.targetX = rx;
    rightHand.targetY = ry;
    rightHand.motionMode = 'GUARD_ACTIVE';

    return true;
  }

  /**
   * Atualiza animação de queda das árvores, arraste físico de tronco pesado e
   * golpes do Machado (e espada para folhas) contra árvores e troncos!
   */
  public update(
    dt: number,
    player: Player,
    leftHand: Hand,
    rightHand: Hand,
    cameraYaw: number,
    isPlayingActive: boolean,
  ): void {
    this.chopCooldown = Math.max(0, this.chopCooldown - dt);

    // 1. Atualiza animação de árvores tremendo, regenerando (após 10s sem golpes!) ou caindo devagar
    for (let i = this.animatedTrees.length - 1; i >= 0; i--) {
      const tree = this.animatedTrees[i];
      if (tree.hitShakeTimer > 0) {
        tree.hitShakeTimer = Math.max(0, tree.hitShakeTimer - dt);
      }

      if (tree.state === 'STANDING' && tree.hp < tree.maxHp) {
        tree.lastChoppedTimer += dt;
        if (tree.lastChoppedTimer >= 10) {
          tree.isRegenerating = true;
          tree.hp = Math.min(tree.maxHp, tree.hp + dt * 3.2);
          if (tree.hp >= tree.maxHp) {
            tree.hp = tree.maxHp;
            tree.lastChoppedTimer = 0;
            tree.isRegenerating = false;
          }
        }
      }

      if (tree.state === 'FALLING') {
        // Queda lenta e majestosa (fiel à animação validada: começa inclinando devagar e acelera suavemente!)
        const speed = 0.16 + tree.fallProgress * 0.92;
        tree.fallProgress = Math.min(1, tree.fallProgress + speed * dt);
        if (tree.fallProgress >= 1) {
          tree.state = 'FALLEN_WITH_LEAVES';
          // Impacto surdo + tremor ao tombar no chão!
          this.eventBus.emit('combat:event', {
            kind: 'SHIELD_BLOCK',
            worldX: tree.x + tree.fallDir * 44 * tree.scale,
            worldY: tree.y,
            intensity: clamp(0.45 + tree.scale * 0.25, 0.5, 0.95),
            dirX: tree.fallDir,
            dirY: 0,
          });
        }
      }

      const stillDamagedStanding = tree.state === 'STANDING' && tree.hp < tree.maxHp;
      if (tree.state !== 'FALLING' && tree.hitShakeTimer <= 0 && !stillDamagedStanding) {
        this.animatedTrees.splice(i, 1);
      }
    }

    // 2. Atualiza tremor dos troncos (o agarre físico com LMB+RMB roda em updateLogGrabAndDrag!)
    for (let i = 0; i < this.logs.length; i++) {
      const log = this.logs[i];
      if (log.hitShakeTimer > 0) {
        log.hitShakeTimer = Math.max(0, log.hitShakeTimer - dt);
      }
    }

    // 3. Detecta golpes completos de Machado (arco 200°..230°) e Espada (nas folhas caídas)
    if (!isPlayingActive || this.chopCooldown > 0) return;

    const cCam = cameraYaw === 0 ? 1 : Math.cos(cameraYaw);
    const sCam = cameraYaw === 0 ? 0 : Math.sin(cameraYaw);

    for (let h = 0; h < 2; h++) {
      const hand = h === 0 ? leftHand : rightHand;
      const isAxe = hand.equippedItem === 'AXE';
      const isSword = hand.equippedItem === 'SWORD';
      if (!isAxe && !isSword) continue;
      // Machado de 2 Mãos: apenas a mão direita (principal) registra o golpe completo de 200°..230°!
      if (isAxe) {
        if (hand.side !== 'RIGHT' || !hand.isActive || !hand.axeFullStrikeReady) continue;
      } else {
        if (!hand.isActive || hand.smoothedSpeed < 130) continue;
      }

      // Posição da ponta da lâmina em world-space
      const lx = hand.currentX * SCALE;
      const ly = hand.currentY * SCALE;
      const worldHandX = player.position.x + (cameraYaw === 0 ? lx : lx * cCam - ly * sCam);
      const worldHandY = player.position.y - 38 + (cameraYaw === 0 ? ly : lx * sCam + ly * cCam);
      const worldAngle = hand.itemAngle + cameraYaw;
      const reach = isAxe ? 30 : 22;
      const tipX = worldHandX + Math.cos(worldAngle) * reach;
      const tipY = worldHandY + Math.sin(worldAngle) * reach;

      // 3A. Golpe em Árvore em pé (somente Machado!) ou 3 Sessões de Folhas (Machado ou Espada!)
      let hitSomething = false;
      this.world.forEachPineInRect(
        tipX - 110,
        tipY - 110,
        tipX + 110,
        tipY + 110,
        (tree) => {
          if (hitSomething) return;

          if (tree.state === 'STANDING' && isAxe) {
            const dx = tipX - tree.x;
            const dy = tipY - (tree.y - 18 * tree.scale);
            const hitR = tree.trunkRadius + 28;
            if (dx * dx + dy * dy <= hitR * hitR) {
              hitSomething = true;
              tree.hp = Math.max(0, tree.hp - 1);
              tree.notchDir = player.position.x <= tree.x ? -1 : 1;
              tree.lastChoppedTimer = 0;
              tree.isRegenerating = false;
              tree.hitShakeTimer = 0.28;
              if (!this.animatedTrees.includes(tree)) {
                this.animatedTrees.push(tree);
              }
              this.eventBus.emit('world:plantCut', {
                worldX: tree.x + tree.notchDir * 6 * tree.scale,
                worldY: tree.y - 16 * tree.scale,
                color: 'green',
              });
              this.eventBus.emit('combat:event', {
                kind: 'SHIELD_BLOCK',
                worldX: tree.x,
                worldY: tree.y - 18,
                intensity: 0.62,
                dirX: -tree.notchDir,
                dirY: 0,
              });
              if (tree.hp <= 0) {
                tree.state = 'FALLING';
                tree.fallProgress = 0;
                // Cai para o lado oposto ao jogador!
                tree.fallDir = tree.x >= player.position.x ? 1 : -1;
              }
            }
          } else if (tree.state === 'FALLEN_WITH_LEAVES') {
            // 3 sessões independentes de folhas ao longo da árvore tombada (10 golpes completos cada!)
            // Hitbox generosa ao longo de TODO o segmento da árvore caída (fácil de acertar de qualquer lado!)
            const tierIdx =
              tree.tierHp[0] > 0 ? 0 : tree.tierHp[1] > 0 ? 1 : tree.tierHp[2] > 0 ? 2 : -1;
            if (tierIdx === -1) return;

            const segAx = tree.x;
            const segAy = tree.y - 4;
            const segBx = tree.x + tree.fallDir * 102 * tree.scale;
            const segBy = tree.y - 4;
            const abx = segBx - segAx;
            const aby = segBy - segAy;
            const abLen2 = abx * abx + aby * aby || 1;
            const tTip = clamp(((tipX - segAx) * abx + (tipY - segAy) * aby) / abLen2, 0, 1);
            const cTipX = segAx + abx * tTip;
            const cTipY = segAy + aby * tTip;
            const dTip2 = (tipX - cTipX) * (tipX - cTipX) + (tipY - cTipY) * (tipY - cTipY);

            const tHand = clamp(
              ((worldHandX - segAx) * abx + (worldHandY - segAy) * aby) / abLen2,
              0,
              1,
            );
            const cHandX = segAx + abx * tHand;
            const cHandY = segAy + aby * tHand;
            const dHand2 =
              (worldHandX - cHandX) * (worldHandX - cHandX) +
              (worldHandY - cHandY) * (worldHandY - cHandY);

            const hitR = 64 * tree.scale;
            if (Math.min(dTip2, dHand2) <= hitR * hitR) {
              const tierOff = (28 + tierIdx * 24) * tree.scale;
              const canopyX = tree.x + tree.fallDir * tierOff;
              const canopyY = tree.y - 4;
              hitSomething = true;
              tree.tierHp[tierIdx] = Math.max(0, tree.tierHp[tierIdx] - 1);
              tree.hitShakeTimer = 0.18;
              if (!this.animatedTrees.includes(tree)) {
                this.animatedTrees.push(tree);
              }
              this.eventBus.emit('world:plantCut', {
                worldX: canopyX,
                worldY: canopyY,
                color: 'green',
              });
              if (tree.tierHp[0] <= 0 && tree.tierHp[1] <= 0 && tree.tierHp[2] <= 0) {
                // Todas as 3 sessões de folhas limpas -> toco na raiz + TRONCO PESADO INTEIRO (10 golpes p/ partir)!
                tree.state = 'STUMP_ONLY';
                this.logs.push({
                  id: this.nextLogId++,
                  kind: 'WHOLE',
                  x: tree.x + tree.fallDir * 44 * tree.scale,
                  y: tree.y + 4,
                  angle: tree.fallDir === 1 ? 0 : Math.PI,
                  length: clamp(58 * tree.scale, 44, 88),
                  radius: clamp(8.5 * tree.scale, 6.5, 13),
                  hp: 10,
                  maxHp: 10,
                  hitShakeTimer: 0.16,
                  draggedByPlayer: false,
                });
              }
            }
          }
        },
      );

      if (hitSomething) {
        if (isAxe) {
          hand.axeSwingArcRad = 0;
          hand.axeFullStrikeReady = false;
        }
        this.chopCooldown = isAxe ? 0.34 : 0.24;
        return;
      }

      // 3B. Golpe completo de Machado em Tronco Inteiro (WHOLE) -> 10 golpes partem em 2 FATIAS (SLICE)!
      if (isAxe) {
        for (let i = 0; i < this.logs.length; i++) {
          const log = this.logs[i];
          if (log.kind !== 'WHOLE') continue;
          const dx = tipX - log.x;
          const dy = tipY - log.y;
          const hitR = log.length * 0.55 + 18;
          if (dx * dx + dy * dy <= hitR * hitR) {
            log.hp = Math.max(0, log.hp - 1);
            log.hitShakeTimer = 0.2;
            hand.axeSwingArcRad = 0;
            hand.axeFullStrikeReady = false;
            this.eventBus.emit('combat:event', {
              kind: 'SHIELD_BLOCK',
              worldX: log.x,
              worldY: log.y,
              intensity: 0.64,
              dirX: Math.cos(worldAngle),
              dirY: Math.sin(worldAngle),
            });

            if (log.hp <= 0) {
              // Parte o tronco inteiro ao meio em 2 FATIAS de madeira!
              if (this.draggedLog === log) {
                this.draggedLog = null;
              }
              const cosA = Math.cos(log.angle);
              const sinA = Math.sin(log.angle);
              const halfOff = log.length * 0.28;
              const sliceLen = log.length * 0.46;
              const sliceRad = log.radius;

              this.logs.splice(i, 1);
              this.logs.push(
                {
                  id: this.nextLogId++,
                  kind: 'SLICE',
                  x: log.x - cosA * halfOff,
                  y: log.y - sinA * halfOff,
                  angle: log.angle - 0.12,
                  length: sliceLen,
                  radius: sliceRad,
                  hp: 1,
                  maxHp: 1,
                  hitShakeTimer: 0.16,
                  draggedByPlayer: false,
                },
                {
                  id: this.nextLogId++,
                  kind: 'SLICE',
                  x: log.x + cosA * halfOff,
                  y: log.y + sinA * halfOff,
                  angle: log.angle + 0.14,
                  length: sliceLen,
                  radius: sliceRad,
                  hp: 1,
                  maxHp: 1,
                  hitShakeTimer: 0.16,
                  draggedByPlayer: false,
                },
              );
            }

            this.chopCooldown = 0.36;
            return;
          }
        }
      }
    }
  }
}
