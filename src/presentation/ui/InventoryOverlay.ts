/**
 * ============================================================================
 * ARQUIVO: src/presentation/ui/InventoryOverlay.ts
 * CAMADA: presentation/ui (Interface Interativa da Bolsa de Mantimentos)
 * RESPONSABILIDADE: Renderizar em tempo real (sobre o mundo vivo, sem pausar)
 *                   o Inventário fiel à arte refinada:
 *                   - Coluna esquerda em pedra com placas metálicas MÃO ESQUERDA
 *                     e MÃO DIREITA;
 *                   - Pergaminho central com Bolsa de Couro Marrom (itens livres
 *                     e rotacionados lá dentro) + 4 slots rápidos no canto
 *                     inferior direito;
 *                   - Braço/mão palito preta entrando pelo canto superior direito
 *                     acompanhando o mouse e fechando os dedos ao arrastar itens!
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/entities/Item.ts,
 *               src/core/inventory/InventorySystem.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import {
  getPotionPalette,
  POTION_HEX,
  type GameItem,
} from '../../core/entities/Item.ts';
import type { InventorySystem } from '../../core/inventory/InventorySystem.ts';

/**
 * Gera o SVG artesanal de cada item (Escudo, Espada ou Poção colorida)
 * fiel aos desenhos da pasta docs/referencias/Inventário/.
 */
function renderItemSvg(item: GameItem): string {
  if (item.kind === 'SHIELD') {
    return `
      <svg viewBox="0 0 100 108" class="inv-item-svg" aria-hidden="true">
        <path d="M16 18 L50 6 L84 18 L80 68 Q75 90 50 100 Q25 90 20 68 Z"
              fill="#7e5335" stroke="#9ea4ac" stroke-width="7" stroke-linejoin="round"/>
        <path d="M16 18 L50 6 L84 18 L80 68 Q75 90 50 100 Q25 90 20 68 Z"
              fill="none" stroke="#1b1713" stroke-width="2.6" stroke-linejoin="round"/>
        <path d="M36 16 L34 86 M50 12 L50 92 M64 16 L66 86"
              stroke="rgba(38,22,12,0.45)" stroke-width="2.2" fill="none"/>
        <circle cx="50" cy="14" r="2.2" fill="#2c2925"/>
        <circle cx="24" cy="24" r="2.2" fill="#2c2925"/>
        <circle cx="76" cy="24" r="2.2" fill="#2c2925"/>
        <circle cx="50" cy="92" r="2.2" fill="#2c2925"/>
      </svg>
    `;
  }

  if (item.kind === 'SWORD') {
    return `
      <svg viewBox="0 0 100 100" class="inv-item-svg" aria-hidden="true">
        <g transform="rotate(-42 50 50)">
          <rect x="45.5" y="68" width="9" height="19" rx="2" fill="#6f4529" stroke="#1b1713" stroke-width="2.6"/>
          <circle cx="50" cy="90" r="5.5" fill="#b4bac2" stroke="#1b1713" stroke-width="2.4"/>
          <path d="M43 62 L44.5 18 L50 7 L55.5 18 L57 62 Z"
                fill="#c2c8d0" stroke="#1b1713" stroke-width="2.6" stroke-linejoin="round"/>
          <line x1="50" y1="14" x2="50" y2="60" stroke="rgba(255,255,255,0.75)" stroke-width="1.8"/>
          <path d="M30 62 Q50 58 70 62 L68 69 Q50 66 32 69 Z"
                fill="#9ea5ae" stroke="#1b1713" stroke-width="2.5" stroke-linejoin="round"/>
        </g>
      </svg>
    `;
  }

  if (item.kind === 'AXE') {
    return `
      <svg viewBox="0 0 100 100" class="inv-item-svg" aria-hidden="true">
        <g transform="rotate(-38 50 50)">
          <rect x="45.5" y="12" width="9" height="76" rx="3" fill="#8b5530" stroke="#1b1713" stroke-width="2.8"/>
          <path d="M44 21 L24 14 Q14 31 25 46 L44 39 Z"
                fill="#c3cad5" stroke="#1b1713" stroke-width="2.8" stroke-linejoin="round"/>
          <path d="M56 21 L76 14 Q86 31 75 46 L56 39 Z"
                fill="#c3cad5" stroke="#1b1713" stroke-width="2.8" stroke-linejoin="round"/>
          <path d="M25 17 Q18 31 26 43 M75 17 Q82 31 74 43" fill="none" stroke="#f2f6fb" stroke-width="2.2" stroke-linecap="round"/>
          <rect x="43" y="21" width="14" height="18" rx="2" fill="#636b75" stroke="#1b1713" stroke-width="2.4"/>
        </g>
      </svg>
    `;
  }

  if (item.kind === 'BOW') {
    return `
      <svg viewBox="0 0 100 104" class="inv-item-svg" aria-hidden="true">
        <g transform="rotate(-24 50 52)">
          <line x1="34" y1="12" x2="34" y2="92" stroke="#1b1713" stroke-width="2.6" stroke-linecap="round"/>
          <path d="M34 12 Q78 52 34 92 Q64 52 34 12 Z"
                fill="#9e6740" stroke="#1b1713" stroke-width="2.8" stroke-linejoin="round"/>
          <path d="M47 28 Q57 42 56 54 M52 64 Q48 74 42 82"
                fill="none" stroke="rgba(48,26,12,0.52)" stroke-width="2.0" stroke-linecap="round"/>
          <rect x="52" y="45" width="7" height="14" rx="2" fill="#5e3a21" stroke="#1b1713" stroke-width="2.0"/>
        </g>
      </svg>
    `;
  }

  if (item.kind === 'QUIVER') {
    const count = item.arrowCount ?? 0;
    const max = item.maxArrows ?? 16;
    const shownArrows = Math.min(4, Math.ceil((count / Math.max(1, max)) * 4));
    let arrowsSvg = '';
    for (let i = 0; i < shownArrows; i++) {
      const ox = 42 + i * 7;
      arrowsSvg += `
        <line x1="${ox}" y1="28" x2="${ox - 5}" y2="9" stroke="#a46c44" stroke-width="3" stroke-linecap="round"/>
        <polygon points="${ox - 9},14 ${ox - 5},5 ${ox - 1},14" fill="#fafafa" stroke="#141414" stroke-width="1.4"/>
      `;
    }
    return `
      <svg viewBox="0 0 100 118" class="inv-item-svg" aria-hidden="true">
        ${arrowsSvg}
        <path d="M36 32 C10 28 8 66 36 86" fill="none" stroke="#1b1713" stroke-width="8" stroke-linecap="round"/>
        <path d="M36 32 C10 28 8 66 36 86" fill="none" stroke="#7d4f32" stroke-width="4.6" stroke-linecap="round"/>
        <path d="M34 26 L78 26 L62 104 Q50 112 40 104 Z" fill="#7d4f32" stroke="#1b1713" stroke-width="3" stroke-linejoin="round"/>
        <ellipse cx="56" cy="26" rx="22" ry="6" fill="#52321e" stroke="#1b1713" stroke-width="2.6"/>
      </svg>
    `;
  }

  if (item.kind === 'BOTTLE_EMPTY' || item.kind === 'BOTTLE_WATER') {
    const hasWater = item.kind === 'BOTTLE_WATER';
    const bodyFill = hasWater ? '#4fc1ef' : 'rgba(225, 242, 248, 0.52)';
    const highlight = hasWater ? '#d4f6ff' : 'rgba(255, 255, 255, 0.85)';
    const wave = hasWater
      ? '<path d="M22 60 Q34 55 45 60 T68 60" fill="none" stroke="#c8f4ff" stroke-width="3" stroke-linecap="round"/>'
      : '';
    return `
      <svg viewBox="0 0 90 104" class="inv-item-svg" aria-hidden="true">
        <path d="M37 20 L37 36 Q14 48 16 70 Q18 94 45 94 Q72 94 74 70 Q76 48 53 36 L53 20 Z"
              fill="${bodyFill}" stroke="#1b1713" stroke-width="2.8" stroke-linejoin="round"/>
        <rect x="33" y="16" width="24" height="6" rx="2" fill="rgba(235,248,252,0.88)" stroke="#1b1713" stroke-width="2.4"/>
        ${wave}
        <path d="M58 54 Q65 65 60 77" fill="none" stroke="${highlight}" stroke-width="4.2" stroke-linecap="round"/>
      </svg>
    `;
  }

  if (item.kind === 'FLOWER') {
    const col = item.potionColor ?? 'red';
    const pal = POTION_HEX[col];
    if (col === 'green') {
      // Flor Verde Remasterizada (fiel à flor verde.jpeg: 4 folhas pontiagudas + 3 florzinhas creme!)
      return `
        <svg viewBox="0 0 96 96" class="inv-item-svg" aria-hidden="true">
          <!-- Hastes e 3 florzinhas creme com miolo dourado -->
          <path d="M34 48 Q31 37 26 32" stroke="#18471c" stroke-width="2.4" fill="none" stroke-linecap="round"/>
          <path d="M44 36 Q42 23 44 16" stroke="#18471c" stroke-width="2.4" fill="none" stroke-linecap="round"/>
          <path d="M60 48 Q64 38 71 34" stroke="#18471c" stroke-width="2.4" fill="none" stroke-linecap="round"/>
          <g fill="#faf2be" stroke="#18471c" stroke-width="2.1" stroke-linejoin="round">
            <path d="M26 32 C20 34 19 27 24 26 C24 20 30 22 28 29 Z"/>
            <path d="M44 17 C37 15 37 8 43 11 C46 7 52 11 47 16 Z"/>
            <path d="M69 36 C65 28 70 21 74 27 C79 25 81 33 76 36 C77 41 69 40 69 36 Z"/>
          </g>
          <circle cx="25" cy="29" r="2.2" fill="#e8c338"/>
          <circle cx="43.5" cy="13.5" r="2.3" fill="#e8c338"/>
          <!-- 4 folhas largas verde-esmeralda com contorno verde-escuro -->
          <path d="M27 79 Q22 57 9 41 Q29 38 40 54 L41 74 Z" fill="#26ad44" stroke="#143b18" stroke-width="2.6" stroke-linejoin="round"/>
          <path d="M41 75 Q37 46 28 23 Q48 25 53 50 L50 78 Z" fill="#2bc14c" stroke="#143b18" stroke-width="2.6" stroke-linejoin="round"/>
          <path d="M48 77 Q46 42 45 26 Q55 15 69 16 Q60 42 59 75 Z" fill="#2bc14c" stroke="#143b18" stroke-width="2.6" stroke-linejoin="round"/>
          <path d="M58 75 Q60 56 61 48 Q71 42 82 42 Q71 61 70 81 Z" fill="#26ad44" stroke="#143b18" stroke-width="2.6" stroke-linejoin="round"/>
          <!-- Nervuras suaves nas folhas -->
          <path d="M22 48 Q31 54 35 66 M39 34 Q45 47 45 64 M57 27 Q54 44 54 62 M70 51 Q65 62 65 73" stroke="#1b7a2f" stroke-width="2.0" fill="none" stroke-linecap="round"/>
        </svg>
      `;
    }
    return `
      <svg viewBox="0 0 90 96" class="inv-item-svg" aria-hidden="true">
        <path d="M45 48 Q42 70 36 86" stroke="#2d6a2d" stroke-width="5.2" stroke-linecap="round" fill="none"/>
        <circle cx="45" cy="24" r="12" fill="${pal.fill}" stroke="#1b1713" stroke-width="2.2"/>
        <circle cx="62" cy="34" r="12" fill="${pal.fill}" stroke="#1b1713" stroke-width="2.2"/>
        <circle cx="60" cy="53" r="12" fill="${pal.fill}" stroke="#1b1713" stroke-width="2.2"/>
        <circle cx="30" cy="53" r="12" fill="${pal.fill}" stroke="#1b1713" stroke-width="2.2"/>
        <circle cx="28" cy="34" r="12" fill="${pal.fill}" stroke="#1b1713" stroke-width="2.2"/>
        <circle cx="45" cy="41" r="11" fill="#f7da6b" stroke="#1b1713" stroke-width="2.2"/>
      </svg>
    `;
  }

  // Poção colorida (suporta cores reais misturadas de fusão + Garrafa Vazia transparente!)
  const palette = getPotionPalette(item);
  const fill = item.potionFill ?? 1;
  const isEmpty = fill <= 0.01;
  const bodyFill = isEmpty ? 'rgba(225, 242, 248, 0.55)' : palette.fill;
  const highlightStroke = isEmpty ? 'rgba(255, 255, 255, 0.82)' : palette.highlight;
  const corkMarkup = isEmpty
    ? ''
    : '<rect x="36" y="8" width="18" height="12" rx="2" fill="#c7915f" stroke="#1b1713" stroke-width="2.6"/>';
  return `
    <svg viewBox="0 0 90 104" class="inv-item-svg" aria-hidden="true">
      ${corkMarkup}
      <path d="M37 20 L37 36 Q14 48 16 70 Q18 94 45 94 Q72 94 74 70 Q76 48 53 36 L53 20 Z"
            fill="${bodyFill}" stroke="#1b1713" stroke-width="2.8" stroke-linejoin="round"/>
      <path d="M58 54 Q65 65 60 77" fill="none" stroke="${highlightStroke}" stroke-width="4.2" stroke-linecap="round"/>
    </svg>
  `;
}

export class InventoryOverlay {
  private readonly inventory: InventorySystem;
  private readonly onCloseRequested: () => void;
  private readonly onCrafted?: () => void;

  private rootEl: HTMLDivElement | null = null;
  private boardEl: HTMLDivElement | null = null;
  private stoneColEl: HTMLElement | null = null;
  private leftPlateEl: HTMLSpanElement | null = null;
  private bagDropEl: HTMLDivElement | null = null;
  private leftSlotEl: HTMLDivElement | null = null;
  private rightSlotEl: HTMLDivElement | null = null;
  private quiverSlotEl: HTMLDivElement | null = null;
  private quiverCountEl: HTMLDivElement | null = null;
  private quickSlotEls: HTMLDivElement[] = [];
  private craftResultBtn: HTMLButtonElement | null = null;
  private dragGhostEl: HTMLDivElement | null = null;
  private handSvgEl: SVGSVGElement | null = null;
  private tooltipEl: HTMLDivElement | null = null;

  private draggingItem: GameItem | null = null;
  private pointerX = 0;
  private pointerY = 0;
  private unsubscribeInv: (() => void) | null = null;

  private readonly onPointerMove: (e: PointerEvent) => void;
  private readonly onPointerUp: (e: PointerEvent) => void;

  constructor(
    inventory: InventorySystem,
    onCloseRequested: () => void,
    onCrafted?: () => void,
  ) {
    this.inventory = inventory;
    this.onCloseRequested = onCloseRequested;
    this.onCrafted = onCrafted;

    this.onPointerMove = (event: PointerEvent) => {
      this.pointerX = event.clientX;
      this.pointerY = event.clientY;
      this.updateStickArmVisual();
      this.updateDragGhostPosition();
      this.highlightHoveredDropZone();
    };

    this.onPointerUp = (event: PointerEvent) => {
      if (!this.draggingItem) return;
      this.pointerX = event.clientX;
      this.pointerY = event.clientY;
      this.finishDrag();
    };
  }

  public mount(container: HTMLElement, initialMouseX: number, initialMouseY: number): void {
    this.unmount();

    this.pointerX = initialMouseX;
    this.pointerY = initialMouseY;

    const backdrop = document.createElement('div');
    backdrop.className = 'inv-backdrop';
    backdrop.addEventListener('contextmenu', (e) => e.preventDefault());

    backdrop.innerHTML = `
      <div class="inv-board" id="inv-board">
        <!-- COLUNA ESQUERDA (PEDRA + PLACAS METÁLICAS MÃO ESQ / MÃO DIR) -->
        <aside class="inv-stone-col" id="inv-stone-col">
          <div class="inv-hand-block inv-hand-block-left">
            <div class="metal-banner inv-metal-plate">
              <span id="inv-left-plate">MÃO<br/>ESQUERDA</span>
            </div>
            <div class="inv-hand-slot" id="slot-left-hand" data-drop="LEFT_HAND"></div>
          </div>

          <div class="inv-hand-block inv-hand-block-right">
            <div class="metal-banner inv-metal-plate">
              <span>MÃO<br/>DIREITA</span>
            </div>
            <div class="inv-hand-slot" id="slot-right-hand" data-drop="RIGHT_HAND"></div>
          </div>
        </aside>

        <!-- ÁREA PRINCIPAL (PERGAMINHO + BOLSA DE COURO + 4 SLOTS RÁPIDOS) -->
        <section class="inv-parchment-area">
          <header class="inv-header-row">
            <div class="inv-title-tag">INVENTÁRIO</div>
            <div class="inv-live-hint" id="inv-tooltip">Arraste itens com o braço para equipar · Tempo real</div>
            <button type="button" class="btn inv-close-btn" id="inv-close-btn">Fechar [E]</button>
          </header>

          <div class="inv-bag-stage">
            <!-- BOLSA DE MANTIMENTOS EM COURO COM FIVELAS E ALÇA (SVG FIEL À ARTE) -->
            <div class="inv-bag-container" id="inv-bag-drop" data-drop="BAG">
              <svg viewBox="0 0 600 410" class="inv-bag-svg" aria-hidden="true">
                <!-- Alça lateral direita -->
                <path d="M402 92 C525 100 548 258 456 320"
                      fill="none" stroke="#1d1814" stroke-width="34" stroke-linecap="round"/>
                <path d="M402 92 C525 100 548 258 456 320"
                      fill="none" stroke="#784e31" stroke-width="26" stroke-linecap="round"/>
                <!-- Corpo da bolsa de couro -->
                <path d="M135 76 C95 145 64 252 92 325 C124 395 408 400 448 326 C480 264 452 152 405 76 Z"
                      fill="#7b5033" stroke="#1d1814" stroke-width="6" stroke-linejoin="round"/>
                <!-- Boca aberta da bolsa -->
                <ellipse cx="270" cy="76" rx="135" ry="26" fill="#5e3a23" stroke="#1d1814" stroke-width="5"/>
                <!-- Costura frontal tracejada -->
                <path d="M136 96 C106 160 88 258 118 312 C164 358 378 358 424 310 C452 256 436 160 402 96"
                      fill="none" stroke="rgba(29,24,20,0.65)" stroke-width="3" stroke-dasharray="10 8"/>
                <!-- Tiras e fivelas douradas inferiores -->
                <rect x="172" y="318" width="28" height="72" rx="10" fill="#6d452a" stroke="#1d1814" stroke-width="4"/>
                <rect x="167" y="330" width="38" height="32" rx="7" fill="none" stroke="#c8a852" stroke-width="7"/>
                <rect x="167" y="330" width="38" height="32" rx="7" fill="none" stroke="#1d1814" stroke-width="2"/>
                <rect x="364" y="318" width="28" height="72" rx="10" fill="#6d452a" stroke="#1d1814" stroke-width="4"/>
                <rect x="359" y="330" width="38" height="32" rx="7" fill="none" stroke="#c8a852" stroke-width="7"/>
                <rect x="359" y="330" width="38" height="32" rx="7" fill="none" stroke="#1d1814" stroke-width="2"/>
              </svg>
              <!-- Itens soltos dentro da bolsa -->
              <div class="inv-bag-items-layer" id="inv-bag-items-layer"></div>
            </div>

            <!-- BANCADA DE CRAFT 2×2 À DIREITA DO INVENTÁRIO (Etapa 6.7!) -->
            <div class="inv-craft-dock" aria-label="Craft 2x2">
              <div class="inv-craft-header">CRAFT</div>
              <button
                type="button"
                class="inv-craft-output"
                id="inv-craft-output"
                disabled
                title="Combine Garrafa com Água + Flor/Erva nos 4 slots abaixo"
              ></button>
              <div class="inv-quick-grid" aria-label="Grade de Craft 2x2">
                <div class="inv-quick-slot" data-drop="QUICK_0" data-slot-index="0"></div>
                <div class="inv-quick-slot" data-drop="QUICK_1" data-slot-index="1"></div>
                <div class="inv-quick-slot" data-drop="QUICK_2" data-slot-index="2"></div>
                <div class="inv-quick-slot" data-drop="QUICK_3" data-slot-index="3"></div>
              </div>
            </div>

            <!-- ALJAVA NAS COSTAS (À DIREITA DO CRAFT — FIEL À ARTE 02_inventário_bolsa_emãos!) -->
            <div class="inv-quiver-dock" aria-label="Aljava nas Costas">
              <div class="inv-craft-header">ALJAVA</div>
              <div class="inv-quiver-slot" id="slot-quiver" data-drop="QUIVER"></div>
              <div class="inv-quiver-count" id="inv-quiver-count">16 / 16</div>
            </div>
          </div>
        </section>

        <!-- ITEM FLUTUANDO PRESO À MÃO PRETA DURANTE O ARRASTO -->
        <div class="inv-drag-ghost" id="inv-drag-ghost" hidden></div>

        <!-- BRAÇO / MÃO PALITO PRETA DO PERSONAGEM ACOMPANHANDO O MOUSE! -->
        <svg class="inv-stick-arm-svg" id="inv-stick-arm-svg" aria-hidden="true"></svg>
      </div>
    `;

    container.appendChild(backdrop);

    this.rootEl = backdrop;
    this.boardEl = backdrop.querySelector<HTMLDivElement>('#inv-board');
    this.stoneColEl = backdrop.querySelector<HTMLElement>('#inv-stone-col');
    this.leftPlateEl = backdrop.querySelector<HTMLSpanElement>('#inv-left-plate');
    this.bagDropEl = backdrop.querySelector<HTMLDivElement>('#inv-bag-drop');
    this.leftSlotEl = backdrop.querySelector<HTMLDivElement>('#slot-left-hand');
    this.rightSlotEl = backdrop.querySelector<HTMLDivElement>('#slot-right-hand');
    this.quiverSlotEl = backdrop.querySelector<HTMLDivElement>('#slot-quiver');
    this.quiverCountEl = backdrop.querySelector<HTMLDivElement>('#inv-quiver-count');
    this.quickSlotEls = Array.from(
      backdrop.querySelectorAll<HTMLDivElement>('.inv-quick-slot'),
    );
    this.craftResultBtn = backdrop.querySelector<HTMLButtonElement>('#inv-craft-output');
    this.dragGhostEl = backdrop.querySelector<HTMLDivElement>('#inv-drag-ghost');
    this.handSvgEl = backdrop.querySelector<SVGSVGElement>('#inv-stick-arm-svg');
    this.tooltipEl = backdrop.querySelector<HTMLDivElement>('#inv-tooltip');

    this.craftResultBtn?.addEventListener('click', () => {
      const created = this.inventory.executeCraft();
      if (created) {
        this.onCrafted?.();
        if (this.tooltipEl) {
          this.tooltipEl.textContent = `Craft concluído! ${created.name} guardada na bolsa!`;
        }
      }
    });

    backdrop
      .querySelector<HTMLButtonElement>('#inv-close-btn')!
      .addEventListener('click', () => this.onCloseRequested());

    // Fecha clicando fora do pergaminho (na área semi-transparente do mundo)
    backdrop.addEventListener('pointerdown', (event) => {
      if (event.target === backdrop) {
        this.onCloseRequested();
      }
    });

    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);

    this.unsubscribeInv = this.inventory.subscribe(() => this.renderItems());
    this.renderItems();
    this.updateStickArmVisual();
  }

  public unmount(): void {
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    this.unsubscribeInv?.();
    this.unsubscribeInv = null;
    this.draggingItem = null;

    if (this.rootEl) {
      this.rootEl.remove();
      this.rootEl = null;
    }
    this.boardEl = null;
    this.stoneColEl = null;
    this.leftPlateEl = null;
    this.bagDropEl = null;
    this.leftSlotEl = null;
    this.rightSlotEl = null;
    this.quickSlotEls = [];
    this.craftResultBtn = null;
    this.dragGhostEl = null;
    this.handSvgEl = null;
    this.tooltipEl = null;
  }

  /**
   * Pinta todos os itens atuais na Mão Esquerda, Mão Direita, Bolsa e 4 Slots Rápidos.
   */
  private renderItems(): void {
    if (!this.leftSlotEl || !this.rightSlotEl || !this.bagDropEl) return;

    // 1. Mão Esquerda, Mão Direita (ou Empunhadura Unificada de 2 Mãos!) e Aljava nas Costas
    const isTwoHanded = this.inventory.hasTwoHandedEquipped();
    this.stoneColEl?.classList.toggle('is-two-handed', isTwoHanded);
    if (this.leftPlateEl) {
      this.leftPlateEl.innerHTML = isTwoHanded
        ? 'DUAS<br/>MÃOS'
        : 'MÃO<br/>ESQUERDA';
    }
    this.renderSingleSlot(this.leftSlotEl, this.inventory.leftHandItem, 'Vazia');
    if (isTwoHanded && this.leftSlotEl) {
      const badge = document.createElement('div');
      badge.className = 'inv-two-hand-badge';
      badge.textContent = 'ESQ + DIR';
      this.leftSlotEl.appendChild(badge);
    }
    this.renderSingleSlot(this.rightSlotEl, this.inventory.rightHandItem, 'Vazia');
    if (this.quiverSlotEl) {
      this.renderSingleSlot(this.quiverSlotEl, this.inventory.quiverItem, 'Sem Aljava');
    }
    if (this.quiverCountEl) {
      this.quiverCountEl.textContent = this.inventory.hasEquippedQuiver()
        ? `${this.inventory.getQuiverArrowCount()} / ${this.inventory.getQuiverMaxArrows()} flechas`
        : 'Desequipada';
    }

    // 2. Grade 2×2 de Craft + Preview de Resultado (Água + Flor/Erva -> Poção!)
    for (let i = 0; i < this.quickSlotEls.length; i++) {
      this.renderSingleSlot(this.quickSlotEls[i], this.inventory.quickSlots[i], '');
    }

    if (this.craftResultBtn) {
      const preview = this.inventory.getCraftPreview();
      if (preview) {
        const isFusion = preview.returnedEmptyBottles > 0 || preview.consumedSlots.length >= 3;
        this.craftResultBtn.disabled = false;
        this.craftResultBtn.classList.add('ready');
        this.craftResultBtn.title = `Clique para produzir: ${preview.resultName}`;
        this.craftResultBtn.innerHTML = `
          <div class="inv-slot-item">
            ${renderItemSvg({
              id: 'craft-preview',
              kind: 'POTION',
              name: preview.resultName,
              potionColor: preview.primaryColor,
              potionFormula: preview.formula,
              potionCustomHex: preview.palette,
              potionFill: 1,
              bagX: 0.5,
              bagY: 0.5,
              bagRotationDeg: 0,
            })}
          </div>
          <span class="inv-craft-badge">${isFusion ? 'FUNDIR' : 'CRIAR'}</span>
        `;
      } else {
        this.craftResultBtn.disabled = true;
        this.craftResultBtn.classList.remove('ready');
        this.craftResultBtn.title =
          'Combine Água + 1–3 Flores, ou funda Frascos/Poções nos 4 slots!';
        this.craftResultBtn.innerHTML =
          '<span class="inv-craft-placeholder">Água/Poção<br>+ Flores</span>';
      }
    }

    // 3. Itens livres dentro da Bolsa de Mantimentos
    const bagLayer = this.bagDropEl.querySelector<HTMLDivElement>('#inv-bag-items-layer');
    if (!bagLayer) return;
    bagLayer.innerHTML = '';

    for (const item of this.inventory.bagItems) {
      const node = document.createElement('div');
      node.className =
        'inv-bag-item' + (this.draggingItem?.id === item.id ? ' dragging-source' : '');
      node.style.left = `${(item.bagX * 100).toFixed(1)}%`;
      node.style.top = `${(item.bagY * 100).toFixed(1)}%`;
      node.style.transform = `translate(-50%, -50%) rotate(${item.bagRotationDeg}deg)`;
      node.innerHTML = renderItemSvg(item);
      this.bindItemInteractions(node, item);
      bagLayer.appendChild(node);
    }
  }

  private renderSingleSlot(
    slotEl: HTMLDivElement,
    item: GameItem | null,
    emptyLabel: string,
  ): void {
    slotEl.innerHTML = '';
    if (!item) {
      if (emptyLabel) {
        const span = document.createElement('span');
        span.className = 'inv-slot-empty';
        span.textContent = emptyLabel;
        slotEl.appendChild(span);
      }
      return;
    }

    const node = document.createElement('div');
    node.className =
      'inv-slot-item' + (this.draggingItem?.id === item.id ? ' dragging-source' : '');
    node.innerHTML = renderItemSvg(item);
    this.bindItemInteractions(node, item);
    slotEl.appendChild(node);
  }

  private bindItemInteractions(el: HTMLElement, item: GameItem): void {
    el.addEventListener('pointerenter', () => {
      if (!this.draggingItem && this.tooltipEl) {
        this.tooltipEl.textContent = `${item.name} — arraste para uma Mão, Bolsa ou Slot`;
      }
    });

    el.addEventListener('pointerdown', (event) => {
      // Aceita tanto botão esquerdo (0) quanto botão direito (2) para agilidade!
      if (event.button !== 0 && event.button !== 2) return;
      event.preventDefault();
      event.stopPropagation();

      this.pointerX = event.clientX;
      this.pointerY = event.clientY;
      this.startDrag(item);
    });
  }

  private startDrag(item: GameItem): void {
    this.draggingItem = item;
    if (this.tooltipEl) {
      this.tooltipEl.textContent = `Segurando: ${item.name} — solte na Mão Esquerda, Direita, Bolsa ou Slot`;
    }

    if (this.dragGhostEl) {
      this.dragGhostEl.hidden = false;
      this.dragGhostEl.innerHTML = renderItemSvg(item);
      this.updateDragGhostPosition();
    }

    this.renderItems();
    this.updateStickArmVisual();
    this.highlightHoveredDropZone();
  }

  private finishDrag(): void {
    const item = this.draggingItem;
    this.draggingItem = null;

    if (this.dragGhostEl) {
      this.dragGhostEl.hidden = true;
      this.dragGhostEl.innerHTML = '';
    }
    this.clearDropHighlights();

    if (item) {
      if (this.isPointerInside(this.leftSlotEl)) {
        this.inventory.equipToHand(item.id, 'LEFT');
      } else if (this.isPointerInside(this.rightSlotEl)) {
        this.inventory.equipToHand(item.id, 'RIGHT');
      } else if (this.isPointerInside(this.quiverSlotEl)) {
        this.inventory.moveToQuiverSlot(item.id);
      } else {
        let droppedInQuick = false;
        for (let i = 0; i < this.quickSlotEls.length; i++) {
          if (this.isPointerInside(this.quickSlotEls[i])) {
            this.inventory.moveToQuickSlot(item.id, i);
            droppedInQuick = true;
            break;
          }
        }

        if (!droppedInQuick && this.bagDropEl && this.isPointerInside(this.bagDropEl)) {
          const rect = this.bagDropEl.getBoundingClientRect();
          const relX = (this.pointerX - rect.left) / rect.width;
          const relY = (this.pointerY - rect.top) / rect.height;
          this.inventory.moveToBag(item.id, relX, relY);
        }
      }
    }

    if (this.tooltipEl) {
      this.tooltipEl.textContent =
        'Arraste itens com o braço para equipar · Q (em jogo) dropa a mão ativa';
    }

    this.renderItems();
    this.updateStickArmVisual();
  }

  private isPointerInside(el: HTMLElement | null): boolean {
    if (!el) return false;
    const rect = el.getBoundingClientRect();
    return (
      this.pointerX >= rect.left &&
      this.pointerX <= rect.right &&
      this.pointerY >= rect.top &&
      this.pointerY <= rect.bottom
    );
  }

  private clearDropHighlights(): void {
    this.leftSlotEl?.classList.remove('drop-hover');
    this.rightSlotEl?.classList.remove('drop-hover');
    this.quiverSlotEl?.classList.remove('drop-hover');
    this.bagDropEl?.classList.remove('drop-hover');
    for (const s of this.quickSlotEls) s.classList.remove('drop-hover');
  }

  private highlightHoveredDropZone(): void {
    this.clearDropHighlights();
    if (!this.draggingItem) return;

    if (this.isPointerInside(this.leftSlotEl)) {
      this.leftSlotEl?.classList.add('drop-hover');
    } else if (this.isPointerInside(this.rightSlotEl)) {
      this.rightSlotEl?.classList.add('drop-hover');
    } else if (this.isPointerInside(this.quiverSlotEl) && this.draggingItem.kind === 'QUIVER') {
      this.quiverSlotEl?.classList.add('drop-hover');
    } else {
      for (const s of this.quickSlotEls) {
        if (this.isPointerInside(s)) {
          s.classList.add('drop-hover');
          return;
        }
      }
      if (this.isPointerInside(this.bagDropEl)) {
        this.bagDropEl?.classList.add('drop-hover');
      }
    }
  }

  private updateDragGhostPosition(): void {
    if (!this.dragGhostEl || !this.boardEl || !this.draggingItem) return;
    const rect = this.boardEl.getBoundingClientRect();
    const x = this.pointerX - rect.left;
    const y = this.pointerY - rect.top;
    this.dragGhostEl.style.left = `${x}px`;
    this.dragGhostEl.style.top = `${y}px`;
  }

  /**
   * Desenha o braço/mão palito preta do personagem saindo do canto superior direito
   * do inventário e alcançando a posição exata do cursor — com os 3 dedinhos
   * abrindo livremente ou fechando/agarrando quando o jogador segura um item!
   */
  private updateStickArmVisual(): void {
    if (!this.handSvgEl || !this.boardEl) return;
    const rect = this.boardEl.getBoundingClientRect();
    const w = Math.max(1, rect.width);
    const h = Math.max(1, rect.height);

    // Origem fixa do braço no canto superior direito (como na arte do Inventário!)
    const originX = w * 0.94;
    const originY = -12;

    const targetX = this.pointerX - rect.left;
    const targetY = this.pointerY - rect.top;

    // Ângulo do pulso vindo do canto superior direito até o cursor
    const dx = targetX - originX;
    const dy = targetY - originY;
    const ang = Math.atan2(dy, dx);

    // Dedinhos fecham (spread menor) quando agarrando um item!
    const grabbing = this.draggingItem !== null;
    const fingerLen = grabbing ? 22 : 30;
    const spread = grabbing ? 0.24 : 0.44;

    const fingerAngles = [ang - spread, ang, ang + spread];
    const fingersSvg = fingerAngles
      .map((fa) => {
        const midX = targetX + Math.cos(fa) * (fingerLen * 0.55);
        const midY = targetY + Math.sin(fa) * (fingerLen * 0.55);
        const tipX = midX + Math.cos(fa + (grabbing ? 0.25 : 0.08)) * (fingerLen * 0.52);
        const tipY = midY + Math.sin(fa + (grabbing ? 0.25 : 0.08)) * (fingerLen * 0.52);
        return `<path d="M${targetX.toFixed(1)} ${targetY.toFixed(1)} L${midX.toFixed(1)} ${midY.toFixed(1)} L${tipX.toFixed(1)} ${tipY.toFixed(1)}"
                      stroke="#111111" stroke-width="6.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`;
      })
      .join('');

    this.handSvgEl.setAttribute('viewBox', `0 0 ${w.toFixed(0)} ${h.toFixed(0)}`);
    this.handSvgEl.innerHTML = `
      <line x1="${originX.toFixed(1)}" y1="${originY.toFixed(1)}"
            x2="${targetX.toFixed(1)}" y2="${targetY.toFixed(1)}"
            stroke="#111111" stroke-width="11" stroke-linecap="round"/>
      <circle cx="${targetX.toFixed(1)}" cy="${targetY.toFixed(1)}" r="6" fill="#111111"/>
      ${fingersSvg}
    `;
  }
}
