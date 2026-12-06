/**
 * ============================================================================
 * ARQUIVO: src/core/math/Vector2.ts
 * CAMADA: core/math (Simulação Pura — Matemática Vetorial 2D)
 * RESPONSABILIDADE: Representar posições, direções e velocidades no plano 2D,
 *                   incluindo a normalização obrigatória do movimento WASD
 *                   para que diagonais tenham exatamente a mesma velocidade
 *                   que linhas retas.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: (nenhuma — base matemática pura)
 * - Usado por: InputManager.ts, Player.ts, WorldMap.ts, Camera2D.ts
 * ============================================================================
 */

export class Vector2 {
  public x: number;
  public y: number;

  constructor(x = 0, y = 0) {
    this.x = x;
    this.y = y;
  }

  public clone(): Vector2 {
    return new Vector2(this.x, this.y);
  }

  public set(x: number, y: number): this {
    this.x = x;
    this.y = y;
    return this;
  }

  /**
   * Comprimento (magnitude) euclidiano do vetor: sqrt(x² + y²).
   */
  public length(): number {
    return Math.hypot(this.x, this.y);
  }

  /**
   * Retorna um novo vetor na mesma direção, porém com comprimento exato 1.
   *
   * POR QUE ISSO É OBRIGATÓRIO NO WASD:
   * Ao segurar W + D ao mesmo tempo, o vetor bruto é (1, -1), cujo comprimento
   * é sqrt(1² + 1²) = 1.4142 (~41% mais rápido que andar reto!).
   * Dividindo pelo comprimento, transformamos (1, -1) em (0.7071, -0.7071),
   * garantindo velocidade idêntica em retas e diagonais.
   */
  public normalized(): Vector2 {
    const len = this.length();
    if (len < 1e-6) {
      return new Vector2(0, 0);
    }
    return new Vector2(this.x / len, this.y / len);
  }

  public scale(scalar: number): Vector2 {
    return new Vector2(this.x * scalar, this.y * scalar);
  }

  /**
   * Normaliza o vetor IN-PLACE (zero alocação de memória em loops de 60+ FPS!).
   */
  public normalizeInPlace(): this {
    const len = Math.hypot(this.x, this.y);
    if (len < 1e-6) {
      this.x = 0;
      this.y = 0;
      return this;
    }
    this.x /= len;
    this.y /= len;
    return this;
  }

  /**
   * Escala o vetor IN-PLACE (zero alocação de memória em loops de 60+ FPS!).
   */
  public scaleInPlace(scalar: number): this {
    this.x *= scalar;
    this.y *= scalar;
    return this;
  }

  public add(other: Vector2): Vector2 {
    return new Vector2(this.x + other.x, this.y + other.y);
  }

  public distanceTo(other: Vector2): number {
    return Math.hypot(this.x - other.x, this.y - other.y);
  }
}
