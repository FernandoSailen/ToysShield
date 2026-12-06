/**
 * ============================================================================
 * ARQUIVO: src/core/world/DroppedItem.ts
 * CAMADA: core/world (Simulação Pura — Item Dropado no Chão)
 * RESPONSABILIDADE: Simular um item solto fisicamente no campo após o drop
 *                   com a tecla "Q", com pequeno salto parabólico e quique
 *                   suave sobre a grama antes de repousar pronto para coleta.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Item.ts, src/core/world/WorldMap.ts
 * - Usado por: WorldRenderer.ts, PlayingScreen.ts
 * ============================================================================
 */

import type { GameItem } from '../entities/Item.ts';
import { Vector2 } from '../math/Vector2.ts';
import type { WorldMap } from './WorldMap.ts';

export class DroppedItem {
  public item: GameItem;
  public readonly position: Vector2;
  /** True enquanto este slot do Object Pool estiver ativo no chão do mundo */
  public active = true;
  /** Altura acima do chão (para arco parabólico e quique ao dropar com Q) */
  public z = 22;

  private vx: number;
  private vy: number;
  private vz = 135;
  public rotationDeg: number;
  public age = 0;

  constructor(item: GameItem, x: number, y: number, throwDirX: number, throwDirY: number) {
    this.item = item;
    this.position = new Vector2(x, y);
    const speed = 95 + Math.random() * 35;
    this.vx = throwDirX * speed;
    this.vy = throwDirY * speed;
    this.rotationDeg = (Math.random() - 0.5) * 44;
  }

  /**
   * Reutiliza esta instância no Object Pool sem alocar novos objetos/Vector2!
   */
  public reset(
    item: GameItem,
    x: number,
    y: number,
    throwDirX: number,
    throwDirY: number,
  ): void {
    this.item = item;
    this.active = true;
    this.position.set(x, y);
    this.z = 22;
    this.vz = 135;
    const speed = 95 + Math.random() * 35;
    this.vx = throwDirX * speed;
    this.vy = throwDirY * speed;
    this.rotationDeg = (Math.random() - 0.5) * 44;
    this.age = 0;
  }

  public update(dt: number, world: WorldMap): void {
    this.age += dt;

    if (this.z > 0 || Math.abs(this.vz) > 1 || Math.hypot(this.vx, this.vy) > 4) {
      this.position.x += this.vx * dt;
      this.position.y += this.vy * dt;
      world.clampPosition(this.position);

      this.vz -= 620 * dt;
      this.z += this.vz * dt;

      if (this.z <= 0) {
        this.z = 0;
        if (Math.abs(this.vz) > 42) {
          // Pequeno quique elástico ao bater na grama
          this.vz = -this.vz * 0.36;
          this.vx *= 0.52;
          this.vy *= 0.52;
        } else {
          this.vz = 0;
          this.vx *= Math.exp(-10 * dt);
          this.vy *= Math.exp(-10 * dt);
        }
      }
    }
  }
}
