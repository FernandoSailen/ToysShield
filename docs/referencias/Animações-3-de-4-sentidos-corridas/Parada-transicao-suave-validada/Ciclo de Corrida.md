# Parada e Recomposição (`Sprint → Idle`) em Todas as 8 Direções

Animação final da aba de **MOVIMENTAÇÃO**: elimina o corte brusco ("piscar" para estático) quando o jogador solta `W`, `A`, `S` ou `D`, entregando desaceleração com peso, passo curto de recomposição e um **Idle vivo respirando** — reutilizando o mesmo corpo 3D e a bússola de 8 direções (`W, WD, D, SD, S, SA, A, WA`) da corrida circular validada.

## Os 4 Atos da Parada (150 frames · `2,40 s`)

| Ato | Tempo | Frames | Velocidade | O que acontece na biomecânica |
|---|---|---:|---|---|
| **1. Sprint validado** | `0,00 s → 0,48 s` | `0..29` | `100%` | 1 ciclo completo idêntico ao sprint validado na direção escolhida |
| **2. Desaceleração suave** | `0,48 s → 0,96 s` | `30..59` | `100% → 0%` | Ao soltar a tecla, o pé da frente amortece (`+64`) levantando poeira leve no sentido do deslocamento, o pé de trás apoia (`-18`), o quadril absorve (`67,5 px`), o tronco inclina levemente para trás (`-13°`) e os braços equilibram a inércia |
| **3. Recomposição ("Se recompor")** | `0,96 s → 1,48 s` | `60..91` | `0%` | O pé da frente **sobe num passo curto em arco (`14,5 px`) e recolhe** para uma base equilibrada (`+6` / `-5`); o quadril sobe suavemente para a altura ereta atlética (`98 px`, micro-flexão natural nos joelhos); o tronco faz uma leve descida de fôlego (`+9°`) antes de aprumar (`+3°`); os braços caem para os lados com balanço pendular natural |
| **4. Idle vivo (respirando)** | `1,48 s → 2,40 s` | `92..149` | `0%` | Duas respirações pós-sprint com amortecimento gradual (ombros sobem levemente, braços e cabeça acompanham o fôlego), assentando num Idle calmo e pronto para ação |

## Conexão no Jogo (Máquina de Estados Completa de Movimentação)

Com este módulo, o ciclo completo da aba **MOVIMENTAÇÃO** fica fechado:
1. **Tecla mantida** → Sprint validado (`W, WD, D, SD, S, SA, A, WA`).
2. **Troca de direção suave (`|Δθ| < 150°`)** → `Corrida-validada-circular` (emenda direta na mesma fase `u`).
3. **Inversão oposta (`|Δθ| ≥ 150°`: `D → A`, `W → S`, `S → W`)** → `Frenada-validada-mudanca-de-sentido` (`< 0,8 s` com giro 3D).
4. **Soltar todas as teclas** → **`Parada (Sprint → Idle)`** na direção atual `yaw` (`0,48 s` de desaceleração + `0,52 s` de recomposição → loop contínuo de Idle respirando; cancelável a qualquer instante se o jogador apertar outra tecla!).
