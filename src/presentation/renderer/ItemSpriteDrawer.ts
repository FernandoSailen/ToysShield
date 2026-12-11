/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/ItemSpriteDrawer.ts
 * CAMADA: presentation/renderer (Sprites Artesanais Compartilhados)
 * RESPONSABILIDADE: Centralizar em UM ÚNICO lugar o desenho vetorial dos itens
 *                   do ToysShield (Espada, Escudo, Arco, Aljava, Flecha,
 *                   Garrafas, Poções e Flores — incluindo a Flor Verde
 *                   Remasterizada) para evitar duplicação entre WorldRenderer
 *                   (chão/projéteis) e StickmanRenderer (mãos do personagem),
 *                   facilitando a adição de futuras armas (Machado, Mjölnir).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Item.ts
 * - Usado por: WorldRenderer.ts, StickmanRenderer.ts
 * ============================================================================
 */

import {
  getPotionPalette,
  POTION_HEX,
  type GameItem,
  type PotionColor,
  type PotionPalette,
} from '../../core/entities/Item.ts';

/**
 * Desenha a Flor Verde Remasterizada fiel à arte `docs/referencias/Ambiente/flor verde.jpeg`:
 * touceira de 4 folhas largas pontiagudas verde-esmeralda com contorno escuro +
 * 3 hastes finas com florzinhas creme/amarelo-claro e miolo dourado.
 * Ancorada na base `(ox, oy)` com escala `s`.
 */
export function drawRemasteredGreenFlowerGlyph(
  ctx: CanvasRenderingContext2D,
  ox: number,
  oy: number,
  s: number,
): void {
  ctx.save();
  ctx.translate(ox, oy);
  ctx.scale(s, s);

  // 1. 3 hastes finas + florzinhas creme saindo entre as folhas
  ctx.strokeStyle = '#153d19';
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-4, -9);
  ctx.quadraticCurveTo(-7, -15, -9.5, -17.5);
  ctx.moveTo(-0.5, -14);
  ctx.quadraticCurveTo(-1.5, -21, -0.5, -24.5);
  ctx.moveTo(5.5, -9);
  ctx.quadraticCurveTo(8, -14.5, 11.5, -16.5);
  ctx.stroke();

  const blooms: Array<[number, number, number]> = [
    [-9.8, -18, 2.7],
    [-0.5, -25.2, 3.0],
    [11.8, -16.8, 3.3],
  ];
  for (let b = 0; b < blooms.length; b++) {
    const [bx, by, br] = blooms[b];
    ctx.fillStyle = '#faf2be';
    ctx.strokeStyle = '#153d19';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.arc(bx - br * 0.45, by - br * 0.25, br * 0.72, 0, Math.PI * 2);
    ctx.arc(bx + br * 0.45, by - br * 0.2, br * 0.72, 0, Math.PI * 2);
    ctx.arc(bx, by + br * 0.28, br * 0.72, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#e8c338';
    ctx.beginPath();
    ctx.arc(bx, by - br * 0.05, br * 0.36, 0, Math.PI * 2);
    ctx.fill();
  }

  // 2. 4 folhas largas pontiagudas verde-esmeralda
  ctx.lineJoin = 'round';
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#143b18';

  ctx.fillStyle = '#25ac43';
  ctx.beginPath();
  ctx.moveTo(-6, 0);
  ctx.quadraticCurveTo(-9, -8, -15.5, -14);
  ctx.quadraticCurveTo(-7, -15, -2.5, -8.5);
  ctx.lineTo(-1.5, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#2cc24d';
  ctx.beginPath();
  ctx.moveTo(-2.5, 1);
  ctx.quadraticCurveTo(-5, -11, -8.5, -21);
  ctx.quadraticCurveTo(-0.5, -19, 2.2, -9.5);
  ctx.lineTo(1, 1);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#2cc24d';
  ctx.beginPath();
  ctx.moveTo(0.5, 1);
  ctx.quadraticCurveTo(-0.5, -14, 0, -18.5);
  ctx.quadraticCurveTo(4, -24, 10.5, -23.5);
  ctx.quadraticCurveTo(6.5, -13, 6, 0);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#25ac43';
  ctx.beginPath();
  ctx.moveTo(4.5, 0);
  ctx.quadraticCurveTo(5.5, -7, 6.2, -10.5);
  ctx.quadraticCurveTo(10.5, -13, 15.5, -12.5);
  ctx.quadraticCurveTo(10.5, -5.5, 10.2, 1.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Nervuras sutis internas
  ctx.strokeStyle = '#1b7c30';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-10.5, -11.5);
  ctx.quadraticCurveTo(-6.5, -9, -4.5, -4);
  ctx.moveTo(-4, -15.5);
  ctx.quadraticCurveTo(-1.8, -10.5, -1.5, -4);
  ctx.moveTo(5.2, -18.5);
  ctx.quadraticCurveTo(3.8, -12, 3.8, -4.5);
  ctx.stroke();

  ctx.restore();
}

/**
 * Desenha uma flecha artesanal horizontal centrada em (0, 0) apontando para +X.
 */
export function drawWorldArrowSprite(ctx: CanvasRenderingContext2D): void {
  // Haste de madeira
  ctx.strokeStyle = '#9c663e';
  ctx.lineWidth = 2.0;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-14, 0);
  ctx.lineTo(12, 0);
  ctx.stroke();

  // Ponta cinza metálica
  ctx.fillStyle = '#8b929a';
  ctx.strokeStyle = '#1b1713';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(16, 0);
  ctx.lineTo(9, -3.2);
  ctx.lineTo(10.5, 0);
  ctx.lineTo(9, 3.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // Penas brancas com contorno preto
  ctx.fillStyle = '#f7f7f7';
  ctx.strokeStyle = '#141414';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.moveTo(-13, 0);
  ctx.lineTo(-17, -4.2);
  ctx.lineTo(-10, -3.5);
  ctx.lineTo(-7, 0);
  ctx.lineTo(-10, 3.5);
  ctx.lineTo(-17, 4.2);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
}

/**
 * Desenha a espada curta artesanal centrada em (0, 0) apontando para +X.
 */
export function drawWorldSwordSprite(
  ctx: CanvasRenderingContext2D,
  bladeColor = '#bfc6ce',
): void {
  ctx.strokeStyle = '#1b1713';
  ctx.lineWidth = 1.6;
  ctx.fillStyle = '#6f4529';
  ctx.fillRect(-10, -1.8, 7, 3.6);
  ctx.strokeRect(-10, -1.8, 7, 3.6);

  ctx.beginPath();
  ctx.moveTo(-2, -2.5);
  ctx.lineTo(13, -1.8);
  ctx.lineTo(17, 0);
  ctx.lineTo(13, 1.8);
  ctx.lineTo(-2, 2.5);
  ctx.closePath();
  ctx.fillStyle = bladeColor;
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#9aa0a6';
  ctx.fillRect(-3.5, -6, 2.6, 12);
  ctx.strokeRect(-3.5, -6, 2.6, 12);
}

/**
 * Desenha uma poção ou garrafa lançada como projétil.
 */
export function drawWorldPotionOrbSprite(
  ctx: CanvasRenderingContext2D,
  potionColor?: PotionColor,
  potionPalette?: PotionPalette,
): void {
  const pal = potionPalette ?? POTION_HEX[potionColor ?? 'green'];
  ctx.beginPath();
  ctx.arc(0, 0, 7.5, 0, Math.PI * 2);
  ctx.fillStyle = pal.fill;
  ctx.fill();
  ctx.strokeStyle = '#1b1713';
  ctx.lineWidth = 1.8;
  ctx.stroke();
}

/**
 * Desenha qualquer GameItem dropado no chão (centrado na origem já transladada/rotacionada).
 */
export function drawDroppedGameItemSprite(
  ctx: CanvasRenderingContext2D,
  item: GameItem,
): void {
  if (item.kind === 'SWORD') {
    drawWorldSwordSprite(ctx, '#bfc6ce');
    return;
  }

  if (item.kind === 'AXE') {
    // Machado de Lenhador dropado no chão (cabo de madeira + lâmina curva de aço)
    ctx.strokeStyle = '#1b1713';
    ctx.lineWidth = 1.6;
    ctx.fillStyle = '#7c4d2d';
    ctx.fillRect(-13, -1.8, 24, 3.6);
    ctx.strokeRect(-13, -1.8, 24, 3.6);

    ctx.fillStyle = '#adb5bd';
    ctx.beginPath();
    ctx.moveTo(4, -2);
    ctx.lineTo(13, -3.2);
    ctx.quadraticCurveTo(16, -9, 10, -11.5);
    ctx.quadraticCurveTo(5, -8, 4, -2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Fio brilhante da lâmina
    ctx.strokeStyle = '#e7edf2';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(13, -4);
    ctx.quadraticCurveTo(15, -8.5, 10.2, -10.6);
    ctx.stroke();
    return;
  }

  if (item.kind === 'SHIELD') {
    ctx.beginPath();
    ctx.moveTo(-7, -8);
    ctx.lineTo(0, -10);
    ctx.lineTo(7, -8);
    ctx.lineTo(6, 4);
    ctx.quadraticCurveTo(0, 10, 0, 10);
    ctx.quadraticCurveTo(-6, 6, -6, 4);
    ctx.closePath();
    ctx.fillStyle = '#7e5335';
    ctx.fill();
    ctx.strokeStyle = '#a5aab0';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.strokeStyle = '#1b1713';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    return;
  }

  if (item.kind === 'BOW') {
    ctx.beginPath();
    ctx.moveTo(-4, -13);
    ctx.lineTo(-4, 13);
    ctx.strokeStyle = '#1b1713';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-4, -13);
    ctx.quadraticCurveTo(11, 0, -4, 13);
    ctx.quadraticCurveTo(6, 0, -4, -13);
    ctx.closePath();
    ctx.fillStyle = '#9e6740';
    ctx.fill();
    ctx.strokeStyle = '#1b1713';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    return;
  }

  if (item.kind === 'QUIVER') {
    ctx.beginPath();
    ctx.moveTo(-6, -11);
    ctx.lineTo(6, -11);
    ctx.lineTo(4, 11);
    ctx.lineTo(-4, 11);
    ctx.closePath();
    ctx.fillStyle = '#7d4f32';
    ctx.fill();
    ctx.strokeStyle = '#1b1713';
    ctx.lineWidth = 1.6;
    ctx.stroke();
    if ((item.arrowCount ?? 0) > 0) {
      ctx.strokeStyle = '#fafafa';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-2, -11);
      ctx.lineTo(-4, -17);
      ctx.moveTo(2, -11);
      ctx.lineTo(4, -17);
      ctx.stroke();
    }
    return;
  }

  if (item.kind === 'BOTTLE_EMPTY' || item.kind === 'BOTTLE_WATER') {
    const hasWater = item.kind === 'BOTTLE_WATER';
    ctx.beginPath();
    ctx.arc(0, 4, 9.2, 0, Math.PI * 2);
    ctx.fillStyle = hasWater ? 'rgba(98, 198, 240, 0.88)' : 'rgba(232, 245, 248, 0.65)';
    ctx.fill();
    ctx.strokeStyle = '#1b1713';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    ctx.fillStyle = 'rgba(232, 245, 248, 0.85)';
    ctx.fillRect(-3.2, -9.5, 6.4, 5.5);
    ctx.strokeRect(-3.2, -9.5, 6.4, 5.5);

    ctx.beginPath();
    ctx.arc(3.4, 2.5, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = hasWater ? 'rgba(225, 248, 255, 0.92)' : 'rgba(255, 255, 255, 0.85)';
    ctx.fill();
    return;
  }

  if (item.kind === 'FLOWER') {
    const col = item.potionColor ?? 'red';
    if (col === 'green') {
      drawRemasteredGreenFlowerGlyph(ctx, 0, 5, 0.72);
      return;
    }
    const pal = POTION_HEX[col];
    ctx.strokeStyle = '#2f6a2e';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 2);
    ctx.lineTo(-4, 9);
    ctx.stroke();

    ctx.fillStyle = pal.fill;
    for (let p = 0; p < 6; p++) {
      const ang = (p / 6) * Math.PI * 2;
      ctx.beginPath();
      ctx.arc(Math.cos(ang) * 4.6, Math.sin(ang) * 4.6, 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#f8df74';
    ctx.beginPath();
    ctx.arc(0, 0, 2.9, 0, Math.PI * 2);
    ctx.fill();
    return;
  }

  // Poção (respeitando mistura real de cores)
  const pal = getPotionPalette(item);
  const fill = item.potionFill ?? 1;

  ctx.beginPath();
  ctx.arc(0, 4, 9.4, 0, Math.PI * 2);
  ctx.fillStyle = fill > 0.05 ? pal.fill : 'rgba(232, 245, 248, 0.72)';
  ctx.fill();
  ctx.strokeStyle = '#1b1713';
  ctx.lineWidth = 1.8;
  ctx.stroke();

  ctx.fillStyle = 'rgba(232, 245, 248, 0.85)';
  ctx.fillRect(-3.2, -9.5, 6.4, 5.5);
  ctx.strokeRect(-3.2, -9.5, 6.4, 5.5);

  if (fill > 0.05) {
    ctx.fillStyle = '#c58f5c';
    ctx.fillRect(-3.5, -13, 7, 4);
    ctx.strokeRect(-3.5, -13, 7, 4);
  }

  ctx.beginPath();
  ctx.arc(3.5, 2.5, 2.5, 0, Math.PI * 2);
  ctx.fillStyle = fill > 0.05 ? pal.highlight : 'rgba(255, 255, 255, 0.85)';
  ctx.fill();
}
