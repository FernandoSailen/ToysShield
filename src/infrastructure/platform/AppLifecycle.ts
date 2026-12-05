/**
 * ============================================================================
 * ARQUIVO: src/infrastructure/platform/AppLifecycle.ts
 * CAMADA: infrastructure/platform (Ciclo de Vida da Aplicação / Desktop .exe)
 * RESPONSABILIDADE: Orquestrar o salvamento seguro antes de encerrar o jogo
 *                   (botão "Sair do Jogo"), suportando tanto o futuro modo
 *                   desktop (.exe via Tauri/Electron) quanto o modo navegador.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/settings/GameSettings.ts,
 *               src/infrastructure/storage/StorageManager.ts
 * - Usado por: MainMenuScreen.ts (futuro Passo 1B), main.ts
 * ============================================================================
 */

import type { GameSettings } from '../../core/settings/GameSettings.ts';
import {
  createDefaultSaveData,
  type PlayerSaveData,
  type StorageManager,
} from '../storage/StorageManager.ts';

/**
 * Interface opcional injetada quando o jogo estiver empacotado em .exe
 * (ex: ponte do Electron ou Tauri para fechar a janela nativa).
 */
interface DesktopWindowBridge {
  closeApp?: () => void;
}

/**
 * Resultado retornado ao solicitar o encerramento do jogo.
 * Permite à interface mostrar feedback claro caso o navegador impeça
 * o fechamento automático da aba.
 */
export interface ExitGameResult {
  savedAt: string;
  closedNatively: boolean;
}

export class AppLifecycle {
  private readonly storage: StorageManager;
  private readonly settings: GameSettings;
  private saveDataProvider: () => Omit<PlayerSaveData, 'savedAt'>;

  constructor(storage: StorageManager, settings: GameSettings) {
    this.storage = storage;
    this.settings = settings;

    // Provedor padrão até que o mundo jogável (Etapa 2) registre o provedor real do Player.
    this.saveDataProvider = () => {
      const existing = this.storage.loadPlayerSave() ?? createDefaultSaveData();
      return {
        playerPosition: existing.playerPosition,
        dualMouseValidated: existing.dualMouseValidated,
      };
    };
  }

  /**
   * Permite que a camada de jogo registre como extrair o estado mais recente
   * do jogador no momento de salvar.
   */
  public setSaveDataProvider(
    provider: () => Omit<PlayerSaveData, 'savedAt'>,
  ): void {
    this.saveDataProvider = provider;
  }

  /**
   * Executa a regra do botão "Sair do Jogo":
   * 1. Salva as configurações atuais;
   * 2. Salva o estado mais recente do jogador;
   * 3. Encerra a janela do aplicativo (no .exe fecha direto para a área de trabalho).
   */
  public saveAndExit(): ExitGameResult {
    // Passo 1 e 2: persistir configurações e progresso antes de fechar
    this.storage.saveSettings(this.settings.getSnapshot());
    const saved = this.storage.savePlayerData(this.saveDataProvider());

    // Passo 3: tentar encerramento nativo (caso esteja rodando empacotado em .exe)
    const bridge = (window as unknown as { __TOYSSHIELD_DESKTOP__?: DesktopWindowBridge })
      .__TOYSSHIELD_DESKTOP__;

    if (bridge?.closeApp) {
      bridge.closeApp();
      return { savedAt: saved.savedAt, closedNatively: true };
    }

    // No navegador, window.close() só fecha abas abertas por script.
    // Tentamos chamar mesmo assim e retornamos closedNatively = false para a UI
    // avisar o jogador que o save foi concluído com sucesso e a aba pode ser fechada.
    window.close();
    return { savedAt: saved.savedAt, closedNatively: false };
  }
}
