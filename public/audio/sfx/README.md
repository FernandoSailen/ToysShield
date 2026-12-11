# Pasta de Efeitos Sonoros Reais (Pack 13/15 — ToysShield)

Coloque os seus arquivos `.mp3` nesta pasta (`public/audio/sfx/`).

## Como funciona a aleatoriedade sem repetição (Shuffle-Bag)
- Cada evento abaixo pode ter **1 ou vários arquivos `.mp3`** (ex.: `sword_clash_1.mp3`, `sword_clash_2.mp3`, `sword_clash_3.mp3`).
- O motor `SoundEffects.ts` embaralha todas as variações do evento e **garante que o mesmo som nunca repita duas vezes seguidas**, além de aplicar uma leve variação orgânica de pitch (`±4%`).
- Enquanto algum evento ainda estiver vazio (`[]`) no `manifest.json`, o jogo continua usando o som sintetizado Web Audio como fallback automático.

## Eventos suportados (chaves em `manifest.json`)
- `sword_clash` — Choque metálico Espada × Espada
- `shield_block` — Impacto / bloqueio no Escudo
- `body_hit` — Golpe acertando o corpo (espada, machado ou flecha)
- `punch_hit` — Impacto de soco ou combo no corpo
- `punch_snap` — Vento/estalo do soco no ar
- `plant_cut` — Corte de flor ou folhagem
- `pickup` — Coletar item, flecha ou agarrar/soltar tronco
- `drink_glug` — Gole bebendo poção
- `water_fill` — Enchendo garrafa com água no lago
- `buff_activated` — Poção concluída / craft alquímico concluído
- `sonic_boom` — Arrancada / estouro sônico de alta velocidade
- `bow_nock` — Travando flecha na corda do arco
- `bow_twang` — Disparo da corda do arco
- `thunder` — Trovão e raio na tempestade
- `wood_chop` — Machadada em árvore ou tronco de madeira
