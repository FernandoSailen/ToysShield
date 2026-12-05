/**
 * ============================================================================
 * ARQUIVO: src/infrastructure/storage/StorageManager.ts
 * CAMADA: infrastructure/storage (Ponte com Armazenamento Local)
 * RESPONSABILIDADE: Salvar e carregar do disco/navegador as configurações do
 *                   jogador e os dados do último save da sessão.
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: src/core/settings/GameSettings.ts
 * - Usado por: AppLifecycle.ts, main.ts
 * ============================================================================
 */

import {
  createDefaultSettings,
  type GameSettingsData,
} from '../../core/settings/GameSettings.ts';

/**
 * Estrutura inicial do último save do jogador.
 * Crescerá nas próximas etapas para incluir inventário, posição no mapa,
 * stamina e equipamentos nas duas mãos.
 */
export interface PlayerSaveData {
  /** Data/hora ISO do último salvamento realizado */
  savedAt: string;
  /** Posição do boneco no mapa 2D */
  playerPosition: {
    x: number;
    y: number;
  };
  /** Indica se o jogador já passou pela validação dos dois botões no Play */
  dualMouseValidated: boolean;
}

const SETTINGS_STORAGE_KEY = 'toysshield_settings_v1';
const SAVE_STORAGE_KEY = 'toysshield_last_save_v1';

/**
 * Cria um save inicial limpo para um jogador entrando pela primeira vez.
 */
export function createDefaultSaveData(): PlayerSaveData {
  return {
    savedAt: new Date().toISOString(),
    playerPosition: { x: 0, y: 0 },
    dualMouseValidated: false,
  };
}

/**
 * Gerenciador de persistência local.
 * Hoje utiliza localStorage (instantâneo no navegador e também suportado em
 * WebViews do Tauri/Electron). No futuro pode ser facilmente trocado por
 * arquivo JSON nativo ou sincronização em nuvem sem tocar na camada core/.
 */
export class StorageManager {
  /**
   * Carrega as configurações salvas. Se não existirem ou estiverem corrompidas,
   * retorna os valores padrão sem travar o jogo.
   */
  public loadSettings(): GameSettingsData {
    try {
      const raw = window.localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) {
        return createDefaultSettings();
      }
      return JSON.parse(raw) as GameSettingsData;
    } catch (error) {
      console.warn('[StorageManager] Falha ao ler configurações, usando padrão.', error);
      return createDefaultSettings();
    }
  }

  /**
   * Persiste as configurações atuais do jogador.
   */
  public saveSettings(settings: GameSettingsData): void {
    try {
      window.localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
    } catch (error) {
      console.error('[StorageManager] Falha ao salvar configurações.', error);
    }
  }

  /**
   * Carrega o último save do jogador (ou null se ainda não houver save).
   */
  public loadPlayerSave(): PlayerSaveData | null {
    try {
      const raw = window.localStorage.getItem(SAVE_STORAGE_KEY);
      if (!raw) {
        return null;
      }
      return JSON.parse(raw) as PlayerSaveData;
    } catch (error) {
      console.warn('[StorageManager] Falha ao ler último save.', error);
      return null;
    }
  }

  /**
   * Salva o progresso atual do jogador atualizando automaticamente o carimbo de data/hora.
   */
  public savePlayerData(data: Omit<PlayerSaveData, 'savedAt'>): PlayerSaveData {
    const payload: PlayerSaveData = {
      ...data,
      savedAt: new Date().toISOString(),
    };

    try {
      window.localStorage.setItem(SAVE_STORAGE_KEY, JSON.stringify(payload));
    } catch (error) {
      console.error('[StorageManager] Falha ao gravar save do jogador.', error);
    }

    return payload;
  }
}
