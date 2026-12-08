# Arco e Flecha — Sistema de Controle por Mouse (220° + Força ao Centro)

Animação 3D e especificação de estados para o sistema de **Arco e Flecha controlado pelo mouse**, mantendo exatamente as mesmas proporções corporais e câmera (`CAM_D = 430`, `CAM_PITCH = 26°`) das demais sessões de movimentação e combate.

---

## 1. Máquina de Estados & Condições

| Estado | Mão do Arco (Esq.) | Mão Livre (Dir.) | Transições |
|---|---|---|---|
| **1 · Arco Vazio (`empty`)** | **Esticada para baixo** apontando o arco à frente do pé (`downDir = [0.48, -0.87]`) | Relaxada ao lado do corpo | Clique do mouse → `nock_arc` (`0°`) |
| **2 · Saque & Arco 220° (`nock_arc`)** | Mantém o arco baixo nos joelhos aguardando encaixe | Vai **atrás da cabeça** na aljava (`0°`) e percorre arco horário por cima até os joelhos (`220°`) | **Antes de `220°`**: inverter trajeto (baixo → cima) devolve à aljava (`empty`). **Ao completar `220°`**: trava (`LOCK`) → `raise` (sem volta!) |
| **3 · Elevação (`raise`)** | Sobe mantendo o braço esticado com a munição já travada na corda | Acompanha o ponto de encaixe da corda | Completa elevação → `armed` |
| **4 · Mira & Força (`armed`)** | **Sempre esticada** (`70,8 px`) acompanhando o ângulo do mouse | Livre na corda: quanto mais o mouse se aproxima do **centro do personagem** (`r: 145 → 42 px`), mais puxa a corda até o rosto (`drawTension: 0% → 100%`), envergando a madeira | Clique / soltar disparo → `release` |
| **5 · Disparo (`release`)** | Leve recuo para cima + vibração da corda (*twang* amortecido) | Recuo limpo para trás (*follow-through*) | Pós-disparo sem munição → `empty` |

---

## 2. Munições Suportadas pelo Arco

Para evitar que o jogador sinta necessidade de estar sempre com as mãos vazias:

1. **1 a 4 Flechas simultâneas**: encaixadas na mesma corda e disparadas em leque simétrico ajustável até **`30°`** (`-15°` a `+15°` no máximo).
2. **Poção (Frasco Alquímico)**: acoplada na corda e arremessada em parábola balística com explosão/respingo ao tocar o solo.
3. **Espada**: a própria espada do jogo encaixada pelo cabo na corda do arco, exigindo tremor máximo de tensão (`1,8×`) e lançada girando pelo ar.

---

## 3. Abas do Hub Interativo (`Arco e Flecha.html`)

1. **`1 · Armar 220° → Mirar → Força → Disparo`**: demonstra o ciclo completo com cursor virtual e disparo real da munição escolhida.
2. **`2 · Cancelar (Devolver à Aljava)`**: desce até `~158°` (antes do *lock* de `220°`) e reverte de baixo para cima devolvendo a flecha à aljava.
3. **`3 · Mira + Puxar p/ Centro (Força)`**: foca no braço do arco sempre esticado acompanhando o ângulo enquanto o mouse recua para o centro tensionando a corda (`0% → 100%`).
4. **`4 · Testar com Seu Mouse (Interativo!)`**: sandbox jogável direto no navegador para testar a sensação do arco de `220°`, o cancelamento, a mira + força ao centro e os disparos com 4 flechas (`30°`), Poção e Espada!

---

## 4. Composições no Remotion (`Remotion/my-video/src/BowCombat.tsx`)

Registradas em `Root.tsx` dentro da pasta `SessaoAtaque`:
- `ArcoCicloCompleto220` (`mode: "full_cycle"`, `150` frames @ `60 fps`)
- `ArcoCancelarAljava` (`mode: "cancel"`, `110` frames @ `60 fps`)
- `ArcoMiraForcaCentro` (`mode: "aim_tension"`, `140` frames @ `60 fps`)
- `ArcoQuatroFlechas30` (`mode: "full_cycle"`, `ammo: "arrow4"`, `spreadDeg: 30`, `150` frames @ `60 fps`)
