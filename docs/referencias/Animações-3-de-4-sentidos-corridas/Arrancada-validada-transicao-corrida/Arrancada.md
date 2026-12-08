# Arrancada — Transição Exponencial (Parado → Sprint 100%)

Animação curta de arranque projetada para a ativação de corrida por clique único na tecla **Shift**: elimina o salto instantâneo do estado estático (`Idle`) para o sprint máximo, construindo velocidade de forma exponencial com inclinação acentuada pela força de impulso, balanço lateral do tronco a cada passada e emenda matemática exata (`u = 0,0`) na corrida já validada.

---

## 1. Contrato de Conexão para o Gravi (Engine do Jogo)

| Parâmetro | Valor | Motivo |
|---|---|---|
| Duração do clipe (`T_START`) | **`0,76 s`** (`46 frames @ 60 fps`) | Arrancada curta, responsiva e explosiva |
| Pose inicial (`t = 0,00 s`) | `H = 98,0`, `lean = 3°`, pés planos (`±15, 0, -5/+6`) | **Idêntica** ao fim de `Parada-transicao-suave-validada` |
| Velocidade instantânea `v(s)` | `cadenceNorm(s) × strideAmp(s)` | Curva exponencial suave $C^1$ (`0% → 100%`, sem degrau) |
| Fase final de entrega (`t = 0,76 s`) | **`u = 1,0000 ≡ 0,0000`**, `du/dt = 1 / 0,48` | Permite iniciar `SprintCycle` / `SprintCircular` exatamente em `u = 0,0` com **zero tranco** |
| Direções suportadas | 8 direções (`0°` a `315°`, passo `45°`) | Compatível com movimentação `W, A, S, D` em câmera 3D `26°` |

---

## 2. Linha do Tempo Biomecânica (6 Quadros do Esboço)

| Janela | Tempo (`60 fps`) | Velocidade | O que acontece no corpo |
|---|---|---|---|
| **1 · Parado (Idle)** | `0,00 s` (`f0`) | `0%` | Corpo ereto (`lean = 3°`), quadril em `H = 98`, braços soltos ao lado do corpo |
| **2 · Quebra de Inércia** | `0,04–0,20 s` (`f2–f12`) | `1% → 6%` | Tronco pende para frente (`12° → 25°`), joelhos flexionam (`H ≈ 85`), calcanhares levantam e braços iniciam o pêndulo oposto |
| **3 · 1ª Passada Explosiva** | `0,20–0,42 s` (`f12–f25`) | `8% → 34%` | Pé direito empurra forte para trás (1º jato de poeira), joelho esquerdo sobe alto à frente, tronco inclina `~45°` e balança lateralmente (`+45%` de ganho de *sway*) |
| **4 · Pico de Força (Over-lean)** | `0,42–0,60 s` (`f25–f36`) | `34% → 78%` | Pé esquerdo planta e empurra com máxima aceleração (2º jato de poeira); tronco pende **além** do sprint estável (`~50°` de *over-lean*) e contra-balança para o lado oposto |
| **5 · Entrada em Voo** | `0,60–0,74 s` (`f36–f44`) | `78% → 98%` | Passada abre totalmente (`xF = 55`, `xB = 57`), braços abrem na amplitude de sprint e os dois pés deixam o chão |
| **6 · Conexão Sprint 100%** | `0,76 s` (`f45 → f46`) | `100%` | Inclinação estabiliza em `47°`, balanço lateral retorna ao ganho padrão e entrega exatamente `u = 0,0` do ciclo de corrida validado |

---

## 3. Física da Aceleração Exponencial

Em vez de escalar tudo linearmente (o que deixa o arranque mecânico), a velocidade resulta do produto real entre **cadência das passadas** e **amplitude da passada**:

$$s = \operatorname{clamp}\!\left(\frac{t}{0{,}76},\,0,\,1\right)$$

$$\operatorname{cadence}(s) = \operatorname{smoothstep}\!\left(0,\,1,\,s^{p_{\text{cad}}}\right), \qquad \operatorname{amp}(s) = \operatorname{smoothstep}\!\left(0,\,1,\,s^{1{,}05}\right)$$

$$v(s) = V_{\text{sprint}} \cdot \operatorname{cadence}(s) \cdot \operatorname{amp}(s)$$

- $p_{\text{cad}} \approx 0{,}8633$ é calculado numericamente para garantir que $\int_0^{0{,}76} \frac{\operatorname{cadence}(t/0{,}76)}{0{,}48}\,dt = 0{,}86$, levando `u` de `0,14` exatamente até **`1,0000 ≡ 0,0000`**.
- **Progressão resultante**: `0%` (`0,00s`) → `1%` (`0,12s`) → `8%` (`0,25s`) → `27%` (`0,38s`) → `55%` (`0,50s`) → `84%` (`0,62s`) → `98%` (`0,71s`) → `100%` (`0,76s`).

---

## 4. Balanço Lateral durante o Arranque

O balanço lateral do quadril (`hipLx`), rolagem pélvica (`hipRoll`), deslocamento do tronco (`torsoLat`), rotação/inclinação dos ombros (`shRoll`, `shYaw`) e balanço da cabeça (`headLat`, `headRoll`) recebem um reforço dinâmico de até **`+45%`** durante as duas primeiras passadas explosivas (`swayGain = sm(0.08, 0.38, s) * (1 + 0.45 * driveBoost)`), diminuindo suavemente até `1,0×` no instante exato da entrada no sprint contínuo.

---

## 5. Arquivos Relacionados

- **Hub Interativo**: `Arrancada-transicao-corrida/Arrancada.html` (inclui modo `Só Arrancada (0,76s)` e modo `Arrancada + Sprint (1,24s)` para conferir visualmente a emenda).
- **Remotion**: `Remotion/my-video/src/SprintStart.tsx` (composições `ArrancadaCorrida` e `ArrancadaComSprint` em `Root.tsx`).
