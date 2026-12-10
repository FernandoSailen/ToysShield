/**
 * ============================================================================
 * ARQUIVO: src/core/world/AmbientWildlifeSystem.ts
 * CAMADA: core/world (Simulação Pura — Fauna Ambiente Sutil em Object Pool O(1))
 * RESPONSABILIDADE: Gerenciar borboletas, pássaros e vagalumes de forma natural
 *                   e espaçada (sem exagero e SEM brotar do nada na tela!):
 *                   1. Borboletas (máx 4) e Pássaros (máx 3):
 *                      SEMPRE nascem FORA da área visível da câmera (no anel
 *                      externo) e entram voando suavemente até pousar ou já
 *                      aguardam pousados fora da vista para você encontrar ao
 *                      caminhar. Quando o jogador se aproxima, levantam voo e
 *                      fogem para longe da tela!
 *                   2. Vagalumes (Noite, máx 20):
 *                      Nuvem espalhada que não foge, piscando bem devagar.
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
  z: number;
  vx: number;
  vy: number;
  vz: number;
  landX: number;
  landY: number;
  facingAngle: number;
  color: ButterflyColor;
  state: 'ENTERING' | 'PERCHED' | 'FLEEING';
  wingPhase: number;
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
  landX: number;
  landY: number;
  facingDir: 1 | -1;
  color: BirdColor;
  state: 'ENTERING' | 'PERCHED' | 'FLEEING';
  wingPhase: number;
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
  glow: number;
}

/** Fauna rara e natural (sem poluir a tela!) */
const BUTTERFLY_POOL_SIZE = 4;
const BIRD_POOL_SIZE = 3;
const FIREFLY_POOL_SIZE = 20;

const BUTTERFLY_COLORS: readonly ButterflyColor[] = ['blue', 'red', 'white', 'orange'];
const BIRD_COLORS: readonly BirdColor[] = ['brown', 'yellow', 'green', 'blue'];

export class AmbientWildlifeSystem {
  public readonly butterflies: AmbientButterfly[] = [];
  public readonly birds: AmbientBird[] = [];
  public readonly fireflies: AmbientFirefly[] = [];

  private butterflySpawnCd = 2.5;
  private birdSpawnCd = 4.0;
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
        landX: 0,
        landY: 0,
        facingAngle: 0,
        color: BUTTERFLY_COLORS[i % BUTTERFLY_COLORS.length],
        state: 'PERCHED',
        wingPhase: Math.random() * TAU,
        idleTwitchTimer: 2 + Math.random() * 4,
        fleeTime: 0,
        scale: 0.9 + Math.random() * 0.22,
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
        landX: 0,
        landY: 0,
        facingDir: i % 2 === 0 ? 1 : -1,
        color: BIRD_COLORS[i % BIRD_COLORS.length],
        state: 'PERCHED',
        wingPhase: Math.random() * TAU,
        peckTimer: 2.0 + Math.random() * 5.0,
        isPecking: false,
        fleeTime: 0,
        scale: 0.92 + Math.random() * 0.18,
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
        blinkSpeed: 0.36 + Math.random() * 0.38,
        glow: 0,
      });
    }
  }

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
    const cullHalfW = viewWorldHalfW + 240;
    const cullHalfH = viewWorldHalfH + 240;
    const isDaytime = nightFactor < 0.62;

    // 1. BORBOLETAS (entram de fora da tela, pousam no chão e fogem quando você chega perto!)
    this.butterflySpawnCd -= dt;
    if (isDaytime && this.butterflySpawnCd <= 0) {
      this.trySpawnButterflyOffscreen(world, camX, camY, viewWorldHalfW, viewWorldHalfH, playerX, playerY);
      this.butterflySpawnCd = 3.8 + Math.random() * 4.5;
    }

    const bfScareDist2 = 102 * 102;
    for (let i = 0; i < BUTTERFLY_POOL_SIZE; i++) {
      const b = this.butterflies[i];
      if (!b.active) continue;

      if (Math.abs(b.x - camX) > cullHalfW || Math.abs(b.y - camY) > cullHalfH) {
        b.active = false;
        continue;
      }

      const dxP = b.x - playerX;
      const dyP = b.y - playerY;
      const distP2 = dxP * dxP + dyP * dyP;

      if (b.state === 'ENTERING') {
        if (!isDaytime || distP2 < bfScareDist2) {
          this.triggerButterflyFlee(b, dxP, dyP);
          continue;
        }
        const toLx = b.landX - b.x;
        const toLy = b.landY - b.y;
        const rem = Math.hypot(toLx, toLy);
        b.wingPhase += dt * 16.0;
        if (rem < 10) {
          b.x = b.landX;
          b.y = b.landY;
          b.z = 0;
          b.vx = 0;
          b.vy = 0;
          b.state = 'PERCHED';
        } else {
          const spd = Math.min(72, 28 + rem * 0.45);
          b.vx = (toLx / rem) * spd;
          b.vy = (toLy / rem) * spd;
          b.x += b.vx * dt;
          b.y += b.vy * dt;
          b.z = clamp(rem * 0.22, 0, 32);
          b.facingAngle = Math.atan2(b.vy, b.vx);
        }
      } else if (b.state === 'PERCHED') {
        if (!isDaytime || distP2 < bfScareDist2) {
          this.triggerButterflyFlee(b, dxP, dyP);
        } else {
          b.idleTwitchTimer -= dt;
          if (b.idleTwitchTimer <= 0) {
            b.wingPhase += dt * 4.2;
            if (b.idleTwitchTimer <= -0.5) {
              b.idleTwitchTimer = 2.8 + Math.random() * 5.0;
            }
          }
        }
      } else {
        b.fleeTime += dt;
        b.wingPhase += dt * 21.0;
        const flutter = Math.sin(b.fleeTime * 6.2 + i) * 30;
        const spd = Math.hypot(b.vx, b.vy) || 1;
        b.x += (b.vx + (-b.vy / spd) * flutter) * dt;
        b.y += (b.vy + (b.vx / spd) * flutter) * dt;
        b.z = Math.min(76, b.z + b.vz * dt);
        b.facingAngle = Math.atan2(b.vy, b.vx);
      }
    }

    // 2. PÁSSAROS (entram voando de fora da borda ou aguardam pousados fora da vista!)
    this.birdSpawnCd -= dt;
    if (isDaytime && this.birdSpawnCd <= 0) {
      this.trySpawnBirdOffscreen(world, camX, camY, viewWorldHalfW, viewWorldHalfH, playerX, playerY);
      this.birdSpawnCd = 5.5 + Math.random() * 6.0;
    }

    const birdScareDist2 = 138 * 138;
    for (let i = 0; i < BIRD_POOL_SIZE; i++) {
      const p = this.birds[i];
      if (!p.active) continue;

      if (Math.abs(p.x - camX) > cullHalfW + 80 || Math.abs(p.y - camY) > cullHalfH + 80) {
        p.active = false;
        continue;
      }

      const dxP = p.x - playerX;
      const dyP = p.y - playerY;
      const distP2 = dxP * dxP + dyP * dyP;

      if (p.state === 'ENTERING') {
        if (!isDaytime || distP2 < birdScareDist2) {
          this.triggerBirdFlee(p, dxP, dyP);
          continue;
        }
        const toLx = p.landX - p.x;
        const toLy = p.landY - p.y;
        const rem = Math.hypot(toLx, toLy);
        p.wingPhase += dt * 15.0;
        if (rem < 12) {
          p.x = p.landX;
          p.y = p.landY;
          p.z = 0;
          p.vx = 0;
          p.vy = 0;
          p.state = 'PERCHED';
        } else {
          const spd = Math.min(115, 42 + rem * 0.65);
          p.vx = (toLx / rem) * spd;
          p.vy = (toLy / rem) * spd;
          p.x += p.vx * dt;
          p.y += p.vy * dt;
          p.z = clamp(rem * 0.28, 0, 52);
          p.facingDir = p.vx >= 0 ? 1 : -1;
        }
      } else if (p.state === 'PERCHED') {
        if (!isDaytime || distP2 < birdScareDist2) {
          this.triggerBirdFlee(p, dxP, dyP);
        } else {
          p.peckTimer -= dt;
          if (p.peckTimer <= 0) {
            p.isPecking = !p.isPecking;
            p.peckTimer = p.isPecking ? 0.22 : 3.2 + Math.random() * 5.5;
          }
        }
      } else {
        p.fleeTime += dt;
        p.wingPhase += dt * 18.0;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.z = Math.min(135, p.z + p.vz * dt);
        p.vx *= 1 + 0.35 * dt;
        p.vy *= 1 + 0.35 * dt;
        p.facingDir = p.vx >= 0 ? 1 : -1;
      }
    }

    // 3. VAGALUMES (Noite: nuvem bem espalhada, não fogem, piscam bem devagar!)
    if (nightFactor > 0.25) {
      const spreadX = viewWorldHalfW + 110;
      const spreadY = viewWorldHalfH + 110;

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
        f.driftPhase += dt * (0.42 + (i % 5) * 0.07);
        f.vx = Math.cos(f.driftPhase) * 9 + Math.sin(f.driftPhase * 0.6 + i) * 5;
        f.vy = Math.sin(f.driftPhase * 0.85) * 7;
        f.x += f.vx * dt;
        f.y += f.vy * dt;

        if (f.x < camX - spreadX) f.x += spreadX * 2;
        else if (f.x > camX + spreadX) f.x -= spreadX * 2;
        if (f.y < camY - spreadY) f.y += spreadY * 2;
        else if (f.y > camY + spreadY) f.y -= spreadY * 2;

        f.blinkPhase += dt * f.blinkSpeed;
        const s = Math.sin(f.blinkPhase);
        const pulse = s > 0.42 ? Math.pow((s - 0.42) / 0.58, 2.0) : 0;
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

  /** Ferramenta do Modo Desenvolvedor: traz borboletas e pássaros entrando pelas bordas! */
  public debugSpawnNearby(
    world: WorldMap,
    camX: number,
    camY: number,
    viewWorldHalfW: number,
    viewWorldHalfH: number,
    playerX: number,
    playerY: number,
  ): void {
    for (let i = 0; i < BUTTERFLY_POOL_SIZE; i++) {
      this.trySpawnButterflyOffscreen(world, camX, camY, viewWorldHalfW, viewWorldHalfH, playerX, playerY);
    }
    for (let i = 0; i < BIRD_POOL_SIZE; i++) {
      this.trySpawnBirdOffscreen(world, camX, camY, viewWorldHalfW, viewWorldHalfH, playerX, playerY);
    }
  }

  public debugScareAll(playerX: number, playerY: number): void {
    for (let i = 0; i < BUTTERFLY_POOL_SIZE; i++) {
      const b = this.butterflies[i];
      if (b.active && b.state !== 'FLEEING') {
        this.triggerButterflyFlee(b, b.x - playerX, b.y - playerY);
      }
    }
    for (let i = 0; i < BIRD_POOL_SIZE; i++) {
      const p = this.birds[i];
      if (p.active && p.state !== 'FLEEING') {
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

  /** Escolhe um ponto estritamente FORA da tela visível (anel externo da câmera!) */
  private sampleOffscreenOrigin(
    camX: number,
    camY: number,
    viewHalfW: number,
    viewHalfH: number,
  ): { x: number; y: number } {
    const edge = Math.floor(Math.random() * 4);
    const pad = 45 + Math.random() * 70;
    if (edge === 0) {
      return { x: camX + (Math.random() * 2 - 1) * (viewHalfW + pad), y: camY - viewHalfH - pad };
    }
    if (edge === 1) {
      return { x: camX + (Math.random() * 2 - 1) * (viewHalfW + pad), y: camY + viewHalfH + pad };
    }
    if (edge === 2) {
      return { x: camX - viewHalfW - pad, y: camY + (Math.random() * 2 - 1) * (viewHalfH + pad) };
    }
    return { x: camX + viewHalfW + pad, y: camY + (Math.random() * 2 - 1) * (viewHalfH + pad) };
  }

  private trySpawnButterflyOffscreen(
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

    const origin = this.sampleOffscreenOrigin(camX, camY, viewHalfW, viewHalfH);
    // Ponto de pouso suave na borda/meio da área visível, longe do jogador e fora da água!
    for (let attempt = 0; attempt < 5; attempt++) {
      const lx = camX + (Math.random() * 2 - 1) * (viewHalfW * 0.78);
      const ly = camY + (Math.random() * 2 - 1) * (viewHalfH * 0.78);
      if (Math.hypot(lx - playerX, ly - playerY) < 145) continue;
      if (world.isPointInLake(lx, ly, 16)) continue;

      slot.active = true;
      slot.x = origin.x;
      slot.y = origin.y;
      slot.z = 26;
      slot.landX = lx;
      slot.landY = ly;
      slot.vx = 0;
      slot.vy = 0;
      slot.vz = 0;
      slot.facingAngle = Math.atan2(ly - origin.y, lx - origin.x);
      slot.color = BUTTERFLY_COLORS[Math.floor(Math.random() * BUTTERFLY_COLORS.length)];
      slot.state = 'ENTERING';
      slot.wingPhase = 0;
      slot.idleTwitchTimer = 2.5 + Math.random() * 4.5;
      slot.fleeTime = 0;
      return;
    }
  }

  private trySpawnBirdOffscreen(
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

    const origin = this.sampleOffscreenOrigin(camX, camY, viewHalfW, viewHalfH);
    for (let attempt = 0; attempt < 5; attempt++) {
      const lx = camX + (Math.random() * 2 - 1) * (viewHalfW * 0.8);
      const ly = camY + (Math.random() * 2 - 1) * (viewHalfH * 0.8);
      if (Math.hypot(lx - playerX, ly - playerY) < 185) continue;
      if (world.isPointInLake(lx, ly, 20)) continue;

      slot.active = true;
      slot.x = origin.x;
      slot.y = origin.y;
      slot.z = 42;
      slot.landX = lx;
      slot.landY = ly;
      slot.vx = 0;
      slot.vy = 0;
      slot.vz = 0;
      slot.facingDir = lx >= origin.x ? 1 : -1;
      slot.color = BIRD_COLORS[Math.floor(Math.random() * BIRD_COLORS.length)];
      slot.state = 'ENTERING';
      slot.wingPhase = 0;
      slot.peckTimer = 2.0 + Math.random() * 4.5;
      slot.isPecking = false;
      slot.fleeTime = 0;
      return;
    }
  }
}
