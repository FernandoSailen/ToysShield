# Machado de Duas Mãos, Árvore & Combate — Especificação Completa (Para o Gravi)

Atualização completa da mecânica do **Machado de Duas Mãos**, ciclo da árvore (derrubada lenta, regeneração em 10s, descascamento em 3×10 e divisão em 2 toras), combate contra NPC e balanceamento generoso de stamina ao carregar toras.

---

## 1. Manuseio Correto do Machado (2 Mãos · Ponta do Cabo · Gume 100% à Frente)

| Regra | Valor / Comportamento |
|---|---|
| **Empunhadura na ponta do cabo** | Mão esquerda em **`2 px`** da base do cabo (`butt`) e mão direita em **`15 px`** (`78 px` de comprimento total → máxima alavanca!) |
| **Gume 100% à frente** | Normal da lâmina sempre perpendicular no sentido horário do arco (`bladeDir = [cos θ, -sin θ, 0]`): o fio nunca inverte nem fica de costas! |
| **Ângulo mínimo de golpe válido** | **`200°` a `230°`** de rotação contínua do mouse/braços (animação calibrada em `215°–226°`: de `-135°` atrás das costas até `+84°..+114°` no impacto!) |
| **Peso e Delay (Timing Pesado)** | Preparo longo (`0%–44%`), descida explosiva (`44%–58%`), *hitstop* / cravada pesada (`58%–74%`) e retorno deliberado (`74%–100%`) |

---

## 2. Árvore: Entalhe Triangular, Regeneração (10s) & Queda Lenta

1. **Derrubada (`10` ataques completos de `200°–230°`)**:
   - Cada golpe aprofunda o entalhe triangular claro (`#dbb88c`) no tronco contínuo.
   - **Regeneração em `10,0 s`**: se o jogador parar de bater antes da 10ª machadada, inicia um cronômetro de **`10 segundos`**; ao atingir `10 s` sem novos golpes, o entalhe fecha suavemente e a árvore volta a `100%` de integridade.
2. **Queda Lenta e Pesada (`~2,5 segundos`)**:
   - `0,0–0,6 s`: estalo inicial lento (`0° → 12°`) soltando lascas da cunha;
   - `0,6–2,1 s`: queda por gravidade pesada (`12° → 88°`);
   - `2,1–2,5 s`: impacto no chão com nuvem de poeira, folhas e leve quique, deixando o **toco + árvore caída com as 3 sessões de folhas**.

---

## 3. Descascamento em 3 Fases (3×10) + Divisão do Tronco em 2 (10×)

| Fase | Alvo | Ataques Válidos (`200°–230°`) | Resultado |
|---|---|---|---|
| **Fase 1** | 1ª Sessão de Folhas (Base) | **10 ataques completos** (Machado ou Espada) | Remove a camada de folhas da base |
| **Fase 2** | 2ª Sessão de Folhas (Meio) | **10 ataques completos** (Machado ou Espada) | Remove a camada de folhas do meio |
| **Fase 3** | 3ª Sessão de Folhas (Copa) | **10 ataques completos** (Machado ou Espada) | Remove a copa; sobra **só o tronco inteiro limpo** |
| **Fase 4** | Centro do Tronco Limpo | **10 ataques completos** (Machado ou Espada) | Abre entalhe central e **divide o tronco em 2 toras menores** |

---

## 4. Combate Machado × NPC & Stamina Generosa para Carregar Toras

- **Dano do Machado aos NPCs**:
  - Ao completar um golpe válido de **`200°–230°`** e conectar o gume no NPC: aplica **dano pesado (`-58 HP` / `100% → 42%`)**, `4 frames` de *hitstop*, clarão vermelho, faíscas e recuo violento da base de guarda.
- **Gasto Generoso de Stamina ao Carregar Toras** (ajuste para o Gravi no código do jogo):
  - **Dreno ao caminhar carregando 1 tora dividida**: **`2,5% / s`** (permite carregar uma tora por **`~40 segundos`** contínuos em vez de esgotar em poucos segundos!).
  - **Parado segurando a tora**: **`0% / s`** (não drena stamina se o jogador parar para respirar).
  - **Regeneração ao soltar a tora**: **`18% / s`** após `0,8 s`.

---

## 5. Arquivos & Composições Remotion

- **Hub Interativo**: `Machado-Duas-Maos-Arvore/Machado e Arvore.html` (4 abas + submodos de Regeneração 10s, 3×10 Sessões, Partir em 2 e Machado × NPC).
- **Remotion**: `Remotion/my-video/src/AxeWoodcutting.tsx` (`MachadoDerrubarArvore`, `MachadoRegeneracao10s`, `MachadoDescascarSessao`, `MachadoPartirTroncoEm2`, `MachadoCombateNPC`, `MachadoGiro360` em `Root.tsx`).
