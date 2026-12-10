/**
 * ============================================================================
 * ARQUIVO: src/presentation/ui/PlayingHud.ts
 * CAMADA: presentation/ui (HUD da Partida, Vinheta de Conforto e Bússola)
 * RESPONSABILIDADE: Gerenciar todos os elementos visuais de interface da tela
 *                   de jogo ativa:
 *                   - Barra superior (região, ciclo, postura, câmera) e dica de controles;
 *                   - Barra vertical de Stamina + 4 orbes pré-criados de Poção (zero innerHTML);
 *                   - Chips inferiores das duas mãos;
 *                   - Vinheta periférica anti-tontura (offscreen 1×) e Bússola Amadeirada
 *                     com folha flutuante abaixo da Stamina (Bussola.png).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/combat/PotionEffectSystem.ts,
 *               src/core/combat/StaminaSystem.ts,
 *               src/core/entities/Hand.ts,
 *               src/core/entities/Item.ts,
 *               src/core/math/MathUtils.ts,
 *               src/core/settings/GameSettings.ts,
 *               src/presentation/renderer/Camera2D.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { ActivePotionBuff } from '../../core/combat/PotionEffectSystem.ts';
import type { StaminaSystem } from '../../core/combat/StaminaSystem.ts';
import type { Hand } from '../../core/entities/Hand.ts';
import { POTION_HEX, type PotionColor } from '../../core/entities/Item.ts';
import { TAU } from '../../core/math/MathUtils.ts';
import type { CrouchKeyBinding } from '../../core/settings/GameSettings.ts';
import type { Camera2D } from '../renderer/Camera2D.ts';

export class PlayingHud {
  private topHudEl: HTMLDivElement | null = null;
  private staminaDockEl: HTMLDivElement | null = null;
  private bottomSystemUiEl: HTMLDivElement | null = null;
  private statusPillEl: HTMLSpanElement | null = null;
  private controlsHintPillEl: HTMLSpanElement | null = null;
  private staminaShellEl: HTMLDivElement | null = null;
  private staminaFillEl: HTMLDivElement | null = null;
  private potionBuffOrbs: Record<
    PotionColor,
    { root: HTMLDivElement; fill: HTMLDivElement }
  > | null = null;
  private leftHandChipEl: HTMLSpanElement | null = null;
  private rightHandChipEl: HTMLSpanElement | null = null;

  /** Offscreen pré-renderizados 1× (zero alocação / zero gradiente por frame!) */
  private comfortVignetteCanvas: HTMLCanvasElement | null = null;
  private woodenCompassBowlCanvas: HTMLCanvasElement | null = null;
  private compassBobTime = 0;

  public mount(uiLayer: HTMLElement): void {
    this.unmount();

    // 1. HUD Superior (ocultável nas Configurações)
    const hud = document.createElement('div');
    hud.className = 'hud-top-bar';
    hud.innerHTML = `
      <span class="hud-pill" id="hud-locomotion">ANDAR [Shift] · D → · 90° · Idle vivo</span>
      <span class="hud-pill" id="hud-controls-hint">WASD: Mover · Shift: Correr · Espaço/C: Agachar · E: Bolsa · Clique+Q: Dropar · ESC: Menu</span>
    `;
    uiLayer.appendChild(hud);
    this.topHudEl = hud;
    this.statusPillEl = hud.querySelector<HTMLSpanElement>('#hud-locomotion');
    this.controlsHintPillEl = hud.querySelector<HTMLSpanElement>('#hud-controls-hint');

    // 2. Barra Vertical de Stamina + 4 Orbes de Poção pré-criados
    const staminaDock = document.createElement('div');
    staminaDock.className = 'stamina-vertical-dock';
    staminaDock.innerHTML = `
      <div class="stamina-vertical-shell" aria-label="Stamina">
        <div class="stamina-vertical-track">
          <div class="stamina-vertical-fill" id="stamina-fill"></div>
        </div>
      </div>
      <div class="potion-buffs-col" id="potion-buffs-col" aria-label="Efeitos de Poção"></div>
    `;
    uiLayer.appendChild(staminaDock);
    this.staminaDockEl = staminaDock;
    this.staminaShellEl = staminaDock.querySelector<HTMLDivElement>('.stamina-vertical-shell');
    this.staminaFillEl = staminaDock.querySelector<HTMLDivElement>('#stamina-fill');

    const buffsCol = staminaDock.querySelector<HTMLDivElement>('#potion-buffs-col');
    if (buffsCol) {
      const makeOrb = (color: PotionColor): { root: HTMLDivElement; fill: HTMLDivElement } => {
        const root = document.createElement('div');
        root.className = 'potion-buff-orb';
        root.style.display = 'none';
        const fill = document.createElement('div');
        fill.className = 'potion-buff-orb-fill';
        fill.style.background = POTION_HEX[color].fill;
        root.appendChild(fill);
        buffsCol.appendChild(root);
        return { root, fill };
      };
      this.potionBuffOrbs = {
        blue: makeOrb('blue'),
        orange: makeOrb('orange'),
        red: makeOrb('red'),
        green: makeOrb('green'),
      };
    }

    // 3. HUD Inferior das Duas Mãos (ocultável nas Configurações)
    const bottomDock = document.createElement('div');
    bottomDock.className = 'hud-bottom-dock';
    bottomDock.innerHTML = `
      <div class="hands-hud-row">
        <span class="hand-chip" id="chip-left-hand"></span>
        <span class="hand-chip" id="chip-right-hand"></span>
      </div>
    `;
    uiLayer.appendChild(bottomDock);
    this.bottomSystemUiEl = bottomDock;
    this.leftHandChipEl = bottomDock.querySelector<HTMLSpanElement>('#chip-left-hand');
    this.rightHandChipEl = bottomDock.querySelector<HTMLSpanElement>('#chip-right-hand');
  }

  public unmount(): void {
    this.topHudEl?.remove();
    this.staminaDockEl?.remove();
    this.bottomSystemUiEl?.remove();
    this.topHudEl = null;
    this.staminaDockEl = null;
    this.bottomSystemUiEl = null;
    this.statusPillEl = null;
    this.controlsHintPillEl = null;
    this.staminaShellEl = null;
    this.staminaFillEl = null;
    this.potionBuffOrbs = null;
    this.leftHandChipEl = null;
    this.rightHandChipEl = null;
  }

  public update(dt: number): void {
    this.compassBobTime += dt;
  }

  public setSystemUiVisible(visible: boolean): void {
    this.topHudEl?.classList.toggle('system-ui-hidden', !visible);
    this.bottomSystemUiEl?.classList.toggle('system-ui-hidden', !visible);
  }

  public syncControlsHint(crouchKey: CrouchKeyBinding): void {
    if (!this.controlsHintPillEl) return;
    const crouchLabel =
      crouchKey === 'Space' ? 'Espaço' : crouchKey === 'KeyC' ? 'C' : 'Espaço/C';
    this.controlsHintPillEl.textContent =
      `WASD: Mover · Shift: Correr · ${crouchLabel}: Agachar · E: Bolsa · Clique+Q: Dropar · ESC: Menu`;
  }

  public syncStatus(
    statusText: string,
    stamina: StaminaSystem,
    activeBuffs: readonly ActivePotionBuff[],
    leftHand: Hand,
    rightHand: Hand,
  ): void {
    if (this.statusPillEl) {
      this.statusPillEl.textContent = statusText;
    }

    if (this.staminaFillEl) {
      const pct = Math.round(stamina.getRatio() * 100);
      this.staminaFillEl.style.height = `${pct}%`;
      this.staminaFillEl.classList.toggle('exhausted', stamina.exhausted);
      this.staminaFillEl.classList.toggle('low', !stamina.exhausted && pct < 30);
    }

    if (this.staminaShellEl) {
      const isOverloading = stamina.exhausted && stamina.gripOverload > 0.04;
      this.staminaShellEl.classList.toggle('overload', isOverloading);
    }

    if (this.potionBuffOrbs) {
      const buffs = activeBuffs;
      const colors: PotionColor[] = ['blue', 'orange', 'red', 'green'];
      for (let i = 0; i < colors.length; i++) {
        const c = colors[i];
        const orb = this.potionBuffOrbs[c];
        let foundPct = 0;
        for (let j = 0; j < buffs.length; j++) {
          if (buffs[j].color === c) {
            foundPct = Math.round((buffs[j].remaining / buffs[j].duration) * 100);
            break;
          }
        }
        if (foundPct > 0) {
          orb.root.style.display = '';
          orb.fill.style.height = `${foundPct}%`;
        } else {
          orb.root.style.display = 'none';
        }
      }
    }

    if (this.leftHandChipEl) {
      this.leftHandChipEl.textContent = `Mão Esq [Esq]: ${leftHand.equippedItemName} · ${leftHand.getModeLabel()}`;
      let extra = '';
      if (leftHand.motionMode === 'PUNCH') extra = ' thrust';
      else if (leftHand.isActive) extra = ' active';
      this.leftHandChipEl.className = 'hand-chip' + extra;
    }

    if (this.rightHandChipEl) {
      const comboHint =
        rightHand.equippedItem === 'EMPTY' && rightHand.comboReadyGlow > 0.1
          ? '⚡ Combo Pronto!'
          : rightHand.getModeLabel();
      this.rightHandChipEl.textContent = `Mão Dir [Dir]: ${rightHand.equippedItemName} · ${comboHint}`;
      let extra = '';
      if (rightHand.motionMode === 'COMBO_PUNCH' || rightHand.comboReadyGlow > 0.1) extra = ' frenetic';
      else if (rightHand.motionMode === 'THRUST' || rightHand.motionMode === 'PUNCH') extra = ' thrust';
      else if (rightHand.motionMode === 'FRENETIC') extra = ' frenetic';
      else if (rightHand.isActive) extra = ' active';
      this.rightHandChipEl.className = 'hand-chip' + extra;
    }
  }

  /**
   * Renderiza em espaço fixo de tela (fora do Screen Shake):
   * - Vinheta Periférica de Conforto (protocolo anti-tontura durante giro);
   * - Bússola Amadeirada com Folha Flutuante abaixo da Stamina.
   */
  public renderCanvasOverlays(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    camera: Camera2D,
    comfortVignetteEnabled: boolean,
  ): void {
    const rotIntensity = camera.getRotationIntensity();
    if (rotIntensity > 0.01 && comfortVignetteEnabled) {
      ctx.save();
      ctx.globalAlpha = rotIntensity * 0.78;
      ctx.drawImage(this.getComfortVignetteCanvas(), 0, 0, width, height);
      ctx.restore();
    }

    const staminaHalfH = Math.min(240, height * 0.44) * 0.5;
    const compassCy = Math.min(height - 38, Math.max(height * 0.5 + staminaHalfH + 118, height - 54));
    this.drawWoodenLeafCompass(ctx, 48, compassCy, camera.yaw);
  }

  private getComfortVignetteCanvas(): HTMLCanvasElement {
    if (this.comfortVignetteCanvas) {
      return this.comfortVignetteCanvas;
    }
    const off = document.createElement('canvas');
    off.width = 256;
    off.height = 256;
    const g = off.getContext('2d');
    if (g) {
      const grad = g.createRadialGradient(128, 128, 58, 128, 128, 148);
      grad.addColorStop(0, 'rgba(14, 22, 14, 0)');
      grad.addColorStop(0.55, 'rgba(14, 22, 14, 0.06)');
      grad.addColorStop(0.84, 'rgba(14, 22, 14, 0.30)');
      grad.addColorStop(1, 'rgba(14, 22, 14, 0.62)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 256);
    }
    this.comfortVignetteCanvas = off;
    return off;
  }

  private getWoodenCompassBowlCanvas(): HTMLCanvasElement {
    if (this.woodenCompassBowlCanvas) {
      return this.woodenCompassBowlCanvas;
    }
    const off = document.createElement('canvas');
    off.width = 160;
    off.height = 114;
    const g = off.getContext('2d');
    if (g) {
      const cx = 80;
      const topCy = 39;
      const botCy = 74;
      const rx = 68;
      const ry = 28;

      g.fillStyle = 'rgba(18, 28, 16, 0.32)';
      g.beginPath();
      g.ellipse(cx, botCy + 7, rx + 2, ry * 0.92, 0, 0, TAU);
      g.fill();

      g.fillStyle = '#946244';
      g.strokeStyle = '#4e311f';
      g.lineWidth = 2.6;
      g.beginPath();
      g.moveTo(cx - rx, topCy);
      g.lineTo(cx - rx, botCy);
      g.ellipse(cx, botCy, rx, ry, 0, Math.PI, 0, true);
      g.lineTo(cx + rx, topCy);
      g.closePath();
      g.fill();
      g.stroke();

      g.strokeStyle = '#5a3925';
      g.lineWidth = 1.9;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(cx - 56, topCy + 16);
      g.quadraticCurveTo(cx - 48, topCy + 34, cx - 52, botCy + 5);
      g.stroke();
      g.beginPath();
      g.arc(cx - 59, topCy + 38, 4.5, 0.4, Math.PI * 1.75);
      g.stroke();
      g.beginPath();
      g.moveTo(cx - 26, topCy + 28);
      g.quadraticCurveTo(cx - 29, topCy + 42, cx - 22, botCy + 14);
      g.stroke();
      g.beginPath();
      g.arc(cx + 2, botCy + 12, 6.5, -Math.PI * 0.85, Math.PI * 0.72);
      g.stroke();
      g.beginPath();
      g.arc(cx + 2, botCy + 12, 2.8, 0, Math.PI * 1.4);
      g.stroke();
      g.beginPath();
      g.moveTo(cx + 24, topCy + 26);
      g.quadraticCurveTo(cx + 28, topCy + 44, cx + 25, botCy + 14);
      g.stroke();
      g.beginPath();
      g.moveTo(cx + 48, topCy + 19);
      g.quadraticCurveTo(cx + 55, topCy + 36, cx + 49, botCy + 4);
      g.stroke();

      g.fillStyle = '#aa7453';
      g.strokeStyle = '#4e311f';
      g.lineWidth = 2.6;
      g.beginPath();
      g.ellipse(cx, topCy, rx, ry, 0, 0, TAU);
      g.fill();
      g.stroke();

      g.strokeStyle = '#5a3925';
      g.lineWidth = 1.6;
      g.beginPath();
      g.arc(cx, topCy, rx - 5, -Math.PI * 0.86, -Math.PI * 0.74);
      g.stroke();
      g.beginPath();
      g.arc(cx, topCy, rx - 5, -Math.PI * 0.24, -Math.PI * 0.14);
      g.stroke();

      const waterRx = rx - 10;
      const waterRy = ry - 6;
      g.fillStyle = '#2d3799';
      g.strokeStyle = '#4e311f';
      g.lineWidth = 2.1;
      g.beginPath();
      g.ellipse(cx, topCy, waterRx, waterRy, 0, 0, TAU);
      g.fill();
      g.stroke();

      g.strokeStyle = 'rgba(130, 168, 255, 0.24)';
      g.lineWidth = 2.2;
      g.beginPath();
      g.ellipse(cx - 4, topCy - 2, waterRx * 0.78, waterRy * 0.72, 0, Math.PI * 1.05, Math.PI * 1.65);
      g.stroke();
    }
    this.woodenCompassBowlCanvas = off;
    return off;
  }

  private drawWoodenLeafCompass(
    ctx: CanvasRenderingContext2D,
    cx: number,
    cy: number,
    cameraYaw: number,
  ): void {
    const bowl = this.getWoodenCompassBowlCanvas();
    const drawW = 76;
    const drawH = 54;

    ctx.save();
    ctx.drawImage(bowl, cx - drawW * 0.5, cy - drawH * 0.5, drawW, drawH);

    const waterCenterY = cy - 8.5 + Math.sin(this.compassBobTime * 2.1) * 0.75;
    const microSway = Math.sin(this.compassBobTime * 1.7) * 0.04;

    ctx.translate(cx, waterCenterY);
    ctx.scale(1, 0.56);
    ctx.rotate(-cameraYaw + microSway);

    ctx.fillStyle = 'rgba(10, 14, 52, 0.35)';
    ctx.beginPath();
    ctx.moveTo(0, -16);
    ctx.quadraticCurveTo(10, -2, 7.5, 6);
    ctx.quadraticCurveTo(3.5, 11.5, 0, 13);
    ctx.quadraticCurveTo(-3.5, 11.5, -7.5, 6);
    ctx.quadraticCurveTo(-10, -2, 0, -16);
    ctx.fill();

    ctx.strokeStyle = '#1fb84b';
    ctx.lineWidth = 2.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 11);
    ctx.lineTo(0, 17);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(0, -17);
    ctx.quadraticCurveTo(10.5, -2.5, 8, 5.5);
    ctx.quadraticCurveTo(4, 11, 0, 12.5);
    ctx.quadraticCurveTo(-4, 11, -8, 5.5);
    ctx.quadraticCurveTo(-10.5, -2.5, 0, -17);
    ctx.closePath();
    ctx.fillStyle = '#24c855';
    ctx.fill();
    ctx.strokeStyle = '#7bf527';
    ctx.lineWidth = 1.9;
    ctx.stroke();

    ctx.strokeStyle = '#178739';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -13);
    ctx.lineTo(0, 11.5);
    ctx.moveTo(0, -3);
    ctx.lineTo(4.8, -6.5);
    ctx.moveTo(0, -3);
    ctx.lineTo(-4.8, -6.5);
    ctx.moveTo(0, 4);
    ctx.lineTo(5.8, 0.5);
    ctx.moveTo(0, 4);
    ctx.lineTo(-5.8, 0.5);
    ctx.stroke();

    ctx.restore();
  }
}
