# Transição de Parada e Mudança de Lado (`D → A`) — Missão 2/3

Sequência contínua de **150 frames (`2,40 s`)** conectando o sprint validado para a direita a uma frenagem agressiva com derrapagem, fragmentos do solo voando no mesmo sentido, giro 3D de 180° em **0,74 s** (`< 0,8 s`) e arrancada explosiva para a esquerda até atingir 100% da velocidade e ritmo do sprint validado.

## Estrutura dos 5 Atos

| Ato | Tempo | Frames | Velocidade | O que acontece na biomecânica |
|---|---|---:|---|---|
| **1. Sprint Direita** | `0,00 s → 0,48 s` | `0..29` | `+100% →` | 1 ciclo completo idêntico ao sprint validado (Missão 1) |
| **2. Frenagem / Derrapagem** | `0,48 s → 0,96 s` | `30..59` | `+100% → 0%` | Pé da frente trava esticado (`x = +82`, calcanhar no chão e ponta para cima); pé de trás desce para apoiar (`x = -26`); quadril abaixa (`59,5 px`); tronco inclina para trás (`-31°`); braços abrem para equilíbrio; **fragmentos do solo voam para a direita (`+x`, mesmo sentido do deslocamento)** |
| **3. Parada e Giro 3D** | `0,96 s → 1,22 s` | `60..75` | `0% → -32% ←` | **Total desde o início da freada: `0,74 s` (< `0,8 s`)**. Pés permanecem plantados sem teleporte enquanto o corpo gira em 3D (`yaw: 0° → 180°`, abrindo o peito para a câmera em `90°` com IK 3D de joelho e troca suave de profundidade frente/trás). O antigo pé de freio vira a perna traseira de impulsão reta (`+67`), e o antigo pé de apoio levanta como joelho de ataque à esquerda |
| **4. Arrancada e Aceleração** | `1,22 s → 1,92 s` | `76..119` | `-32% → -100% ←` | Empurrão explosivo (com pequeno jato de fragmentos atrás do pé de impulso), inclinação profunda de arrancada (`-55° → -47°`) e rampa suave de cadência e amplitude |
| **5. Sprint Esquerda (100%)** | `1,92 s → 2,40 s` | `120..149` | `-100% ←` | 1 ciclo completo idêntico ao sprint validado, agora na direção esquerda |

## Impressão 3D em Mundo 2D durante o Giro (`yaw: 0° → 180°`)

- **IK 3D de 2 ossos**: o plano de dobra do joelho acompanha o vetor frontal 3D `F = (cos(yaw), 0, sin(yaw))`. Em `yaw = 0°` e `180°`, reproduz exatamente a IK 2D validada; em `yaw = 90°`, os joelhos dobram na direção da câmera com escorço real, sem cruzar pernas e sem "espelhamento chapado".
- **Troca automática de camadas (Z-sort)**: os ombros e quadris possuem largura lateral em Z (`±10 px` / `±7 px`); ao cruzar `90°`, os membros que estavam atrás passam suavemente para a camada frontal.

## Integração no Jogo (Troca rápida `D → A` antes de parar)

Quando o jogador soltar `D` e pressionar `A` enquanto `vx > v_skid_threshold`:
1. O controlador entra no estado **`SKID_TURN`** preservando a velocidade atual `vx` (se já estiver parcialmente desacelerado, entra no meio da curva de frenagem `k = 1 - (vx / V_MAX)^(1/1.65)`, encurtando automaticamente o tempo de derrapagem!).
2. Atingindo `|vx| ≈ 0`, executa o **`PIVOT_3D`** (`0,26 s`) e passa diretamente para **`ACCEL_LEFT`** → **`SPRINT_LEFT`**.
3. O deslocamento do chão no visualizador usa a integral exata da curva de velocidade (`GROUND_X`), mantendo o pé de apoio sem deslizamento no sprint e fazendo o piso frear progressivamente durante a derrapagem.
