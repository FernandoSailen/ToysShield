/**
 * ============================================================================
 * ARQUIVO: src/core/settings/GameSettings.ts
 * CAMADA: core/settings (Simulação Pura / Domínio)
 * RESPONSABILIDADE: Guardar, validar e notificar mudanças nas configurações
 *                   do jogador (sensibilidades das mãos, volumes e efeitos
 *                   visuais desativáveis).
 *
 * VERTICALIDADE DE DEPENDÊNCIAS:
 * - Depende de: (nenhuma — módulo puro de domínio, sem HTML/Canvas/Storage)
 * - Usado por: StorageManager.ts, SettingsScreen.ts, InputManager (futuro),
 *              Renderers e Effects (futuro)
 * ============================================================================
 */

/**
 * Chaves de efeitos visuais que o jogador pode ligar/desligar individualmente
 * para conforto visual ou desempenho extremo.
 */
export interface VisualEffectsSettings {
  /** Movimento das folhas / hastes de grama reagindo ao jogador e ao vento */
  grassMotion: boolean;
  /** Vibração de tela (screen shake) em choques de espada e impactos */
  screenShake: boolean;
  /** Partículas e faixas visuais representando as rajadas de vento */
  windVisuals: boolean;
  /** Faíscas de fogo geradas quando espadas se chocam em alta velocidade */
  clashSparks: boolean;
  /** Vinheta periférica suave durante a rotação da câmera (protocolo anti-tontura) */
  cameraComfortVignette: boolean;
  /** Efeitos climáticos dinâmicos: chuvas, respingos e relâmpagos (Pack 6/13) */
  weatherEffects: boolean;
  /** Exibe ou oculta os painéis de telemetria/atalhos (UI do sistema) no jogo */
  systemUi: boolean;
  /** Modo Desenvolvedor: exibe controles manipuláveis na tela (somente quando systemUi está ativo!) */
  developerMode: boolean;
}

/**
 * Opções configuráveis de tecla para a mecânica de Agachar (Etapa 6.4).
 * - 'BOTH': aceita Barra de Espaço e tecla C (padrão);
 * - 'Space': somente Barra de Espaço;
 * - 'KeyC': somente tecla C.
 */
export type CrouchKeyBinding = 'BOTH' | 'Space' | 'KeyC';
export type BowDrawDirection = 'OUTWARD' | 'INWARD';
export type CameraRotationMode = 'SCROLL' | 'SHIELD_AUTO' | 'OFF';

/**
 * Estrutura pura (serializável em JSON) com todas as preferências do jogo.
 */
export interface GameSettingsData {
  /** Sensibilidade independente da Mão Esquerda (0.2 a 3.0, padrão 1.0) */
  leftHandSensitivity: number;
  /** Sensibilidade independente da Mão Direita (0.2 a 3.0, padrão 1.0) */
  rightHandSensitivity: number;
  /** Volume dos efeitos sonoros do jogo (0.0 a 1.0) */
  sfxVolume: number;
  /** Volume da música criada para o jogo (0.0 a 1.0) */
  musicVolume: number;
  /** Tecla configurável para Agachar (Espaço, C ou Ambas) */
  crouchKey: CrouchKeyBinding;
  /** Sentido da puxada do arco: OUTWARD (tracejado -> maior) ou INWARD (maior -> tracejado) */
  bowDrawDirection: BowDrawDirection;
  /** Rotação de câmera 2.5D (Pack 4/13 + IHC acessibilidade): SCROLL, SHIELD_AUTO ou OFF */
  cameraRotationMode: CameraRotationMode;
  /** Passo angular em graus por clique do scroll (15° a 90°, padrão 45°) */
  cameraRotationStepDeg: number;
  /** Resposta/suavidade da rotação (0.15 = inércia pesada e lenta, 1.00 = resposta seca/linear) */
  cameraRotationSmoothness: number;
  /** Chaves individuais dos efeitos visuais e pós-processamento */
  visuals: VisualEffectsSettings;
}

/** Tipo de função ouvinte chamada sempre que alguma configuração muda */
export type SettingsListener = (snapshot: Readonly<GameSettingsData>) => void;

/**
 * Limita um número dentro de um intervalo seguro [min, max].
 * Usado para garantir que valores inválidos (ou saves alterados manualmente)
 * nunca quebrem o jogo.
 */
function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Retorna uma cópia nova dos valores padrão de fábrica do ToysShield.
 */
export function createDefaultSettings(): GameSettingsData {
  return {
    leftHandSensitivity: 1.0,
    rightHandSensitivity: 1.0,
    sfxVolume: 0.8,
    musicVolume: 0.6,
    crouchKey: 'BOTH',
    bowDrawDirection: 'OUTWARD',
    cameraRotationMode: 'SCROLL',
    cameraRotationStepDeg: 45,
    cameraRotationSmoothness: 0.55,
    visuals: {
      grassMotion: true,
      screenShake: true,
      windVisuals: true,
      clashSparks: true,
      cameraComfortVignette: true,
      weatherEffects: true,
      systemUi: true,
      developerMode: false,
    },
  };
}

/**
 * Classe OO responsável por gerenciar o estado das configurações em memória.
 * Qualquer camada (UI, Render, Áudio, Storage) pode se inscrever para reagir
 * em tempo real às alterações feitas pelo jogador.
 */
export class GameSettings {
  private data: GameSettingsData;
  private readonly listeners = new Set<SettingsListener>();

  constructor(initialData?: Partial<GameSettingsData>) {
    this.data = this.sanitize(initialData);
  }

  /**
   * Garante que todos os campos existam e estejam dentro de limites válidos,
   * preenchendo eventuais campos ausentes com o valor padrão.
   */
  private sanitize(raw?: Partial<GameSettingsData>): GameSettingsData {
    const defaults = createDefaultSettings();
    const rawVisuals = raw?.visuals;

    return {
      leftHandSensitivity: clamp(
        typeof raw?.leftHandSensitivity === 'number'
          ? raw.leftHandSensitivity
          : defaults.leftHandSensitivity,
        0.2,
        3.0,
      ),
      rightHandSensitivity: clamp(
        typeof raw?.rightHandSensitivity === 'number'
          ? raw.rightHandSensitivity
          : defaults.rightHandSensitivity,
        0.2,
        3.0,
      ),
      sfxVolume: clamp(
        typeof raw?.sfxVolume === 'number' ? raw.sfxVolume : defaults.sfxVolume,
        0,
        1,
      ),
      musicVolume: clamp(
        typeof raw?.musicVolume === 'number'
          ? raw.musicVolume
          : defaults.musicVolume,
        0,
        1,
      ),
      crouchKey:
        raw?.crouchKey === 'Space' || raw?.crouchKey === 'KeyC' || raw?.crouchKey === 'BOTH'
          ? raw.crouchKey
          : defaults.crouchKey,
      bowDrawDirection:
        raw?.bowDrawDirection === 'OUTWARD' || raw?.bowDrawDirection === 'INWARD'
          ? raw.bowDrawDirection
          : defaults.bowDrawDirection,
      cameraRotationMode:
        raw?.cameraRotationMode === 'SCROLL' ||
        raw?.cameraRotationMode === 'SHIELD_AUTO' ||
        raw?.cameraRotationMode === 'OFF'
          ? raw.cameraRotationMode
          : defaults.cameraRotationMode,
      cameraRotationStepDeg: clamp(
        typeof raw?.cameraRotationStepDeg === 'number'
          ? raw.cameraRotationStepDeg
          : defaults.cameraRotationStepDeg,
        15,
        90,
      ),
      cameraRotationSmoothness: clamp(
        typeof raw?.cameraRotationSmoothness === 'number'
          ? raw.cameraRotationSmoothness
          : defaults.cameraRotationSmoothness,
        0.15,
        1.0,
      ),
      visuals: {
        grassMotion:
          typeof rawVisuals?.grassMotion === 'boolean'
            ? rawVisuals.grassMotion
            : defaults.visuals.grassMotion,
        screenShake:
          typeof rawVisuals?.screenShake === 'boolean'
            ? rawVisuals.screenShake
            : defaults.visuals.screenShake,
        windVisuals:
          typeof rawVisuals?.windVisuals === 'boolean'
            ? rawVisuals.windVisuals
            : defaults.visuals.windVisuals,
        clashSparks:
          typeof rawVisuals?.clashSparks === 'boolean'
            ? rawVisuals.clashSparks
            : defaults.visuals.clashSparks,
        cameraComfortVignette:
          typeof rawVisuals?.cameraComfortVignette === 'boolean'
            ? rawVisuals.cameraComfortVignette
            : defaults.visuals.cameraComfortVignette,
        weatherEffects:
          typeof rawVisuals?.weatherEffects === 'boolean'
            ? rawVisuals.weatherEffects
            : defaults.visuals.weatherEffects,
        systemUi:
          typeof rawVisuals?.systemUi === 'boolean'
            ? rawVisuals.systemUi
            : defaults.visuals.systemUi,
        developerMode:
          typeof rawVisuals?.developerMode === 'boolean'
            ? rawVisuals.developerMode
            : defaults.visuals.developerMode,
      },
    };
  }

  /**
   * Retorna uma cópia segura (snapshot) dos dados atuais para leitura.
   */
  public getSnapshot(): GameSettingsData {
    return {
      ...this.data,
      visuals: { ...this.data.visuals },
    };
  }

  public setLeftHandSensitivity(value: number): void {
    this.data.leftHandSensitivity = clamp(value, 0.2, 3.0);
    this.notify();
  }

  public setRightHandSensitivity(value: number): void {
    this.data.rightHandSensitivity = clamp(value, 0.2, 3.0);
    this.notify();
  }

  public setSfxVolume(value: number): void {
    this.data.sfxVolume = clamp(value, 0, 1);
    this.notify();
  }

  public setMusicVolume(value: number): void {
    this.data.musicVolume = clamp(value, 0, 1);
    this.notify();
  }

  public setCrouchKey(binding: CrouchKeyBinding): void {
    this.data.crouchKey = binding;
    this.notify();
  }

  public setBowDrawDirection(direction: BowDrawDirection): void {
    this.data.bowDrawDirection = direction;
    this.notify();
  }

  public setCameraRotationMode(mode: CameraRotationMode): void {
    this.data.cameraRotationMode = mode;
    this.notify();
  }

  public setCameraRotationStepDeg(deg: number): void {
    this.data.cameraRotationStepDeg = clamp(Math.round(deg), 15, 90);
    this.notify();
  }

  public setCameraRotationSmoothness(value: number): void {
    this.data.cameraRotationSmoothness = clamp(value, 0.15, 1.0);
    this.notify();
  }

  public setVisualEffect(
    key: keyof VisualEffectsSettings,
    enabled: boolean,
  ): void {
    this.data.visuals[key] = enabled;
    this.notify();
  }

  /**
   * Restaura todas as opções para o padrão inicial e avisa os ouvintes.
   */
  public resetToDefaults(): void {
    this.data = createDefaultSettings();
    this.notify();
  }

  /**
   * Inscreve um ouvinte para ser notificado sempre que qualquer opção mudar.
   * Retorna uma função para cancelar a inscrição com segurança.
   */
  public subscribe(listener: SettingsListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    const snapshot = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
  }
}
