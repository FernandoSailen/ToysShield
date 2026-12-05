/**
 * ============================================================================
 * ARQUIVO: src/state/screens/PlayingScreen.ts
 * CAMADA: state/screens (Tela do Mundo em Tempo Real)
 * RESPONSABILIDADE: Hospedar o mundo jogável contínuo (sem fim de jogo) e o
 *                   Menu ESC em tempo real (NUNCA pausa o mundo atrás).
 *                   Nesta Etapa 1B apresenta o campo verde suave + boneco de
 *                   palito na escala da arte de referência, pronto para
 *                   receber movimento WASD e as 3 animações validadas na Etapa 2.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/settings/GameSettings.ts,
 *               src/infrastructure/platform/AppLifecycle.ts,
 *               src/presentation/renderer/MenuBackgroundRenderer.ts,
 *               src/state/ScreenState.ts,
 *               src/state/screens/SettingsScreen.ts
 * - Usado por: src/main.ts
 * ============================================================================
 */

import type { GameSettings } from '../../core/settings/GameSettings.ts';
import type { AppLifecycle } from '../../infrastructure/platform/AppLifecycle.ts';
import type { MenuBackgroundRenderer } from '../../presentation/renderer/MenuBackgroundRenderer.ts';
import type { ScreenContext, ScreenId, ScreenState } from '../ScreenState.ts';
import { mountSettingsControls } from './SettingsScreen.ts';

type EscOverlayMode = 'CLOSED' | 'MENU' | 'SETTINGS';

export class PlayingScreen implements ScreenState {
  public readonly id: ScreenId = 'PLAYING';

  private readonly settings: GameSettings;
  private readonly background: MenuBackgroundRenderer;
  private readonly appLifecycle: AppLifecycle;

  private overlayMode: EscOverlayMode = 'CLOSED';
  private overlayRoot: HTMLDivElement | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;
  private elapsed = 0;

  constructor(
    settings: GameSettings,
    background: MenuBackgroundRenderer,
    appLifecycle: AppLifecycle,
  ) {
    this.settings = settings;
    this.background = background;
    this.appLifecycle = appLifecycle;
  }

  public enter(context: ScreenContext): void {
    this.overlayMode = 'CLOSED';
    this.elapsed = 0;

    // Barra superior discreta para sinalizar os atalhos ativos em tempo real
    const hud = document.createElement('div');
    hud.className = 'hud-top-bar';
    hud.innerHTML = `
      <span class="hud-pill">ToysShield · Mundo em Tempo Real</span>
      <span class="hud-pill">ESC: Menu · (Etapa 2: WASD + Animações)</span>
    `;
    context.uiLayer.appendChild(hud);

    // Container dedicado ao overlay do Menu ESC (fica oculto quando fechado)
    this.overlayRoot = document.createElement('div');
    context.uiLayer.appendChild(this.overlayRoot);

    this.keydownHandler = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }

      // Alterna o Menu ESC em tempo real sem nunca pausar update() ou render()
      if (this.overlayMode === 'CLOSED') {
        this.setOverlayMode('MENU', context);
      } else if (this.overlayMode === 'SETTINGS') {
        this.setOverlayMode('MENU', context);
      } else {
        this.setOverlayMode('CLOSED', context);
      }
    };

    window.addEventListener('keydown', this.keydownHandler);
  }

  public exit(_context: ScreenContext): void {
    if (this.keydownHandler) {
      window.removeEventListener('keydown', this.keydownHandler);
      this.keydownHandler = null;
    }
    this.overlayRoot = null;
    this.overlayMode = 'CLOSED';
  }

  /**
   * Regra de Ouro (Tempo Real Absoluto):
   * Mesmo com o Menu ESC ou Configurações abertos, a simulação continua viva!
   */
  public update(dt: number, _context: ScreenContext): void {
    this.elapsed += dt;
    this.background.update(dt);
  }

  public render(context: ScreenContext): void {
    const { ctx, canvas } = context;
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;

    // 1. Campo verde suave com grama e vento vivos
    this.background.render(ctx, width, height);

    // 2. Bonequinho de palito preto no centro (escala distante fiel à arte de Ambiente)
    this.renderPlaceholderStickman(ctx, width * 0.5, height * 0.52);
  }

  /**
   * Desenha o boneco de palito na escala distante da arte de referência
   * até substituirmos pelo motor completo de movimento e animações na Etapa 2.
   */
  private renderPlaceholderStickman(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
  ): void {
    const breath = Math.sin(this.elapsed * 2.6) * 1.1;

    ctx.save();
    ctx.translate(x, y);

    // Sombra suave no chão
    ctx.fillStyle = 'rgba(22, 36, 20, 0.25)';
    ctx.beginPath();
    ctx.ellipse(0, 2, 11, 3.2, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = '#111111';
    ctx.fillStyle = '#111111';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Pernas
    ctx.beginPath();
    ctx.moveTo(0, -14 + breath * 0.4);
    ctx.lineTo(-5, -1);
    ctx.lineTo(-8, 0);
    ctx.moveTo(0, -14 + breath * 0.4);
    ctx.lineTo(5, -1);
    ctx.lineTo(8, 0);
    ctx.stroke();

    // Tronco
    ctx.beginPath();
    ctx.moveTo(0, -14 + breath * 0.4);
    ctx.lineTo(0, -30 + breath);
    ctx.stroke();

    // Braços relaxados em guarda neutra
    ctx.beginPath();
    ctx.moveTo(0, -28 + breath);
    ctx.lineTo(-9, -15 + breath * 0.8);
    ctx.moveTo(0, -28 + breath);
    ctx.lineTo(9, -15 + breath * 0.8);
    ctx.stroke();

    // Cabeça preta preenchida como na arte distante do Ambiente
    ctx.beginPath();
    ctx.arc(0, -36 + breath, 5.2, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  /**
   * Monta ou limpa o overlay do Menu ESC em tempo real.
   */
  private setOverlayMode(mode: EscOverlayMode, context: ScreenContext): void {
    this.overlayMode = mode;
    if (!this.overlayRoot) {
      return;
    }

    this.overlayRoot.innerHTML = '';

    if (mode === 'CLOSED') {
      return;
    }

    const backdrop = document.createElement('div');
    backdrop.className = 'esc-overlay-backdrop';

    if (mode === 'MENU') {
      backdrop.innerHTML = `
        <section class="parchment-card ui-panel">
          <header class="metal-banner">
            <h2 class="section-title">MENU (TEMPO REAL)</h2>
            <p class="game-subtitle">O mundo continua ativo atrás deste menu</p>
          </header>
          <div class="menu-actions">
            <button type="button" class="btn" id="esc-resume">
              <span>Continuar</span>
              <span>ESC</span>
            </button>
            <button type="button" class="btn" id="esc-settings">
              <span>Configurações</span>
              <span>Ajuste ao vivo</span>
            </button>
            <button type="button" class="btn" id="esc-main-menu">
              <span>Voltar à Tela Inicial</span>
              <span>Menu Principal</span>
            </button>
            <button type="button" class="btn btn-danger" id="esc-exit">
              <span>Sair do Jogo</span>
              <span>Salvar e encerrar</span>
            </button>
          </div>
          <p class="status-note" id="esc-feedback" hidden></p>
        </section>
      `;

      backdrop.querySelector<HTMLButtonElement>('#esc-resume')!.addEventListener('click', () => {
        this.setOverlayMode('CLOSED', context);
      });

      backdrop.querySelector<HTMLButtonElement>('#esc-settings')!.addEventListener('click', () => {
        this.setOverlayMode('SETTINGS', context);
      });

      backdrop.querySelector<HTMLButtonElement>('#esc-main-menu')!.addEventListener('click', () => {
        context.navigateTo('MAIN_MENU');
      });

      const feedback = backdrop.querySelector<HTMLParagraphElement>('#esc-feedback')!;
      backdrop.querySelector<HTMLButtonElement>('#esc-exit')!.addEventListener('click', () => {
        const result = this.appLifecycle.saveAndExit();
        if (!result.closedNatively) {
          const formattedTime = new Date(result.savedAt).toLocaleTimeString('pt-BR');
          feedback.hidden = false;
          feedback.textContent =
            `Save gravado às ${formattedTime}. No navegador você já pode fechar a aba com segurança.`;
        }
      });
    } else if (mode === 'SETTINGS') {
      backdrop.innerHTML = `
        <section class="parchment-card wide ui-panel">
          <header class="metal-banner">
            <h2 class="section-title">CONFIGURAÇÕES (AO VIVO)</h2>
          </header>
          <div id="esc-settings-host"></div>
          <div class="btn-row">
            <button type="button" class="btn" id="esc-settings-reset">Restaurar Padrão</button>
            <button type="button" class="btn" id="esc-settings-back">Voltar ao Menu</button>
          </div>
        </section>
      `;

      const host = backdrop.querySelector<HTMLDivElement>('#esc-settings-host')!;
      mountSettingsControls(host, this.settings);

      backdrop
        .querySelector<HTMLButtonElement>('#esc-settings-reset')!
        .addEventListener('click', () => {
          this.settings.resetToDefaults();
          mountSettingsControls(host, this.settings);
        });

      backdrop
        .querySelector<HTMLButtonElement>('#esc-settings-back')!
        .addEventListener('click', () => {
          this.setOverlayMode('MENU', context);
        });
    }

    this.overlayRoot.appendChild(backdrop);
  }
}
