# Frenada Vertical e Mudança de Sentido (`W ⇄ S`)

Sequência contínua de **150 frames (`2,40 s`)** aplicando a mesma frenagem de emergência, partículas de terra no sentido da corrida e giro 3D em **`0,74 s` (< `0,8 s`)** à corrida vertical — preservando **100% das proporções, traço e câmera 3D (`CAM_D = 430`, `pitch = 26°`)** validados na corrida vertical.

## Ambos os sentidos suportados no mesmo modelo 3D

- **`W → S` (Subindo de costas → Descendo de frente)**:
  1. **Sprint `W` (`0,00 s → 0,48 s` · `f0..f29`)**: idêntico à corrida vertical validada pelas costas.
  2. **Frenagem / Derrapagem (`0,48 s → 0,96 s` · `f30..f59`)**: leve torção de quadril em `26°` (estilo *hockey stop*) para máxima leitura da perna da frente esticada (`+82`), pé de apoio baixo atrás (`-28`), tronco inclinado para trás (`-31°`), riscos de derrapagem no chão e **partículas de terra 3D voando para frente/cima (`+Z`, no mesmo sentido da corrida)**.
  3. **Parada e Giro 3D (`0,96 s → 1,22 s` · `f60..f75`) — `0,74 s` no total**: rotação contínua em 3D (`yaw: 26° → 180°`) passando pelo perfil lateral sem cruzar pernas, com o antigo pé de freio virando a perna traseira de impulsão reta.
  4. **Arrancada e Aceleração `S` (`1,22 s → 1,92 s` · `f76..f119`)**: disparo para baixo (`-Z`, vindo na direção da câmera) levantando jato traseiro de partículas em `+Z`, acelerando suavemente até 100%.
  5. **Sprint `S` (`1,92 s → 2,40 s` · `f120..f149`)**: sprint pleno de frente na mesma cadência (`0,48 s`) com ordenação Z real (cabeça e perna avançada mais próximas da câmera).

- **`S → W` (Descendo de frente → Subindo de costas)**:
  - Rotação exata de `180°` do modelo 3D no eixo vertical (`Y`): começa no sprint descendo de frente (`-Z`), crava o freio com **partículas de terra voando para baixo/em direção à câmera (`-Z`, crescendo em perspectiva no mesmo sentido da corrida)**, gira em 3D em `0,74 s` e dispara para cima chegando exatamente na corrida vertical validada pelas costas (`W`).

## Preservação fiel do personagem

- Comprimentos idênticos: `L1 = 53`, `L2 = 51`, `FOOT = 14`, `TORSO = 64`, `HX = 21`, `HY = 20`, `UA = 40`, `FA = 32`, `HIP_W = 14`, `SH_W = 21`.
- Mesma câmera elevada (`CAM_D = 430`, `CAM_PITCH = 26°`, `Y_FOCUS = 68`), ordenação Z segmento a segmento, sombra dinâmica no chão e pista sincronizada pela integral exata de velocidade (`GROUND_Z`).
