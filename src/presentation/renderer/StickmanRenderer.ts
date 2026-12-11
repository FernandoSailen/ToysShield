/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/StickmanRenderer.ts
 * CAMADA: presentation/renderer (Renderizador Universal de Personagens)
 * RESPONSABILIDADE: Renderizar QUALQUER personagem articulado do mundo (Player,
 *                   DuelOpponent ou futuros jogadores online), desenhando sombra,
 *                   poeira, membros com profundidade 3D, itens unificados nas
 *                   mãos (Espada, Escudo, Poção), flash de dano e barra discreta
 *                   de integridade quando em duelo.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Hand.ts,
 *               src/core/entities/Item.ts,
 *               src/core/entities/Player.ts,
 *               src/presentation/animation/StickmanBiomechanics.ts,
 *               src/presentation/renderer/Camera2D.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type {
  EquippedItemKind,
  Hand,
  HandMotionMode,
} from '../../core/entities/Hand.ts';
import {
  POTION_HEX,
  type PotionColor,
  type PotionPalette,
} from '../../core/entities/Item.ts';
import {
  LOCOMOTION_CONSTANTS,
  type Player,
} from '../../core/entities/Player.ts';
import { TAU, positiveMod } from '../../core/math/MathUtils.ts';
import { Vector2 } from '../../core/math/Vector2.ts';
import {
  computeCombatGuardPose,
  computeSkid360Pose,
  computeSprint360Pose,
  computeSprintLaunch360Pose,
  computeStopAndIdlePose,
  computeWalk360Pose,
  type DualHandPoseOverride,
  type RenderableStickmanPose,
} from '../animation/StickmanBiomechanics.ts';
import type { Camera2D } from './Camera2D.ts';
import { drawRemasteredGreenFlowerGlyph } from './ItemSpriteDrawer.ts';

export interface StickmanVisualStyle {
  /** Cor base RGB do boneco (padrão preto [17, 17, 19]; oponente tom carmesim escuro) */
  baseRgb: [number, number, number];
  /** Intensidade de flash de impacto (0..1) */
  damageFlash: number;
  /** Razão de vida (0..1) para exibir barra minimalista acima quando ferido */
  healthRatio?: number;
  /** Razão de vida atrasada (0..1) para desenhar a trilha amarela de dano recente */
  delayedHealthRatio?: number;
  /** Exibir faixa/bandana discreta para identificar o NPC (azul = neutro, vermelha = hostil!) */
  isOpponent?: boolean;
  /** Pack 10/15: true quando o NPC foi provocado e está revidando (bandana vermelha!) */
  isHostile?: boolean;
  /** Cores das poções atualmente ativas no personagem (auras diegéticas sutis — Etapa 6.6) */
  activeBuffColors?: PotionColor[];
  /** True durante o espasmo tóxico da sobrecarga (muda cor da barra de vida para roxo-veneno!) */
  toxicSpasmActive?: boolean;
  /** Quantidade atual de flechas na Aljava equipada nas costas (undefined = sem aljava!) */
  quiverArrowCount?: number;
  /** Capacidade máxima da Aljava equipada nas costas */
  quiverMaxArrows?: number;
}

const DEFAULT_STYLE: StickmanVisualStyle = {
  baseRgb: [17, 17, 19],
  damageFlash: 0,
};

function strokeColorForDepth(
  farFactor: number,
  baseRgb: [number, number, number],
  damageFlash: number,
): string {
  const t = Math.min(1, Math.max(0, farFactor));
  let r = baseRgb[0] + (82 - baseRgb[0]) * t;
  let g = baseRgb[1] + (98 - baseRgb[1]) * t;
  let b = baseRgb[2] + (78 - baseRgb[2]) * t;

  if (damageFlash > 0.01) {
    r = r + (215 - r) * damageFlash * 0.75;
    g = g + (48 - g) * damageFlash * 0.75;
    b = b + (42 - b) * damageFlash * 0.75;
  }

  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

export class StickmanRenderer {
  /** Vetor reutilizado para projeção na tela (zero alocação em render!) */
  private readonly screenPosScratch = new Vector2(0, 0);

  public render(
    ctx: CanvasRenderingContext2D,
    viewportWidth: number,
    viewportHeight: number,
    camera: Camera2D,
    player: Player,
    hands: DualHandPoseOverride,
    style: StickmanVisualStyle = DEFAULT_STYLE,
  ): void {
    // NPCs calculam as mãos em world-space: quando a câmera orbital gira, rotaciona
    // temporariamente as coordenadas visuais por -camera.yaw (zero alocação!) e restaura ao sair.
    const rotateWorldHands = Boolean(style.isOpponent) && camera.yaw !== 0;
    const lh = hands.leftHand;
    const rh = hands.rightHand;
    const savedLx = lh.currentX;
    const savedLy = lh.currentY;
    const savedLa = lh.itemAngle;
    const savedRx = rh.currentX;
    const savedRy = rh.currentY;
    const savedRa = rh.itemAngle;

    if (rotateWorldHands) {
      const c = camera.getCosYaw();
      const s = camera.getSinYaw();
      lh.currentX = savedLx * c + savedLy * s;
      lh.currentY = -savedLx * s + savedLy * c;
      lh.itemAngle = savedLa - camera.yaw;
      rh.currentX = savedRx * c + savedRy * s;
      rh.currentY = -savedRx * s + savedRy * c;
      rh.itemAngle = savedRa - camera.yaw;
    }

    try {
      const pose = this.resolvePose(player, hands, style, camera);
      const screenPos = camera.worldToScreenInto(
        player.position.x,
        player.position.y,
        viewportWidth,
        viewportHeight,
        this.screenPosScratch,
      );
      const scale = LOCOMOTION_CONSTANTS.RENDER_SCALE * camera.zoom;

      const waterDepth = player.waterDepth;
      const inWater = waterDepth > 0.04;
      const waterLineY = -waterDepth * 98;

      ctx.save();
      ctx.translate(screenPos.x, screenPos.y);
      ctx.scale(scale, scale);

      // 1. Sombra dinâmica no chão + auras de poções (oculta sombra seca quando submerso no lago)
      if (!inWater || waterDepth < 0.35) {
        if (style.activeBuffColors && style.activeBuffColors.length > 0) {
          for (let bi = 0; bi < style.activeBuffColors.length; bi++) {
            const buffColor = style.activeBuffColors[bi];
            const pal = POTION_HEX[buffColor];
            ctx.save();
            ctx.strokeStyle = pal.fill;
            ctx.globalAlpha = 0.68;
            ctx.lineWidth = 5.4;
            ctx.beginPath();
            ctx.ellipse(
              pose.shadow.cx,
              pose.shadow.cy,
              Math.max(14, pose.shadow.rx + 12 + bi * 8),
              Math.max(6, pose.shadow.ry + 4.5 + bi * 2.8),
              0,
              0,
              Math.PI * 2,
            );
            ctx.stroke();
            ctx.restore();
          }
        }

        ctx.fillStyle = `rgba(22, 34, 20, ${(pose.shadow.opacity * (1 - waterDepth * 2.2)).toFixed(3)})`;
        ctx.beginPath();
        ctx.ellipse(
          pose.shadow.cx,
          pose.shadow.cy,
          Math.max(1, pose.shadow.rx),
          Math.max(1, pose.shadow.ry),
          0,
          0,
          Math.PI * 2,
        );
        ctx.fill();
      }

      // 2. Riscos de raspagem no solo e poeira (somente fora d'água!)
      if (!inWater) {
        ctx.lineCap = 'round';
        for (const streak of pose.streaks) {
          ctx.strokeStyle = `rgba(58, 48, 36, ${streak.opacity.toFixed(3)})`;
          ctx.lineWidth = 2.8;
          ctx.beginPath();
          ctx.moveTo(streak.x1, streak.y1);
          ctx.lineTo(streak.x2, streak.y2);
          ctx.stroke();
        }

        for (const puff of pose.dust) {
          ctx.fillStyle = `rgba(226, 236, 214, ${puff.opacity.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(puff.x, puff.y, Math.max(0.5, puff.radius), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 4. Rastro metálico da lâmina
      this.drawHandTrail(ctx, hands.leftHand);
      this.drawHandTrail(ctx, hands.rightHand);

      // 5. Corpo articulado + Aljava 3D + itens equipados (recortados na linha d'água quando no lago!)
      ctx.save();
      if (inWater) {
        // Pernas e quadril desaparecem suavemente abaixo da superfície da água!
        ctx.beginPath();
        ctx.rect(-320, -380, 640, 380 + waterLineY);
        ctx.clip();
      }
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

    const mainHeadColor = strokeColorForDepth(0, style.baseRgb, style.damageFlash);
    let headTopY = -180;
    const isTwoHandedAxe =
      hands.leftHand.equippedItem === 'AXE' && hands.rightHand.equippedItem === 'AXE';

    for (const item of pose.items) {
      if (item.kind === 'polyline') {
        if (item.points.length < 2) continue;
        ctx.beginPath();
        ctx.moveTo(item.points[0][0], item.points[0][1]);
        for (let i = 1; i < item.points.length; i++) {
          ctx.lineTo(item.points[i][0], item.points[i][1]);
        }
        ctx.strokeStyle = strokeColorForDepth(
          item.farFactor,
          style.baseRgb,
          style.damageFlash,
        );
        ctx.lineWidth = item.lineWidth;
        ctx.stroke();
      } else if (item.kind === 'head') {
        headTopY = item.cy - item.ry;
        ctx.save();
        ctx.translate(item.cx, item.cy);
        ctx.rotate((item.rotationDeg * Math.PI) / 180);
        ctx.beginPath();
        ctx.ellipse(0, 0, item.rx, item.ry, 0, 0, Math.PI * 2);
        ctx.fillStyle = mainHeadColor;
        ctx.fill();
        ctx.strokeStyle = mainHeadColor;
        ctx.lineWidth = item.lineWidth;
        ctx.stroke();

        // Bandana discreta: azul-calma quando NPC neutro na cabana, vermelha quando provocado/hostil!
        if (style.isOpponent) {
          ctx.strokeStyle = style.isHostile ? '#c9382e' : '#3b82b8';
          ctx.lineWidth = 4.6;
          ctx.beginPath();
          ctx.moveTo(-item.rx * 0.92, -item.ry * 0.18);
          ctx.lineTo(item.rx * 0.92, -item.ry * 0.18);
          ctx.stroke();
        }
        ctx.restore();
      } else if (item.kind === 'equippedItem') {
        // Machado de Duas Mãos: pula a passagem da mão esquerda (desenhado 1 única vez na mão direita, seguindo o mouse igual à Espada!)
        if (isTwoHandedAxe && item.item === 'AXE' && item.side === 'LEFT') {
          continue;
        }
        const sourceHand = item.side === 'LEFT' ? hands.leftHand : hands.rightHand;
        this.drawEquippedItem(
          ctx,
          item.item,
          item.potionColor,
          item.potionPalette,
          item.potionFill ?? 1,
          item.drinkTilt ?? 0,
          item.drinkSideSign ?? 1,
          item.waterFillProgress ?? 0,
          item.handX,
          item.handY,
          item.angle,
          item.scale,
          item.motionMode,
          item.activeBlend,
          style.activeBuffColors,
          sourceHand,
        );
      } else if (item.kind === 'fist') {
        const fistHand = item.side === 'LEFT' ? hands.leftHand : hands.rightHand;
        // Etapa 6.3: punho fechado em guarda alta / soco + brilho sutil da janela de combo!
        ctx.save();
        if (fistHand.holdingNockArrow) {
          ctx.save();
          ctx.translate(item.handX, item.handY);
          ctx.rotate(fistHand.itemAngle);
          ctx.scale(item.scale, item.scale);
          this.drawArrowSprite(ctx, -12, 0);
          ctx.restore();
        }
        if (item.comboReadyGlow > 0.05) {
          const glowR = (9.5 + (1 - item.comboReadyGlow) * 6) * item.scale;
          ctx.beginPath();
          ctx.arc(item.handX, item.handY, glowR, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(255, 198, 62, ${(0.85 * item.comboReadyGlow).toFixed(2)})`;
          ctx.lineWidth = 3.0 * item.scale;
          ctx.stroke();
        }
        if (item.motionMode === 'COMBO_PUNCH') {
          ctx.beginPath();
          ctx.arc(item.handX, item.handY, 10.5 * item.scale, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(255, 206, 92, 0.45)';
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(item.handX, item.handY, 5.1 * item.scale, 0, Math.PI * 2);
        ctx.fillStyle = mainHeadColor;
        ctx.fill();
        ctx.restore();
      } else if (item.kind === 'quiverCone') {
        // Silhueta tangente dinâmica 3D fiel às animações validadas do Gravin!
        const dx = item.botTip[0] - item.topC[0];
        const dy = item.botTip[1] - item.topC[1];
        const len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len;
        const ny = dx / len;
        let leftP = item.rim[0];
        let rightP = item.rim[0];
        let minS = Infinity;
        let maxS = -Infinity;
        for (let r = 0; r < item.rim.length; r++) {
          const q = item.rim[r];
          const sc = (q[0] - item.topC[0]) * nx + (q[1] - item.topC[1]) * ny;
          if (sc < minS) {
            minS = sc;
            leftP = q;
          }
          if (sc > maxS) {
            maxS = sc;
            rightP = q;
          }
        }
        const bw = 2.8 * item.botScale;
        const bLx = item.botTip[0] - nx * bw;
        const bLy = item.botTip[1] - ny * bw;
        const bRx = item.botTip[0] + nx * bw;
        const bRy = item.botTip[1] + ny * bw;
        const tipEndX = item.botTip[0] + (dx / len) * 2.4 * item.botScale;
        const tipEndY = item.botTip[1] + (dy / len) * 2.4 * item.botScale;

        // 1. Corpo cônico de couro + sombra lateral
        ctx.beginPath();
        ctx.moveTo(leftP[0], leftP[1]);
        ctx.lineTo(rightP[0], rightP[1]);
        ctx.lineTo(bRx, bRy);
        ctx.quadraticCurveTo(tipEndX, tipEndY, bLx, bLy);
        ctx.closePath();
        ctx.fillStyle = '#7f543c';
        ctx.fill();
        ctx.strokeStyle = '#2a1a11';
        ctx.lineWidth = Math.max(1.4, 1.8 * item.topScale);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(item.topC[0], item.topC[1]);
        ctx.lineTo(rightP[0], rightP[1]);
        ctx.lineTo(bRx, bRy);
        ctx.lineTo(tipEndX, tipEndY);
        ctx.closePath();
        ctx.fillStyle = 'rgba(94, 58, 39, 0.5)';
        ctx.fill();

        // 2. Boca oval escura 3D (16 vértices)
        ctx.beginPath();
        ctx.moveTo(item.rim[0][0], item.rim[0][1]);
        for (let r = 1; r < item.rim.length; r++) {
          ctx.lineTo(item.rim[r][0], item.rim[r][1]);
        }
        ctx.closePath();
        ctx.fillStyle = '#3b2315';
        ctx.fill();
        ctx.strokeStyle = '#2a1a11';
        ctx.lineWidth = Math.max(1.2, 1.5 * item.topScale);
        ctx.stroke();

        // 3. Flechas reais saindo pela boca da aljava 3D (proporcional à contagem!)
        for (let a = 0; a < item.arrows.length; a++) {
          const ar = item.arrows[a];
          ctx.strokeStyle = '#a46c44';
          ctx.lineWidth = Math.max(1.6, 2.5 * ar.scale);
          ctx.beginPath();
          ctx.moveTo(ar.base[0], ar.base[1]);
          ctx.lineTo(ar.tip[0], ar.tip[1]);
          ctx.stroke();

          const adx = ar.tip[0] - ar.base[0];
          const ady = ar.tip[1] - ar.base[1];
          const aLen = Math.hypot(adx, ady) || 1;
          const ux = adx / aLen;
          const uy = ady / aLen;
          const px = -uy;
          const py = ux;
          const fW = 3.2 * ar.scale;
          const fL = 6.0 * ar.scale;
          ctx.fillStyle = '#fafafa';
          ctx.strokeStyle = '#141414';
          ctx.lineWidth = Math.max(1.0, 1.3 * ar.scale);
          ctx.beginPath();
          ctx.moveTo(ar.tip[0] + ux * 2 * ar.scale, ar.tip[1] + uy * 2 * ar.scale);
          ctx.lineTo(ar.tip[0] - ux * fL - px * fW, ar.tip[1] - uy * fL - py * fW);
          ctx.lineTo(ar.tip[0] - ux * fL + px * fW, ar.tip[1] - uy * fL + py * fW);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        }
      } else if (item.kind === 'quiverStrap') {
        // Alça única de couro 3D contornando pescoço e peito (contorno escuro + miolo marrom)
        ctx.beginPath();
        ctx.moveTo(item.p1[0], item.p1[1]);
        ctx.lineTo(item.p2[0], item.p2[1]);
        ctx.strokeStyle = '#2a1a11';
        ctx.lineWidth = item.lineWidth + 1.6;
        ctx.stroke();

        ctx.strokeStyle = '#7f543c';
        ctx.lineWidth = item.lineWidth;
        ctx.stroke();
      } else if (item.kind === 'frag') {
        ctx.save();
        ctx.translate(item.x, item.y);
        ctx.rotate((item.rotationDeg * Math.PI) / 180);
        ctx.fillStyle = `rgba(60, 50, 38, ${item.opacity.toFixed(3)})`;
        const s1 = item.size * 1.15;
        const s2 = item.size * 0.85;
        ctx.beginPath();
        ctx.moveTo(0, -s1);
        ctx.lineTo(s1, 0);
        ctx.lineTo(0, s2);
        ctx.lineTo(-s2, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
      ctx.restore();

      // Linha de superfície da água ao redor do torso (Pack 7/13!)
      if (inWater) {
        const ringRx = 26 + waterDepth * 14;
        const ringRy = 8 + waterDepth * 4;
        ctx.strokeStyle = 'rgba(236, 250, 255, 0.78)';
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.ellipse(0, waterLineY, ringRx, ringRy, 0, 0.12 * Math.PI, 0.88 * Math.PI);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(185, 232, 250, 0.45)';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.ellipse(0, waterLineY + 2, ringRx + 9, ringRy + 3, 0, 0.18 * Math.PI, 0.82 * Math.PI);
        ctx.stroke();
      }

    // Barra minimalista de integridade com trilha amarela de dano recente
    const delayedRatio = style.delayedHealthRatio ?? style.healthRatio ?? 1;
    const showHealthBar =
      style.healthRatio !== undefined &&
      (style.healthRatio < 0.995 ||
        delayedRatio > style.healthRatio + 0.01 ||
        Boolean(style.toxicSpasmActive));

    if (showHealthBar && style.healthRatio !== undefined) {
      const barW = 74;
      const barH = 9;
      const bx = -barW * 0.5;
      const by = headTopY - 26;

      ctx.fillStyle = 'rgba(29, 26, 22, 0.68)';
      ctx.beginPath();
      ctx.roundRect(bx - 2, by - 2, barW + 4, barH + 4, 5);
      ctx.fill();

      // Trilha amarela/dourada que recua suavemente mostrando o dano recém-recebido
      const clampedDelayed = Math.min(1, Math.max(0, delayedRatio));
      if (clampedDelayed > style.healthRatio + 0.005) {
        ctx.fillStyle = '#f0c441';
        ctx.beginPath();
        ctx.roundRect(bx, by, barW * clampedDelayed, barH, 3.5);
        ctx.fill();
      }

      ctx.fillStyle = style.isOpponent
        ? '#cf4238'
        : style.toxicSpasmActive
          ? '#a836d6'
          : '#3a9c52';
      ctx.beginPath();
      ctx.roundRect(
        bx,
        by,
        barW * Math.min(1, Math.max(0, style.healthRatio)),
        barH,
        3.5,
      );
      ctx.fill();
    }

    ctx.restore();
    } finally {
      if (rotateWorldHands) {
        lh.currentX = savedLx;
        lh.currentY = savedLy;
        lh.itemAngle = savedLa;
        rh.currentX = savedRx;
        rh.currentY = savedRy;
        rh.itemAngle = savedRa;
      }
    }
  }

  private drawHandTrail(ctx: CanvasRenderingContext2D, hand: Hand): void {
    const pts = hand.trail;
    if (pts.length < 2) return;

    ctx.lineCap = 'round';
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const lifeRatio = 1 - b.age / 0.14;
      if (lifeRatio <= 0) continue;

      let rgb = '235, 244, 250';
      let baseWidth = 6.5;
      if (b.mode === 'THRUST') {
        rgb = '250, 255, 255';
        baseWidth = 7.5;
      } else if (b.mode === 'FRENETIC') {
        rgb = '255, 168, 76';
        baseWidth = 9.0;
      } else if (b.mode === 'PUNCH') {
        rgb = '244, 248, 255';
        baseWidth = 8.2;
      } else if (b.mode === 'COMBO_PUNCH') {
        rgb = '255, 204, 72';
        baseWidth = 11.5;
      }

      ctx.strokeStyle = `rgba(${rgb}, ${(0.55 * lifeRatio).toFixed(3)})`;
      ctx.lineWidth = Math.max(1.5, baseWidth * lifeRatio);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }

  private drawEquippedItem(
    ctx: CanvasRenderingContext2D,
    item: EquippedItemKind,
    potionColor: PotionColor | undefined,
    potionPalette: PotionPalette | undefined,
    potionFill: number,
    drinkTilt: number,
    drinkSideSign: 1 | -1,
    waterFillProgress: number,
    handX: number,
    handY: number,
    angle: number,
    scale: number,
    motionMode: HandMotionMode,
    activeBlend: number,
    activeBuffColors?: PotionColor[],
    sourceHand?: Hand,
  ): void {
    ctx.save();
    ctx.translate(handX, handY);
    if (
      item !== 'POTION' &&
      item !== 'BOTTLE_EMPTY' &&
      item !== 'BOTTLE_WATER' &&
      item !== 'FLOWER'
    ) {
      ctx.rotate(angle);
    }
    ctx.scale(scale, scale);

    if (item === 'AXE') {
      // Pack 8/13 — Machado de Duas Lâminas simétrico (Labrys):
      // Extremidade segue o mouse exatamente como a Espada, sem precisar inverter lâmina!
      const isCharged = Boolean(sourceHand?.axeFullStrikeReady);

      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.6;
      ctx.lineJoin = 'round';

      // Cabo comprido de madeira saindo direto da empunhadura (-4px até +68px)
      ctx.fillStyle = '#9b633c';
      ctx.fillRect(-4, -3.4, 72, 6.8);
      ctx.strokeRect(-4, -3.4, 72, 6.8);

      // Lâmina dupla simétrica (para cima E para baixo — ambos os gumes sempre prontos!)
      ctx.fillStyle = isCharged ? '#dce4ef' : '#c3cad5';
      ctx.beginPath();
      // Lâmina superior (-Y)
      ctx.moveTo(48, -4.5);
      ctx.quadraticCurveTo(44, -17, 42, -23);
      ctx.quadraticCurveTo(55, -26, 68, -23);
      ctx.quadraticCurveTo(66, -17, 62, -4.5);
      // Conector para lâmina inferior (+Y)
      ctx.lineTo(62, 4.5);
      ctx.quadraticCurveTo(66, 17, 68, 23);
      ctx.quadraticCurveTo(55, 26, 42, 23);
      ctx.quadraticCurveTo(44, 17, 48, 4.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Fios brilhantes nos dois gumes
      ctx.strokeStyle = isCharged ? '#ffffff' : '#edf3fa';
      ctx.lineWidth = isCharged ? 2.8 : 2.0;
      ctx.beginPath();
      ctx.moveTo(45, -20.5);
      ctx.quadraticCurveTo(55, -23, 65, -20.5);
      ctx.moveTo(45, 20.5);
      ctx.quadraticCurveTo(55, 23, 65, 20.5);
      ctx.stroke();

      // Encaixe metálico central no cabo (deixando ~5px de madeira no topo!)
      ctx.fillStyle = '#68717c';
      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.4;
      ctx.fillRect(48, -5.2, 14, 10.4);
      ctx.strokeRect(48, -5.2, 14, 10.4);

      ctx.restore();
      return;
    }

    if (item === 'SWORD') {
      // Brilho sutil na lâmina quando sob efeito da Poção Vermelha (irrefreável) ou Laranja (mãos velozes)
      const hasRed = activeBuffColors?.includes('red');
      const hasOrange = activeBuffColors?.includes('orange');
      if (hasRed || hasOrange) {
        ctx.save();
        ctx.strokeStyle = hasRed
          ? 'rgba(220, 48, 62, 0.58)'
          : 'rgba(248, 140, 36, 0.55)';
        ctx.lineWidth = 7.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(6, 0);
        ctx.lineTo(56, 0);
        ctx.stroke();
        ctx.restore();
      }
      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.6;

      ctx.fillStyle = '#6f4529';
      ctx.fillRect(-13, -3.2, 14, 6.4);
      ctx.strokeRect(-13, -3.2, 14, 6.4);

      ctx.fillStyle = '#a3a8ae';
      ctx.beginPath();
      ctx.arc(-15.5, 0, 4.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(3, -5.2);
      ctx.lineTo(48, -3.8);
      ctx.lineTo(60, 0);
      ctx.lineTo(48, 3.8);
      ctx.lineTo(3, 5.2);
      ctx.closePath();
      ctx.fillStyle = motionMode === 'THRUST' ? '#d8e2ea' : '#aeb5bc';
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(6, 0);
      ctx.lineTo(54, 0);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      ctx.fillStyle = '#9aa0a6';
      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.roundRect(0, -13.5, 6.2, 27, 2.5);
      ctx.fill();
      ctx.stroke();
    } else if (item === 'SHIELD') {
      ctx.save();
      ctx.translate(7 + activeBlend * 4, 0);

      // Halo sutil acompanhando o escudo ampliado (proporção fiel ao inventário)
      if (motionMode === 'GUARD_ACTIVE' && activeBlend > 0.25) {
        ctx.beginPath();
        ctx.arc(4, 0, 36, -Math.PI * 0.44, Math.PI * 0.44);
        ctx.strokeStyle = `rgba(255, 246, 210, ${(0.55 * activeBlend).toFixed(2)})`;
        ctx.lineWidth = 3.2;
        ctx.stroke();
      }

      // Escudo ampliado (~1.6x em altura: cobre do queixo ao quadril, fiel ao ícone do inventário)
      ctx.beginPath();
      ctx.moveTo(-8, -29);
      ctx.quadraticCurveTo(12, -24, 15, 0);
      ctx.quadraticCurveTo(12, 24, -8, 29);
      ctx.lineTo(-12, 20);
      ctx.lineTo(-12, -20);
      ctx.closePath();

      ctx.fillStyle = '#7e5335';
      ctx.fill();
      ctx.strokeStyle = '#a5aab0';
      ctx.lineWidth = 4.6;
      ctx.stroke();

      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.1;
      ctx.stroke();

      // Nervura central + rebites discretos da face do escudo
      ctx.beginPath();
      ctx.moveTo(2, -20);
      ctx.lineTo(4, 20);
      ctx.strokeStyle = 'rgba(42, 24, 12, 0.48)';
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.restore();
    } else if (item === 'BOW') {
      // Pack 3/13 — Arco Curvo artesanal com madeira texturizada, corda elástica + 1..4 flechas / poção / espada!
      const tension = sourceHand?.bowDrawTension ?? 0;
      const twang = sourceHand?.bowTwang ?? 0;
      const nockedKind = sourceHand?.bowNockedKind ?? 'NONE';
      const nockedCount = sourceHand?.bowNockedCount ?? 0;

      // Pontas do arco envergam suavemente para trás conforme a tensão da corda!
      const tipX = -11 - tension * 7.5;
      const tipY = 38 - tension * 2.5;
      const bellyX = 9 - tension * 1.5;
      const twangOsc = twang > 0.01 ? Math.sin(twang * 42) * 8.5 * twang : 0;
      const stringPullX = tipX - tension * 46 + twangOsc;

      ctx.save();

      // 1. Corda preta elástica (curva suave no ápice como no esboço validado!)
      ctx.beginPath();
      ctx.moveTo(tipX, -tipY);
      ctx.quadraticCurveTo(stringPullX - tension * 10, 0, tipX, tipY);
      ctx.strokeStyle = '#141210';
      ctx.lineWidth = 2.6;
      ctx.lineCap = 'round';
      ctx.stroke();

      // 2. Corpo de madeira do arco (mesmo estilo artesanal de madeira + contorno escuro do jogo)
      ctx.beginPath();
      ctx.moveTo(tipX, -tipY);
      ctx.quadraticCurveTo(bellyX + 6, 0, tipX, tipY);
      ctx.quadraticCurveTo(bellyX - 2, 0, tipX, -tipY);
      ctx.closePath();
      ctx.fillStyle = '#9e6740';
      ctx.fill();
      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.4;
      ctx.lineJoin = 'round';
      ctx.stroke();

      // Veios sutis da madeira
      ctx.strokeStyle = 'rgba(56, 30, 14, 0.52)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(tipX + 5, -tipY * 0.62);
      ctx.quadraticCurveTo(bellyX + 1.5, -tipY * 0.25, bellyX + 2.5, -6);
      ctx.moveTo(bellyX + 2.5, 6);
      ctx.quadraticCurveTo(bellyX + 1.5, tipY * 0.25, tipX + 5, tipY * 0.62);
      ctx.stroke();

      // Empunhadura central de couro escuro
      ctx.fillStyle = '#5a361e';
      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 1.8;
      ctx.fillRect(bellyX - 2.5, -6.5, 6.5, 13);
      ctx.strokeRect(bellyX - 2.5, -6.5, 6.5, 13);

      // 3. Munição travada na corda (1..4 Flechas em leque até 30°, Poção ou Espada!)
      const nockX = stringPullX - tension * 4;
      if (nockedKind === 'ARROW' && nockedCount > 0) {
        const spreadRad = nockedCount > 1 ? Math.min(30, (nockedCount - 1) * 10) * (Math.PI / 180) : 0;
        for (let i = 0; i < nockedCount; i++) {
          const frac = nockedCount <= 1 ? 0 : i / (nockedCount - 1) - 0.5;
          ctx.save();
          ctx.translate(nockX, 0);
          ctx.rotate(frac * spreadRad);
          this.drawArrowSprite(ctx, 0, 0);
          ctx.restore();
        }
      } else if (nockedKind === 'POTION') {
        const pal =
          sourceHand?.bowNockedPotionPalette ??
          POTION_HEX[sourceHand?.bowNockedPotionColor ?? 'green'];
        ctx.save();
        ctx.translate(nockX + 18, 0);
        ctx.beginPath();
        ctx.arc(0, 0, 10.5, 0, Math.PI * 2);
        ctx.fillStyle = pal.fill;
        ctx.fill();
        ctx.strokeStyle = '#1b1713';
        ctx.lineWidth = 2.0;
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.beginPath();
        ctx.arc(-3, -3, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else if (nockedKind === 'SWORD') {
        ctx.save();
        ctx.translate(nockX + 16, 0);
        ctx.strokeStyle = '#1b1713';
        ctx.lineWidth = 2.2;
        ctx.fillStyle = '#6f4529';
        ctx.fillRect(-10, -2.6, 12, 5.2);
        ctx.strokeRect(-10, -2.6, 12, 5.2);
        ctx.beginPath();
        ctx.moveTo(2, -4.5);
        ctx.lineTo(44, -3.2);
        ctx.lineTo(54, 0);
        ctx.lineTo(44, 3.2);
        ctx.lineTo(2, 4.5);
        ctx.closePath();
        ctx.fillStyle = '#c8d0d8';
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#9aa0a6';
        ctx.fillRect(0, -11, 5, 22);
        ctx.strokeRect(0, -11, 5, 22);
        ctx.restore();
      }

      ctx.restore();
    } else if (item === 'POTION') {
      // Etapa 6.6 / 6.9.3: frasco MAIOR com cor real misturada (Roxo, Turquesa, etc.)!
      const palette = potionPalette ?? POTION_HEX[potionColor ?? 'green'];
      const fill = Math.max(0, Math.min(1, potionFill));
      const tiltRad = -drinkSideSign * drinkTilt * 2.15; // Até ~123° apontando o bico para a boca!

      ctx.save();
      ctx.rotate(tiltRad);

      // Base de vidro translúcido (garrafa maior: raio 15.5)
      ctx.beginPath();
      ctx.arc(0, 7, 15.5, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(232, 245, 248, 0.68)';
      ctx.fill();

      // Líquido colorido recortado dentro do bojo conforme o nível restante (potionFill)!
      if (fill > 0.01) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 7, 14.3, 0, Math.PI * 2);
        ctx.clip();

        const topY = 7 + 15 - 30 * fill;
        ctx.fillStyle = palette.fill;
        ctx.fillRect(-17, topY, 34, 34);

        // Superfície luminosa do líquido
        ctx.fillStyle = palette.highlight;
        ctx.fillRect(-16, topY, 32, 2.8);
        ctx.restore();
      }

      // Contorno nítido do bojo
      ctx.beginPath();
      ctx.arc(0, 7, 15.5, 0, Math.PI * 2);
      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // Gargalo / bico da garrafinha
      ctx.fillStyle = fill > 0.85 ? palette.fill : 'rgba(232, 245, 248, 0.78)';
      ctx.fillRect(-5.2, -16, 10.4, 11);
      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.4;
      ctx.strokeRect(-5.2, -16, 10.4, 11);

      // Lábio superior do bico
      ctx.fillStyle = 'rgba(242, 250, 252, 0.9)';
      ctx.fillRect(-6.8, -19.5, 13.6, 3.8);
      ctx.strokeRect(-6.8, -19.5, 13.6, 3.8);

      // Rolha de cortiça (desaparece enquanto inclina para beber!)
      if (drinkTilt < 0.35 && fill > 0.01) {
        ctx.fillStyle = '#c58f5c';
        ctx.fillRect(-5.4, -25.5, 10.8, 6.2);
        ctx.strokeRect(-5.4, -25.5, 10.8, 6.2);
      }

      // Fiozinho do líquido caindo do bico para a boca enquanto bebe!
      if (motionMode === 'DRINKING' && fill > 0.02) {
        ctx.strokeStyle = palette.fill;
        ctx.lineWidth = 4.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, -19);
        ctx.lineTo(0, -31);
        ctx.stroke();
      }

      // Brilho vítreo lateral para leitura imediata da cor
      ctx.beginPath();
      ctx.arc(6.2, 4, 3.8, 0, Math.PI * 2);
      ctx.fillStyle = fill > 0.05 ? palette.highlight : 'rgba(255, 255, 255, 0.85)';
      ctx.fill();

      ctx.restore();
    } else if (item === 'BOTTLE_EMPTY' || item === 'BOTTLE_WATER') {
      // Etapa 6.7: Garrafa Vazia (mergulha no lago ao agachar!) ou Garrafa com Água
      const fill = item === 'BOTTLE_WATER' ? 1 : Math.max(0, Math.min(1, waterFillProgress));
      const dipTilt = motionMode === 'FILLING_WATER' ? 2.45 : 0;

      ctx.save();
      ctx.rotate(dipTilt);

      ctx.beginPath();
      ctx.arc(0, 7, 15, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(232, 245, 248, 0.65)';
      ctx.fill();

      if (fill > 0.01) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 7, 13.8, 0, Math.PI * 2);
        ctx.clip();
        const topY = 7 + 14 - 28 * fill;
        ctx.fillStyle = '#52c0ee';
        ctx.fillRect(-16, topY, 32, 32);
        ctx.fillStyle = '#bceeff';
        ctx.fillRect(-16, topY, 32, 2.5);
        ctx.restore();
      }

      ctx.beginPath();
      ctx.arc(0, 7, 15, 0, Math.PI * 2);
      ctx.strokeStyle = '#1b1713';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.fillStyle = 'rgba(232, 245, 248, 0.82)';
      ctx.fillRect(-5, -15, 10, 10.5);
      ctx.strokeRect(-5, -15, 10, 10.5);

      if (motionMode === 'FILLING_WATER') {
        // Anelzinho de água entrando no bico!
        ctx.beginPath();
        ctx.arc(0, -18, 9 + (fill * 6) % 6, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(180, 242, 255, 0.85)';
        ctx.lineWidth = 2.4;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(5.8, 4, 3.6, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.fill();

      ctx.restore();
    } else if (item === 'FLOWER') {
      const col = potionColor ?? 'red';
      const pal = POTION_HEX[col];
      ctx.save();
      if (col === 'green') {
        // Flor Verde Remasterizada na mão (compartilhada com ItemSpriteDrawer.ts!)
        drawRemasteredGreenFlowerGlyph(ctx, 0, 10, 1.15);
      } else {
        ctx.strokeStyle = '#2f6a2e';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(0, 12);
        ctx.lineTo(0, -8);
        ctx.stroke();

        ctx.fillStyle = pal.fill;
        for (let p = 0; p < 6; p++) {
          const ang = (p / 6) * Math.PI * 2;
          ctx.beginPath();
          ctx.arc(Math.cos(ang) * 8, -12 + Math.sin(ang) * 8, 5.5, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.fillStyle = '#f8df74';
        ctx.beginPath();
        ctx.arc(0, -12, 4.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    ctx.restore();
  }

  /**
   * Desenha uma flecha artesanal (haste de madeira, ponta cinza metálica e penas brancas
   * com contorno preto — fiel ao esboço enviado pelo jogador!).
   */
  private drawArrowSprite(
    ctx: CanvasRenderingContext2D,
    startX: number,
    startY: number,
  ): void {
    const len = 62;
    const tipX = startX + len;

    // Haste de madeira
    ctx.strokeStyle = '#a46c44';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.lineTo(tipX - 8, startY);
    ctx.stroke();

    // Penas brancas duplas com contorno preto (como no esboço!)
    ctx.fillStyle = '#fafafa';
    ctx.strokeStyle = '#141414';
    ctx.lineWidth = 1.9;
    ctx.lineJoin = 'round';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(startX + 4, startY + side * 2);
      ctx.lineTo(startX - 4, startY + side * 11);
      ctx.lineTo(startX + 9, startY + side * 10);
      ctx.lineTo(startX + 15, startY + side * 2);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Ponta cinza metálica
    ctx.fillStyle = '#8b929a';
    ctx.strokeStyle = '#1b1713';
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    ctx.moveTo(tipX + 6, startY);
    ctx.lineTo(tipX - 10, startY - 6);
    ctx.lineTo(tipX - 7.5, startY);
    ctx.lineTo(tipX - 10, startY + 6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  private resolvePose(
    player: Player,
    handsOverride: DualHandPoseOverride,
    style: StickmanVisualStyle,
    camera: Camera2D,
  ): RenderableStickmanPose {
    const isRunning =
      player.locomotionState === 'SPRINT' ||
      player.locomotionState === 'SPRINT_LAUNCH' ||
      player.locomotionState === 'ACCEL' ||
      player.locomotionState === 'SKID_TURN' ||
      player.locomotionState === 'PIVOT_3D';
    const isWalking = player.locomotionState === 'WALK';

    // Rotação orbital 2.5D (Pack 4/13): o boneco e a Aljava 3D giram em relação à câmera
    // mantendo 100% das animações 360° validadas (zero inclinação 2D!)
    const camYaw = camera.yaw;
    const visualYaw = camYaw === 0 ? player.yaw : positiveMod(player.yaw - camYaw, TAU);
    const visualGuardYaw =
      camYaw === 0 ? player.guardAimYaw : positiveMod(player.guardAimYaw - camYaw, TAU);
    const visualSkidYaw =
      camYaw === 0 ? player.skidOriginYaw : positiveMod(player.skidOriginYaw - camYaw, TAU);

    let recoilDirX = player.hitRecoilDirX;
    let recoilDirY = player.hitRecoilDirY;
    if (camYaw !== 0 && (recoilDirX !== 0 || recoilDirY !== 0)) {
      const c = camera.getCosYaw();
      const s = camera.getSinYaw();
      recoilDirX = player.hitRecoilDirX * c + player.hitRecoilDirY * s;
      recoilDirY = -player.hitRecoilDirX * s + player.hitRecoilDirY * c;
    }

    const poseHands: DualHandPoseOverride = {
      ...handsOverride,
      crouchAmount: player.crouchAmount,
      waterDepth: player.waterDepth,
      hitRecoil: player.hitRecoil,
      hitRecoilDirX: recoilDirX,
      hitRecoilDirY: recoilDirY,
      blockRecoil: player.blockRecoil,
      quiver:
        style.quiverArrowCount !== undefined
          ? {
              arrowCount: style.quiverArrowCount,
              maxArrows: style.quiverMaxArrows ?? 16,
              yaw:
                player.locomotionState === 'GUARD_STANCE'
                  ? visualGuardYaw
                  : visualYaw,
              cycleU: player.cycleU,
              mode: isRunning ? 'RUN' : isWalking ? 'WALK' : 'IDLE',
              bankDeg: player.bankDeg,
              turnDir: player.turnDir,
              breathTime: player.idleTime,
            }
          : undefined,
    };

    switch (player.locomotionState) {
      case 'IDLE':
        return computeStopAndIdlePose(
          'IDLE',
          player.stopTime,
          visualYaw,
          player.idleTime,
          poseHands,
        );
      case 'GUARD_STANCE':
        return computeCombatGuardPose(
          {
            aimYaw: visualGuardYaw,
            aimElev: player.guardAimElev,
            shieldOn: player.guardShieldOn,
            swordOn: player.guardSwordOn,
            activeAmt: player.guardActiveAmt,
            thrustAmt: player.guardThrustAmt,
            breathTime: player.idleTime,
            footStep: player.guardFootStep,
          },
          poseHands,
        );
      case 'WALK':
        return computeWalk360Pose(
          player.cycleU,
          visualYaw,
          player.bankDeg,
          player.turnDir,
          player.walkWeight,
          poseHands,
        );
      case 'STOP_DECEL':
        return computeStopAndIdlePose(
          'STOP_DECEL',
          player.stopTime,
          visualYaw,
          player.idleTime,
          poseHands,
        );
      case 'STOP_RECOVER':
        return computeStopAndIdlePose(
          'STOP_RECOVER',
          player.stopTime,
          visualYaw,
          player.idleTime,
          poseHands,
        );
      case 'SPRINT_LAUNCH':
        return computeSprintLaunch360Pose(
          player.launchTime,
          visualYaw,
          poseHands,
        );
      case 'SPRINT':
        return computeSprint360Pose(
          player.cycleU,
          visualYaw,
          player.bankDeg,
          player.turnDir,
          poseHands,
        );
      case 'SKID_TURN':
      case 'PIVOT_3D':
      case 'ACCEL':
        return computeSkid360Pose(
          player.transitionTime,
          visualSkidYaw,
          poseHands,
        );
    }
  }
}
