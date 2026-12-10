/**
 * ============================================================================
 * ARQUIVO: src/core/world/AmbientWildlifeSystem.ts
 * CAMADA: core/world (Simulação Pura — Fauna Ambiente em Object Pool O(1))
 * RESPONSABILIDADE: Gerenciar a vida selvagem automatizada do cenário sem
 *                   criar entidades pesadas no mapa inteiro:
 *                   1. Borboletas (4 cores: azul, vermelha, branca, laranja):
 *                      ficam pousadas estáticas no chão durante o dia e fogem
 *                      voando para longe da vista quando o jogador passa perto!
 *                   2. Pássaros (4 cores: marrom, amarelo, verde, azul):
 *                      ficam estáticos no chão (bicando raramente) e decolam
 *                      em fuga para fora da tela quando o jogador se aproxima!
 *                   3. Vagalumes (Noite):
 *                      não fogem; flutuam devagar numa nuvem bem espalhada com
 *                      suas luzes piscando bem devagar (custo O(1) super leve!).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/math/MathUtils.ts,
 *               src/core/world/WorldMap.ts
 * - Usado por: PlayingScreen.ts, AmbientWildlifeRenderer.ts
 * ============================================================================
 */

import { clamp, TAU } from '../math/MathUtils.ts';
import type { WorldMap } from './WorldMap.ts';

export type ButterflyColor = 'blue' | 'red' | 'white' | 'orange';
export type BirdColor = 'brown' | 'yellow' | 'green' | 'blue';

export interface AmbientButterfly {
  active: boolean;
  x: number;
  y: number;
  /** Altura acima do solo (0 = pousada no chão) */
  z: number;
  vx: number;
  vy: number;
  vz: number;
  facingAngle: number;
  color: ButterflyColor;
  state: 'PERCHED' | 'FLEEING';
  wingPhase: number;
  /** Temporizador de espera entre leves aberturas de asa enquanto pousada */
  idleTwitchTimer: number;
  fleeTime: number;
  scale: number;
}

export interface AmbientBird {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  facingDir: 1 | -1;
  color: BirdColor;
  state: 'PERCHED' | 'FLEEING';
  wingPhase: number;
  /** Tempo de pequena bicada/pausa estática no chão */
  peckTimer: number;
  isPecking: boolean;
  fleeTime: number;
  scale: number;
}

export interface AmbientFirefly {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  driftPhase: number;
  blinkPhase: number;
  blinkSpeed: number;
  /** Brilho atual [0..1] (pisca bem devagar e fica apagado na maior parte do tempo!) */
  glow: number;
}

const BUTTERFLY_POOL_SIZE = 12;
const BIRD_POOL_SIZE = 7;
const FIREFLY_POOL_SIZE = 28;

const BUTTERFLY_COLORS: readonly ButterflyColor[] = ['blue', 'red', 'white', 'orange'];
const BIRD_COLORS: readonly BirdColor[] = ['brown', 'yellow', 'green', 'blue'];

export class AmbientWildlifeSystem {
  public readonly butterflies: AmbientButterfly[] = [];
  public readonly birds: AmbientBird[] = [];
  public readonly fireflies: AmbientFirefly[] = [];

  private butterflySpawnCd = 0.2;
  private birdSpawnCd = 0.4;
  private initializedFireflies = false;

  constructor() {
    for (let i = 0; i < BUTTERFLY_POOL_SIZE; i++) {
      this.butterflies.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        facingAngle: 0,
        color: BUTTERFLY_COLORS[i % BUTTERFLY_COLORS.length],
        state: 'PERCHED',
        wingPhase: Math.random() * TAU,
        idleTwitchTimer: 1 + Math.random() * 3,
        fleeTime: 0,
        scale: 0.9 + Math.random() * 0.25,
      });
    }

    for (let i = 0; i < BIRD_POOL_SIZE; i++) {
      this.birds.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        facingDir: i % 2 === 0 ? 1 : -1,
        color: BIRD_COLORS[i % BIRD_COLORS.length],
        state: 'PERCHED',
        wingPhase: Math.random() * TAU,
        peckTimer: 1.5 + Math.random() * 4.5,
        isPecking: false,
        fleeTime: 0,
        scale: 0.92 + Math.random() * 0.2,
      });
    }

    for (let i = 0; i < FIREFLY_POOL_SIZE; i++) {
      this.fireflies.push({
        active: false,
        x: 0,
        y: 0,
        z: 14 + Math.random() * 30,
        vx: 0,
        vy: 0,
        driftPhase: Math.random() * TAU,
        blinkPhase: Math.random() * TAU,
        blinkSpeed: 0.42 + Math.random() * 0.45, // pisca bem devagar!
        glow: 0,
      });
    }
  }

  /**
   * Atualiza toda a fauna ambiente apenas dentro da bolha ao redor da câmera.
   */
  public update(
    dt: number,
    world: WorldMap,
    camX: number,
    camY: number,
    viewWorldHalfW: number,
    viewWorldHalfH: number,
    playerX: number,
    playerY: number,
    nightFactor: number,
  ): void {
    const cullHalfW = viewWorldHalfW + 170;
    const cullHalfH = viewWorldHalfH + 170;
    const isDaytime = nightFactor < 0.62;

    // ------------------------------------------------------------------------
    // 1. BORBOLETAS (Dia: pousadas estáticas no chão -> fogem quando o player se aproxima!)
    // ------------------------------------------------------------------------
    this.butterflySpawnCd -= dt;
    if (isDaytime && this.butterflySpawnCd <= 0) {
      this.trySpawnButterfly(world, camX, camY, viewWorldHalfW, viewWorldHalfH, playerX, playerY);
      this.butterflySpawnCd = 0.65 + Math.random() * 0.9;
    }

    const bfScareDist2 = 96 * 96;
    for (let i = 0; i < BUTTERFLY_POOL_SIZE; i++) {
      const b = this.butterflies[i];
      if (!b.active) continue;

      // Recicla imediatamente quem ficou longe da visão da câmera
      if (Math.abs(b.x - camX) > cullHalfW || Math.abs(b.y - camY) > cullHalfH) {
        b.active = false;
        continue;
      }

      if (b.state === 'PERCHED') {
        const dx = b.x - playerX;
        const dy = b.y - playerY;
        // Se anoitecer ou jogador chegar perto, levanta voo e vai embora!
        if (!isDaytime || dx * dx + dy * dy < bfScareDist2) {
          this.triggerButterflyFlee(b, dx, dy);
        } else {
          // Estática no chão quase todo o tempo; apenas um leve abrir de asas esporádico
          b.idleTwitchTimer -= dt;
          if (b.idleTwitchTimer <= 0) {
            b.wingPhase += dt * 4.5;
            if (b.idleTwitchTimer <= -0.55) {
              b.idleTwitchTimer = 2.2 + Math.random() * 4.2;
            }
          }
        }
      } else {
        b.fleeTime += dt;
        b.wingPhase += dt * 21.0;
        // Trajetória ondulada leve (como levada pelo vento) para longe da vista!
        const flutter = Math.sin(b.fleeTime * 6.5 + i) * 32;
        const perpX = -b.vy;
        const perpY = b.vx;
        const spd = Math.hypot(b.vx, b.vy) || 1;
        b.x += (b.vx + (perpX / spd) * flutter) * dt;
        b.y += (b.vy + (perpY / spd) * flutter) * dt;
        b.z = Math.min(72, b.z + b.vz * dt);
        b.facingAngle = Math.atan2(b.vy, b.vx);
      }
    }

    // ------------------------------------------------------------------------
    // 2. PÁSSAROS (Dia: estáticos no chão -> levantam voo rápido p/ longe ao susto!)
    // ------------------------------------------------------------------------
    this.birdSpawnCd -= dt;
    if (isDaytime && this.birdSpawnCd <= 0) {
      this.trySpawnBird(world, camX, camY, viewWorldHalfW, viewWorldHalfH, playerX, playerY);
      this.birdSpawnCd = 1.1 + Math.random() * 1.4;
    }

    const birdScareDist2 = 132 * 132;
    for (let i = 0; i < BIRD_POOL_SIZE; i++) {
      const p = this.birds[i];
      if (!p.active) continue;

      if (Math.abs(p.x - camX) > cullHalfW + 80 || Math.abs(p.y - camY) > cullHalfH + 80) {
        p.active = false;
        continue;
      }

      if (p.state === 'PERCHED') {
        const dx = p.x - playerX;
        const dy = p.y - playerY;
        if (!isDaytime || dx * dx + dy * dy < birdScareDist2) {
          this.triggerBirdFlee(p, dx, dy);
        } else {
          // Estático no chão na maior parte do tempo, com rara bicadinha rápida
          p.peckTimer -= dt;
          if (p.peckTimer <= 0) {
            p.isPecking = !p.isPecking;
            p.peckTimer = p.isPecking ? 0.22 : 2.8 + Math.random() * 5.0;
          }
        }
      } else {
        p.fleeTime += dt;
        p.wingPhase += dt * 18.0;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z = Math.min(130, p.z + p.vz * dt);
        p.vx *= 1 + 0.35 * dt;
        p.vy *= 1 + 0.35 * dt;
        p.facingDir = p.vx >= 0 ? 1 : -1;
      }
    }

    // ------------------------------------------------------------------------
    // 3. VAGALUMES (Noite: nuvem bem espalhada, não fogem, piscam bem devagar!)
    // ------------------------------------------------------------------------
    if (nightFactor > 0.25) {
      const spreadX = viewWorldHalfW + 90;
      const spreadY = viewWorldHalfH + 90;

      if (!this.initializedFireflies) {
        for (let i = 0; i < FIREFLY_POOL_SIZE; i++) {
          const f = this.fireflies[i];
          f.active = true;
          f.x = camX + (Math.random() * 2 - 1) * spreadX;
          f.y = camY + (Math.random() * 2 - 1) * spreadY;
          f.z = 12 + Math.random() * 34;
          f.glow = 0;
        }
        this.initializedFireflies = true;
      }

      for (let i = 0; i < FIREFLY_POOL_SIZE; i++) {
        const f = this.fireflies[i];
        f.active = true;
        f.driftPhase += dt * (0.45 + (i % 5) * 0.08);
        f.vx = Math.cos(f.driftPhase) * 10 + Math.sin(f.driftPhase * 0.6 + i) * 6;
        f.vy = Math.sin(f.driftPhase * 0.85) * 8;
        f.x += f.vx * dt;
        f.y += f.vy * dt;

        // Mantém a nuvem espalhada ao redor da câmera (wrap suave quando sai da tela)
        if (f.x < camX - spreadX) f.x += spreadX * 2;
        else if (f.x > camX + spreadX) f.x -= spreadX * 2;
        if (f.y < camY - spreadY) f.y += spreadY * 2;
        else if (f.y > camY + spreadY) f.y -= spreadY * 2;

        // Pisca bem devagar e passa a maior parte do ciclo quase apagado!
        f.blinkPhase += dt * f.blinkSpeed;
        const s = Math.sin(f.blinkPhase);
        const pulse = s > 0.35 ? Math.pow((s - 0.35) / 0.65, 1.8) : 0;
        const nightVisibility = clamp((nightFactor - 0.25) / 0.55, 0, 1);
        f.glow = pulse * nightVisibility;
      }
    } else if (this.initializedFireflies) {
      for (let i = 0; i < FIREFLY_POOL_SIZE; i++) {
        this.fireflies[i].active = false;
        this.fireflies[i].glow = 0;
      }
      this.initializedFireflies = false;
    }
  }

  /** Ferramenta do Modo Desenvolvedor: popula imediatamente borboletas e pássaros visíveis */
  public debugSpawnNearby(
    world: WorldMap,
    camX: number,
    camY: number,
    viewWorldHalfW: number,
    viewWorldHalfH: number,
    playerX: number,
    playerY: number,
  ): void {
    for (let i = 0; i < 6; i++) {
      this.trySpawnButterfly(world, camX, camY, viewWorldHalfW, viewWorldHalfH, playerX, playerY);
    }
    for (let i = 0; i < 4; i++) {
      this.trySpawnBird(world, camX, camY, viewWorldHalfW, viewWorldHalfH, playerX, playerY);
    }
  }

  /** Ferramenta do Modo Desenvolvedor: espanta todas as borboletas e pássaros pousados */
  public debugScareAll(playerX: number, playerY: number): void {
    for (let i = 0; i < BUTTERFLY_POOL_SIZE; i++) {
      const b = this.butterflies[i];
      if (b.active && b.state === 'PERCHED') {
        this.triggerButterflyFlee(b, b.x - playerX, b.y - playerY);
      }
    }
    for (let i = 0; i < BIRD_POOL_SIZE; i++) {
      const p = this.birds[i];
      if (p.active && p.state === 'PERCHED') {
        this.triggerBirdFlee(p, p.x - playerX, p.y - playerY);
      }
    }
  }

  private triggerButterflyFlee(b: AmbientButterfly, dx: number, dy: number): void {
    const len = Math.hypot(dx, dy) || 1;
    const baseAng = Math.atan2(dy / len, dx / len) + (Math.random() - 0.5) * 0.7;
    const speed = 135 + Math.random() * 55;
    b.state = 'FLEEING';
    b.vx = Math.cos(baseAng) * speed;
    b.vy = Math.sin(baseAng) * speed;
    b.vz = 26 + Math.random() * 18;
    b.fleeTime = 0;
  }

  private triggerBirdFlee(p: AmbientBird, dx: number, dy: number): void {
    const len = Math.hypot(dx, dy) || 1;
    const baseAng = Math.atan2(dy / len, dx / len) + (Math.random() - 0.5) * 0.55;
    const speed = 185 + Math.random() * 65;
    p.state = 'FLEEING';
    p.vx = Math.cos(baseAng) * speed;
    p.vy = Math.sin(baseAng) * speed;
    p.vz = 48 + Math.random() * 24;
    p.fleeTime = 0;
    p.isPecking = false;
  }

  private trySpawnButterfly(
    world: WorldMap,
    camX: number,
    camY: number,
    viewHalfW: number,
    viewHalfH: number,
    playerX: number,
    playerY: number,
  ): void {
    let slot: AmbientButterfly | null = null;
    for (let i = 0; i < BUTTERFLY_POOL_SIZE; i++) {
      if (!this.butterflies[i].active) {
        slot = this.butterflies[i];
        break;
      }
    }
    if (!slot) return;

    // Tenta escolher um ponto em terra firme (fora dos lagos) longe o suficiente do jogador
    for (let attempt = 0; attempt < 5; attempt++) {
      const sx = camX + (Math.random() * 2 - 1) * (viewHalfW * 0.92);
      const sy = camY + (Math.random() * 2 - 1) * (viewHalfH * 0.92);
      if (Math.hypot(sx - playerX, sy - playerY) < 115) continue;
      if (world.isPointInLake(sx, sy, 14)) continue;

      slot.active = true;
      slot.x = sx;
      slot.y = sy;
      slot.z = 0;
      slot.vx = 0;
      slot.vy = 0;
      slot.vz = 0;
      slot.facingAngle = Math.random() * TAU;
      slot.color = BUTTERFLY_COLORS[Math.floor(Math.random() * BUTTERFLY_COLORS.length)];
      slot.state = 'PERCHED';
      slot.wingPhase = 0;
      slot.idleTwitchTimer = 2 + Math.random() * 4;
      slot.fleeTime = 0;
      return;
    }
  }

  private trySpawnBird(
    world: WorldMap,
    camX: number,
    camY: number,
    viewHalfW: number,
    viewHalfH: number,
    playerX: number,
    playerY: number,
  ): void {
    let slot: AmbientBird | null = null;
    for (let i = 0; i < BIRD_POOL_SIZE; i++) {
      if (!this.birds[i].active) {
        slot = this.birds[i];
        break;
      }
    }
    if (!slot) return;

    for (let attempt = 0; attempt < 5; attempt++) {
      const sx = camX + (Math.random() * 2 - 1) * (viewHalfW * 0.95);
      const sy = camY + (Math.random() * 2 - 1) * (viewHalfH * 0.95);
      if (Math.hypot(sx - playerX, sy - playerY) < 155) continue;
      if (world.isPointInLake(sx, sy, 18)) continue;

      slot.active = true;
      slot.x = sx;
      slot.y = sy;
      slot.z = 0;
      slot.vx = 0;
      slot.vy = 0;
      slot.vz = 0;
      slot.facingDir = Math.random() < 0.5 ? 1 : -1;
      slot.color = BIRD_COLORS[Math.floor(Math.random() * BIRD_COLORS.length)];
      slot.state = 'PERCHED';
      slot.wingPhase = 0;
      slot.peckTimer = 1.5 + Math.random() * 4.0;
      slot.isPecking = false;
      slot.fleeTime = 0;
      return;
    }
  }
}
