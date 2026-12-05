# Corrida Circular 360° — Módulo de Transição por Todos os Sentidos (`W, A, S, D`)

Módulo unificado de corrida em círculo contínuo de **240 frames (`1,92 s` = 4 ciclos completos de 60 frames)** mantendo **exatamente o mesmo corpo, proporções, cadência (`0,48 s`) e câmera 3D (`CAM_D = 430`, `pitch = 26°`)** de todas as animações validadas.

## Por que `240 frames = 4 × 60 frames` facilita a conexão de frames no jogo

Cada quadrante de `90°` equivale a exatamente **1 ciclo completo de 60 frames (`u: 0 → 1`)**, garantindo que **todas as 4 direções cardinais passem em fase exata (`u = 0.00`)** e que o loop `f239 → f0` seja 100% contínuo:

| Direção | Ângulo (`yaw`) | Frame (Horário) | Frame (Anti-horário) | Fase do ciclo (`u`) | Conexão direta com módulo validado |
|---|---:|---:|---:|---:|---|
| **W ↑ (Costas)** | `0°` | `f0` | `f0` | `0.00` | `Corrida-validada-vertical` |
| **WD ↗** | `45°` | `f30` | `f210` | `0.50` | Diagonal nordeste (transição `W ⇄ D`) |
| **D → (Direita)** | `90°` | `f60` | `f180` | `0.00` | `Corrida-Validada-horizontal` (direita) |
| **SD ↘** | `135°` | `f90` | `f150` | `0.50` | Diagonal sudeste (transição `D ⇄ S`) |
| **S ↓ (Frente)** | `180°` | `f120` | `f120` | `0.00` | Sprint frontal (descendo) |
| **SA ↙** | `225°` | `f150` | `f90` | `0.50` | Diagonal sudoeste (transição `S ⇄ A`) |
| **A ← (Esquerda)** | `270°` | `f180` | `f60` | `0.00` | `Corrida-Validada-horizontal` (esquerda) |
| **WA ↖** | `315°` | `f210` | `f30` | `0.50` | Diagonal noroeste (transição `A ⇄ W`) |

## Como o corpo permanece idêntico ao longo dos 360°

- **Corpo único em 3D**: `L1 = 53`, `L2 = 51`, `FOOT = 14`, `TORSO = 64`, `HX = 21`, `HY = 20`, `UA = 40`, `FA = 32`, `HIP_W = 14`, `SH_W = 21`.
- **Inclinação centrípeta na curva (`11°`, opcional via botão)**: inclina suavemente todo o corpo para dentro da curva em torno do contato do pé no chão (`y = 0`), com antecipação leve do olhar e dos joelhos para dentro do arco. Desligando a inclinação, você obtém uma rotação neutra de 360° pronta para recortar sprites de transição.
- **Pista circular sem escorregamento**: raio físico exato `R_TRACK = (4 × V) / 2π ≈ 237,7 px`, fazendo as travessas radiais passarem sob o pé de apoio exatamente na velocidade tangencial `V`.
- **Modo `Travar ângulo atual` + Bússola 8 direções**: permite clicar em qualquer cardinal ou diagonal (`W, WD, D, SD, S, SA, A, WA`) e inspecionar o ciclo de 60 frames travado exatamente naquele ângulo.

## Regra prática de conexão no jogo (`W, A, S, D`)

1. Ao mudar de uma direção atual `θ_atual` para uma nova direção alvo `θ_alvo` (ex.: `W → D` ou `W → WD`):
   - Se `|Δθ| >= 150°` (inversão oposta, como `D → A` ou `W → S`): acione os módulos de **Frenada + Giro 3D (`< 0,8 s`)**.
   - Se `|Δθ| < 150°` (curva suave ou diagonal): avance o ângulo `yaw` na velocidade angular da corrida circular (`187,5°/s`, mantendo o mesmo `u` atual do ciclo de passada!) e conecte diretamente no frame equivalente da corrida reta quando `yaw == θ_alvo`.
