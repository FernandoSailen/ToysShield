/**
 * ============================================================================
 * ARQUIVO: src/presentation/renderer/CameraControlSystem.ts
 * CAMADA: presentation/renderer (Controle da Câmera Orbital 2.5D)
 * RESPONSABILIDADE: Traduzir inputs de scroll, botão do meio e predominância
 *                   do escudo (SHIELD_AUTO com trava de disparo único) em
 *                   comandos limpos para a Camera2D, respeitando o modo IHC.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Hand.ts,
 *               src/core/math/MathUtils.ts,
 *               src/core/settings/GameSettings.ts,
 *               src/infrastructure/input/InputManager.ts,
 *               src/presentation/renderer/Camera2D.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { Hand } from '../../core/entities/Hand.ts';
import { DEG } from '../../core/math/MathUtils.ts';
import type { GameSettingsData } from '../../core/settings/GameSettings.ts';
import type { InputManager } from '../../infrastructure/input/InputManager.ts';
import type { Camera2D } from './Camera2D.ts';

export class CameraControlSystem {
  private shieldAutoHoldTimer = 0;
  private shieldAutoLastSign = 0;
  private shieldAutoLocked = false;
  private shieldAutoLockMouseX = 0;
  private shieldAutoLockMouseY = 0;

  public reset(): void {
    this.shieldAutoHoldTimer = 0;
    this.shieldAutoLastSign = 0;
    this.shieldAutoLocked = false;
  }

  public update(
    dt: number,
    isPlayingActive: boolean,
    settingsSnap: Readonly<GameSettingsData>,
    input: InputManager,
    camera: Camera2D,
    leftHand: Hand,
    rightHand: Hand,
  ): void {
    const wheelSteps = input.consumeWheelSteps();
    const middleClick = input.consumeMiddleClick();

    if (settingsSnap.cameraRotationMode === 'OFF') {
      // Acessibilidade IHC: trava suavemente no Norte (0°), zero rotação de tela!
      camera.resetYaw();
      this.reset();
      return;
    }

    if (!isPlayingActive) {
      return;
    }

    if (wheelSteps !== 0) {
      camera.rotateTargetBy(wheelSteps * settingsSnap.cameraRotationStepDeg * DEG);
      this.shieldAutoHoldTimer = 0;
    }

    if (middleClick) {
      camera.resetYaw();
      this.shieldAutoHoldTimer = 0;
    }

    if (settingsSnap.cameraRotationMode !== 'SHIELD_AUTO') {
      this.shieldAutoLocked = false;
      return;
    }

    // Predominância do Escudo: dispara APENAS UMA VEZ enquanto o mouse ficar parado
    // naquele ponto — só libera nova rotação quando solta o escudo ou move > 38px!
    const activeShield =
      leftHand.equippedItem === 'SHIELD' && leftHand.isActive
        ? leftHand
        : rightHand.equippedItem === 'SHIELD' && rightHand.isActive
          ? rightHand
          : null;

    if (!activeShield) {
      this.reset();
      return;
    }

    const curMouseX = input.mouseScreenPos.x;
    const curMouseY = input.mouseScreenPos.y;
    const sinA = Math.sin(activeShield.itemAngle);

    if (this.shieldAutoLocked) {
      const movedDist = Math.hypot(
        curMouseX - this.shieldAutoLockMouseX,
        curMouseY - this.shieldAutoLockMouseY,
      );
      if (movedDist > 38 || Math.abs(sinA) < 0.55) {
        this.shieldAutoLocked = false;
        this.shieldAutoHoldTimer = 0;
        this.shieldAutoLastSign = 0;
      }
      return;
    }

    if (Math.abs(sinA) > 0.72) {
      const verticalSign = sinA < 0 ? -1 : 1;
      if (verticalSign === this.shieldAutoLastSign) {
        this.shieldAutoHoldTimer += dt;
        if (this.shieldAutoHoldTimer >= 0.45) {
          camera.rotateTargetBy(verticalSign * 90 * DEG);
          this.shieldAutoLocked = true;
          this.shieldAutoLockMouseX = curMouseX;
          this.shieldAutoLockMouseY = curMouseY;
          this.shieldAutoHoldTimer = 0;
        }
      } else {
        this.shieldAutoLastSign = verticalSign;
        this.shieldAutoHoldTimer = 0;
      }
    } else {
      this.shieldAutoHoldTimer = 0;
      this.shieldAutoLastSign = 0;
    }
  }
}
