/**
 * ============================================================================
 * ARQUIVO: src/presentation/ui/PauseMenuOverlay.ts
 * CAMADA: presentation/ui (Overlay do Menu ESC e Configurações ao Vivo)
 * RESPONSABILIDADE: Renderizar os painéis modais em tempo real do Menu ESC e
 *                   das Configurações ao vivo sem poluir PlayingScreen.ts.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/settings/GameSettings.ts,
 *               src/infrastructure/platform/AppLifecycle.ts,
 *               src/state/screens/SettingsScreen.ts
 * - Usado por: PlayingScreen.ts
 * ============================================================================
 */

import type { GameSettings } from '../../core/settings/GameSettings.ts';
import type { AppLifecycle } from '../../infrastructure/platform/AppLifecycle.ts';
import { mountSettingsControls } from '../../state/screens/SettingsScreen.ts';

export interface PauseMenuCallbacks {
  onResume: () => void;
  onOpenSettings: () => void;
  onBackToMenu: () => void;
  onGoToMainMenu: () => void;
}

export class PauseMenuOverlay {
  public mountMenu(
    host: HTMLElement,
    appLifecycle: AppLifecycle,
    callbacks: PauseMenuCallbacks,
  ): void {
    const backdrop = document.createElement('div');
    backdrop.className = 'esc-overlay-backdrop';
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
            <span>Salvar e sair para o menu</span>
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
      callbacks.onResume();
    });
    backdrop.querySelector<HTMLButtonElement>('#esc-settings')!.addEventListener('click', () => {
      callbacks.onOpenSettings();
    });
    backdrop.querySelector<HTMLButtonElement>('#esc-main-menu')!.addEventListener('click', () => {
      callbacks.onGoToMainMenu();
    });

    const feedback = backdrop.querySelector<HTMLParagraphElement>('#esc-feedback')!;
    backdrop.querySelector<HTMLButtonElement>('#esc-exit')!.addEventListener('click', () => {
      const result = appLifecycle.saveAndExit();
      if (!result.closedNatively) {
        const formattedTime = new Date(result.savedAt).toLocaleTimeString('pt-BR');
        feedback.hidden = false;
        feedback.textContent =
          `Save gravado às ${formattedTime}. No navegador você já pode fechar a aba com segurança.`;
      }
    });

    host.appendChild(backdrop);
  }

  public mountSettings(
    host: HTMLElement,
    settings: GameSettings,
    onBackToMenu: () => void,
  ): void {
    const backdrop = document.createElement('div');
    backdrop.className = 'esc-overlay-backdrop';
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

    const formHost = backdrop.querySelector<HTMLDivElement>('#esc-settings-host')!;
    mountSettingsControls(formHost, settings);

    backdrop
      .querySelector<HTMLButtonElement>('#esc-settings-reset')!
      .addEventListener('click', () => {
        settings.resetToDefaults();
        mountSettingsControls(formHost, settings);
      });

    backdrop
      .querySelector<HTMLButtonElement>('#esc-settings-back')!
      .addEventListener('click', () => {
        onBackToMenu();
      });

    host.appendChild(backdrop);
  }
}
