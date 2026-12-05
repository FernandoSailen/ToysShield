/**
 * ============================================================================
 * ARQUIVO: src/core/math/MathUtils.ts
 * CAMADA: core/math (Simulação Pura — Matemática Base)
 * RESPONSABILIDADE: Fornecer utilitários matemáticos puros (clamp, lerp,
 *                   smoothstep, resto positivo e menor arco angular 360°)
 *                   compartilhados pela simulação e pela biomecânica.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: (nenhuma — base matemática pura)
 * - Usado por: Player.ts, Camera2D.ts, StickmanBiomechanics.ts, WorldMap.ts
 * ============================================================================
 */

/** Volta completa em radianos (2π) */
export const TAU = Math.PI * 2;

/** Fator de conversão de graus para radianos */
export const DEG = Math.PI / 180;

/**
 * Limita um número x ao intervalo fechado [min, max].
 */
export function clamp(x: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, x));
}

/**
 * Interpolação linear entre a e b conforme fator t (0..1).
 */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Curva Smoothstep C¹ (mesma função sm() validada nos protótipos de corrida):
 * começa e termina com derivada zero, evitando trancos bruscos em transições.
 */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 === edge0) {
    return x < edge0 ? 0 : 1;
  }
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Resto positivo seguro (sempre retorna valor em [0, mod), mesmo para x < 0).
 */
export function positiveMod(x: number, mod: number): number {
  return ((x % mod) + mod) % mod;
}

/**
 * Retorna a menor diferença angular assinada (em radianos no intervalo [-π, +π])
 * para girar de `from` até `to`.
 * - Resultado positivo: girar no sentido horário (ex: W 0° -> D 90°).
 * - Resultado negativo: girar no sentido anti-horário (ex: W 0° -> A 270°).
 */
export function shortestAngleDelta(from: number, to: number): number {
  const diff = positiveMod(to - from + Math.PI, TAU) - Math.PI;
  return diff;
}
