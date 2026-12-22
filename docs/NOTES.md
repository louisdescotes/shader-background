# Notes : ce qui marche / ce qui ne marche pas

Journal vivant des apprentissages sur les shaders de fonds d'écran. Chaque entrée dit **d'où vient la preuve** :
`[mesuré]` = mesuré sur les images de référence, `[rendu]` = vérifié sur un rendu, `[recherche]` = issu de la doc / du code d'outils existants, `[à vérifier]` = pas encore testé dans notre shader.

Références étudiées (2026-12-22) : R1 violet qui tombe du haut, R2 jet crème/orange/bleu depuis la gauche, R3 rouge/orange depuis la droite, R4 cramoisi/rose/blanc qui monte du bas.

---

## 1. Le principe : comment ces images sont fabriquées

**Hypothèse retenue (deux analyses indépendantes convergent) :**

1. **Un seul champ scalaire lisse** (une « forme de lumière » déformée par du bruit, étirée ~2,5× dans le sens du flux).
2. **Un déplacement par ligne** le long du flux : `uv += dir * A * fbm(across, along/8)`. Chaque ligne est *décalée*, pas floutée.
   C'est l'équivalent d'un filtre Displace / Turbulent Displace d'After Effects piloté par un bruit fractal très étiré.
3. **Un dégradé (gradient map)** qui transforme ce scalaire en couleur.

### ✅ Ce qui marche

- **Un champ + une rampe de couleur** donne automatiquement des couches emboîtées dans le bon ordre (noir → sombre → moyen → cœur). `[mesuré]` 94–97 % de la couleur est prévisible depuis la seule luminance (R1, R3, R4).
- **Les stries n'apparaissent que là où le champ varie dans le sens du flux.** Dans les zones plates, il n'y a aucune strie. `[mesuré]` L'énergie des stries passe de 0,7 à 15/255 quand le gradient augmente. C'est exactement ce que produit un déplacement : contraste d'une strie ≈ pente × décalage.
- **Le déplacement par ligne** plutôt que le flou. `[mesuré]` Dans R3, la longueur d'une ligne et la douceur de son bord sont décorrélées (r = 0,08), alors qu'un flou les lierait (r = 0,41 dans notre rendu).
- **Le bruit de décalage multi-échelle** : 4–5 octaves, longueurs d'onde ~8 → 250 px (sur 2000 px), gain ~0,65, total ±50–100 px. `[mesuré]` Des bandes grossières (~160 px, contraste 6–39/255) avec de fines lignes dedans (~20 px, contraste 2,5–5/255).
- **Un bruit qui évolue aussi le long du flux** (anisotropie ~8:1). Les stries se décorrèlent après 100–200 px. `[mesuré]`
- **Bords latéraux nets, pointes douces.** Les bords parallèles au flux font 30–120 px, ceux en face du flux 200–290 px. On l'obtient en **étirant le champ** dans le sens du flux, pas en moyennant. `[mesuré]`
- **Un biais « Wind »** : la plupart des lignes courtes, quelques-unes très longues (`pow(L, 2.2)` sur la longueur). `[recherche]` Algorithme Wind de GIMP/GEGL : 75 % des lignes jusqu'à `strength`, 25 % jusqu'à 4×.
- **Le champ en pré-passe basse résolution** (`buffer` dans `ShaderDef`), avec la passe principale qui ne fait que lire la texture. `[rendu]` On passe de 21 ms à 3 ms par image en 1440×900 sur M4.
- **Des valeurs par ligne animées par phase** (`sin(hash + t)`) plutôt que re-hachées dans le temps, pour éviter que les lignes « sautent ». `[recherche]`

### ❌ Ce qui ne marche pas

- **Le flou par moyenne/max sur 20 échantillons** (notre version actuelle). Les pointes deviennent trop longues et molles : 417 px contre 86 dans R2. `[mesuré]`
- **Un bruit de longueur à une seule fréquence**, avec une longueur d'onde sous ~15 px. Les dents sont « tremblotantes » et ça ressemble à des ondulations sinus. `[mesuré]` Dans les réfs, la dérive du bord n'est que de ~6 px par ligne, corrélée sur ~10 lignes.
- **Une texture de lignes multipliée sur toute l'image** (`streakTexture`). Les intérieurs deviennent bruités et uniformes, alors que les réfs n'en ont pas. `[mesuré]`
- **Le pixel sorting.** Il détruit les formes et coûte O(N) passes. `[recherche]`
- **Le feedback / l'advection d'une image à l'autre.** Le résultat dépend de l'historique, donc les exports ne sont pas reproductibles. `[recherche]`
- **Des cellules de lignes de moins de ~1,5 px.** Elles créent de l'aliasing et un scintillement en animation. `[recherche]`

---

## 2. Couleurs et dégradés

### ✅ Ce qui marche

- **Des noirs saturés** : le premier stop coloré reste à saturation maximale, même très sombre (`#000040`, `#5a001d`, `#7a0000`). `[mesuré]` Saturation HSV ≥ 0,93 jusqu'à L ≈ 0,05, avec les autres canaux à 0–1.
- **Un noir vraiment pur.** `[mesuré]` 93–99 % des pixels noirs valent exactement 0. Pas de noir relevé.
- **Une luminance qui monte strictement** d'un stop à l'autre. Un creux crée des anneaux, des stops à L égal font de l'aplat. `[rendu]`
- **Des stops sur les arêtes du cube RGB** : un primaire assombri, puis un primaire plein (`#ff0000`, `#9400f6`, `#f60a60`), puis un seul canal qui monte vers le cœur. `[mesuré]`
- **Une teinte qui glisse vers le chaud en s'éclaircissant** (rouge → orange → pêche, violet → magenta). `[mesuré]` R3 29° → 53°, R1 297° → 327°.
- **Un cœur blanc teinté**, pas blanc pur : `#ffeeeb` (rose), `#dcfac0` (crème-vert). `[mesuré]` `[rendu]`
- **Une chroma qui monte puis redescend** : pic (0,20–0,29) à L 0,5–0,65, cœur à L 0,90–0,97 avec une chroma de 0,02–0,07. `[rendu]`
- **Des couleurs opposées reliées par un stop pont** saturé : bleu → **lavande/rose `#da90e0`** → orange. `[mesuré]` C'est exactement le chemin de R2 : `#138afb → #9a8ef4 → #ce8ed7 → #fa8c95 → #fe9167`.
- **L'OKLCH pour créer de nouvelles palettes à gros saut de teinte** : il garde ≥ 96 % de la chroma et passe naturellement par la teinte pont. `[rendu]`
- **L'OKLab pour les rampes de teintes proches** : toe plus sombre, donc des lueurs plus nettes sur le noir. `[rendu]`
- **La surface sombre** : 55–75 % du cadre quasi noir pour un layout « jet ». `[mesuré]` R1 31 %, R2 66 %, R3 59 % ; R4, plein cadre, seulement 2,5 %.
- **Des positions de stops non uniformes** autour de `(0,2–0,3 ; 0,5–0,6 ; 0,8–0,85)`. Le corps coloré doit couvrir ~2× la surface du cœur. `[rendu]`
- **Un dither triangulaire ±1 LSB**, qui fait disparaître le banding sans relever le noir. `[rendu]`

### ❌ Ce qui ne marche pas

- **Bleu → orange en direct**, dans n'importe quel espace. En sRGB, le milieu est gris `#7f7f9e` (notre « Solar Jet » actuel). `[mesuré]` `[rendu]`
- **Le mélange en lumière linéaire.** Il n'est jamais meilleur, jusqu'à 3× pire, délave les couleurs et crée un halo brumeux. `[mesuré]` `[rendu]`
- **L'OKLCH partout.** Il gagne sur les segments qui tournent en teinte, mais il est le pire sur R2 et R4. Les arcs qui passent par le vert (rouge → vert, sarcelle → or) virent à l'olive. `[mesuré]` `[rendu]`
- **Des stops sombres grisâtres ou désaturés** (`#05054a`, `#05000a`), qui donnent un rendu enfumé. Les stops sombres ocre ou olive ne marchent pas non plus. `[mesuré]`
- **Un stop haut très saturé** (`#ff10ff` en cœur), qui fait « blob en plastique ». Un blanc teinté de la couleur opposée fait maladif. `[rendu]`
- **Les sauts de teinte > 90° entre stops voisins** en sRGB/OKLab. Jusqu'à ~60° tout va bien, 105° devient boueux, 160° gris. `[rendu]`
- **Vert, sarcelle et jaune dans les sombres** : il n'y a pas de place pour la chroma. Il faut prendre les sombres dans le bleu (pour la sarcelle) ou le bordeaux (pour l'or). `[rendu]`
- **Le grain** : les réfs n'en ont aucun. `[mesuré]` Au-delà de 0,04 sans masque, il transforme le noir en voile gris. `[rendu]` Si on en veut, il faut le masquer : `grain * smoothstep(0., .3, v)`.
- **Un cadre majoritairement en tons moyens** pour les layouts « jet » (R1–R3). `[mesuré]`

### Verdict sur l'espace d'interpolation

Les deux analyses divergent, et chacune a raison dans son cas :
- **Pour reproduire les références :** sRGB `mix`, avec 5 à 7 stops placés sur les « coins » (primaire plein, stop pont). Erreur max ≤ 0,01 ΔE_ok pour R1/R3, 0,037 pour R2 avec 6 stops.
- **Pour inventer de nouvelles palettes :** OKLCH, sauf si l'arc de teinte traverse le vert (100–160°), auquel cas on ajoute un stop pont ou on passe en OKLab.

Les deux sont dans `src/shaders/lib/color.glsl.ts` (`rampOk5(..., space)`, `rampN`).

### Palettes testées

Elles sont dans l'ordre : stop 0 → stop 4.

**Recalées sur les références** `[mesuré]`, en sRGB et stops équidistants :

| Nom | Stops | Remarque |
|---|---|---|
| Violet Fall (R1) | `#000000 #000040 #4a009c #9400f6 #fb04ff` | |
| Solar Jet (R2) | `#000000 #0040e0 #0a80ff #da90e0 #ff9645 #dcfac0` | 6 stops |
| Ember Drift (R3) | `#000000 #7a0000 #ff0000 #ff7200 #ff9650` | |
| Rose Rise (R4) | `#000000 #5a001d #f60a60 #fb7ca6 #ffeeeb` | |

**Nouvelles palettes** `[rendu]`, avec l'espace d'interpolation conseillé :

| Nom | Stops | Espace |
|---|---|---|
| Glacier | `#000000 #001449 #0067ab #2ccceb #dcf8fb` | OKLab |
| Sunset | `#000000 #1b0052 #ab0089 #fb794a #ffe3be` | OKLCH |
| Gold Leaf | `#000000 #370600 #9c5300 #edb333 #fcf2cd` | OKLab |
| Neon Orchid | `#000000 #090b68 #7927d6 #fb40ad #ffe2ee` | OKLCH |
| Infrared | `#000000 #1e003f #b00031 #f65311 #ffd9bb` | OKLCH |
| Cherenkov | `#000000 #090069 #006edc #6cd3fa #e7f9ff` | OKLab |
| Lagoon | `#000000 #001f26 #008287 #c8f4f0 #fff3d6` | OKLab |
| Aurora | `#000000 #002020 #00755d #56db8f #e4fad8` | OKLab |

---

### Système de palettes (2026-12-22)

- Une seule bibliothèque pour tous les shaders (`src/shaders/palettes.data.ts`). Chaque shader utilise les paramètres standard `paletteParams` ; c'est ce qui permet d'éviter d'avoir toujours les mêmes couleurs par preset.
- Générateur (`src/lib/paletteGen.ts`, touche `P`) : il travaille en OKLCH avec la chroma au bord du gamut et 6 modes (analogue, dérive chaude, complémentaire avec arc qui évite le vert, mono, pastel, low-key).
  - ✅ `[rendu]` 500 palettes testées : L strictement croissante et noir pur à chaque fois.
  - ❌ `[rendu]` Un stop moyen (L ≈ 0,5) dont la teinte est entre 92° et 125° donne de l'olive. Le générateur le décale vers l'ambre (70–85°).
  - ❌ `[rendu]` Sur Streak Plume, un cœur blanc avec pos3 ≈ 0,82 donne de grandes zones blanches, car le champ est souvent haut. Il faut baisser l'exposition.

- Bibliothèque étendue (agent Claude) : **40 palettes en 11 familles** (références, warm, gold, green, teal, cool, mono, duotone, pastel, neon, moody). Seulement 25 % dans le violet, bleu, rose ou rouge. Chaque palette est vérifiée numériquement (64 échantillons) et visuellement.
  - ✅ `[rendu]` Définir les stops en OKLCH à la chroma max du gamut : les stops sombres sont à 97–100 % du max, donc jamais enfumés.
  - ✅ `[rendu]` Vert et sarcelle peuvent prendre leur stop sombre dans le bleu (230–260°) avec un saut de 60–80° en OKLCH : l'arc passe par le cyan et reste propre. Un vert mono à 150° marche aussi sans emprunt (Chlorophyll, `#002d12`, C 0,07) : la règle « pas de chroma dans les verts sombres » est plus souple que prévu. Le jaune a toujours besoin d'un sombre bordeaux.
  - ✅ `[rendu]` Low-key : un cœur à L 0,66–0,72, positions (0,28 ; 0,6 ; 0,88), stop haut avec C ≥ 0,07.
  - ✅ `[rendu]` Cœur pastel : positions (0,18 ; 0,4 ; 0,66), stop pastel à L 0,86–0,90, C 0,06–0,08.
  - ✅ `[rendu]` Sarcelle → corail via un pont rose à 345° en OKLCH (arc de 135–150° par le bleu et le violet, jamais par le vert).
  - ✅ `[rendu]` Un stop haut saturé et non blanc marche pour l'ambre (Lantern). Le look « blob plastique » est propre au magenta et au violet.
  - ❌ `[rendu]` Des palettes d'une même famille de teinte se ressemblent dans la lueur, même avec une chroma ou des positions différentes. Sous ~0,035 de distance moyenne OKLab, ce sont des doublons : **3 palettes max par famille**, et la variété doit venir de la teinte, de la plage de luminosité ou d'une structure duotone.
  - ❌ `[rendu]` Les verts et sarcelles éteints (chroma du corps < 0,10) convergent tous vers le même vert d'eau.
  - ⚠️ `[rendu]` Une teinte qui recule en s'éclaircissant (corps vert → cœur cyan) donne un anneau vert autour d'un cœur cyan : on voit deux couleurs plutôt qu'une lueur.

### Modes de ton : N&B, Full noir, Full blanc, Encre (2026-12-22)

- ✅ `[rendu]` On travaille sur L en OKLab, pas sur la moyenne RGB : le N&B garde la hiérarchie de clarté de la palette (un jaune reste plus clair qu'un violet).
- ✅ `[rendu]` Full noir = `L × level` (≈ 0,28) en gardant un peu de chroma proportionnelle : ça reste lisible comme un fond sombre, sans devenir gris.
- ❌ `[rendu]` Pour Full blanc et Encre, une inversion directe `1 − L` fait apparaître le dither du quasi-noir en points gris et rend dures les bordures où le champ est coupé. ✅ La correction est un pied `1 − pow(L, 1,6) × level` qui écrase les très faibles valeurs : fond blanc propre et dégradés doux (vérifié sur Ribbon Flow, Eclipse Halo, Silk Dunes, Prism Rays).
- ✅ `[mesuré]` Passe en demi-float RGBA, +2 ms/image en 2880×1800 (3,5 → 5,5 ms). Elle est sautée en mode Couleur.

## 3. À faire / à vérifier

Règle commune confirmée par les 3 layouts Astra `[rendu]` : **champ en demi-résolution dans le buffer + 1 ou 2 lectures de texture en pleine résolution + éléments nets (silhouettes) calculés en pleine résolution**, pour 2–3 ms/image en Retina. Il faut aussi compresser les hautes lumières (au-dessus de ~0,8–0,85) plutôt que les écrêter, et masquer le dither pour garder le noir pur.

- [ ] `[à vérifier]` Remplacer le flou 20 échantillons de Streak Plume par un déplacement + une queue courte (max sur 3–4 échantillons ≤ 30 px).
- [ ] `[à vérifier]` Remplacer le bruit de longueur `n1*n2` par un fbm sur l'axe transverse (fréquence de base 6–10 par hauteur d'écran, 4–5 octaves, gain 0,65), qui dépend aussi de `q.x * 0,12`.
- [ ] `[à vérifier]` Mettre `streakTexture` à 0 et `grain` à 0 (ou masqué), et appliquer les palettes recalées.
- [ ] `[à vérifier]` Réduire `edge` à ~0,08–0,12 pour des bords latéraux plus nets.

---

## 4. Journal des layouts

Une entrée par nouveau shader : idée, ce qui a marché, ce qui a raté.

- **Streak Plume** (2026-12-22) : panache depuis un bord + étirement par ligne. Marche pour la composition générale. Points faibles : pointes trop molles, lignes trop régulières, voir §1.
- **Silk Dunes** (2026-12-22, agent Astra) : 3 à 6 plis de lumière empilés, chacun éclairé par sa crête. Le buffer contient à la fois le paysage et la carte de déplacement ; la passe principale fait 2 lectures de texture. ~2 ms/image en 2880×1800. Presets : Afterglow, Polar Night, Fuchsia Veil, Gilded Sand. Exports reproductibles (deux exports 4K à t=4 identiques à l'octet).
  - ✅ `[rendu]` Déplacement : 5 octaves, anisotropie ~8,3:1, gain 0,62–0,68, amplitude 0,065–0,085. Les silhouettes restent lisses et les pentes se cassent en stries.
  - ✅ `[rendu]` Une crête en gaussienne étroite (exposant ~18) sur un corps en exponentielle, avec une décroissance 4,5× plus rapide au-dessus de la crête, donne la profondeur.
  - ✅ `[rendu]` Couper le champ sous 0,026 et masquer le dither garde 38–40 % de noir pur.
  - ❌ `[rendu]` Crête trop large (exposant 2,8) : on dirait du flou. Trop fine (exposant 32 + décroissance 6×) : plis durs et filiformes.
  - ❌ `[rendu]` Sur des couches denses, un déplacement de 0,08 avec un gain de 0,68 fait des zigzags gênants. Passer à 0,065 et 0,62 corrige.
  - ❌ `[rendu]` Le seed décide où tombe le point focal. Il faut le choisir pour que la lumière principale ne finisse pas collée au bord du cadre.
- **Eclipse Halo** (2026-12-22, agent Astra) : disque sombre entouré d'une couronne ou d'un croissant, avec des rayons radiaux obtenus par déplacement en coordonnées polaires. Le buffer demi-résolution contient la couronne déplacée ; la silhouette du disque est calculée en pleine résolution dans la passe principale. 1,7–2,9 ms/image en 2880×1800. Presets : Totality, Rose Horizon, Polar Night, Afterglow. 42–51 % de noir pur en 4K.
  - ✅ `[rendu]` Rayons : fréquences angulaires 9–13, gain 0,66–0,72 par octave, fréquence radiale ×0,12 pour garder des rayons allongés.
  - ✅ `[rendu]` Pas de couture à l'angle ±π : utiliser un bruit angulaire périodique (indices de grille repliés modulo la période).
  - ✅ `[rendu]` Une silhouette nette calculée en pleine résolution par-dessus un champ demi-résolution donne un bord net pour un coût nul.
  - ✅ `[rendu]` Une compression des hautes lumières à partir de 0,85 garde du détail dans les cœurs lumineux.
  - ❌ `[rendu]` Plafonner brutalement la longueur des rayons crée des coins plats très visibles. Il faut une enveloppe douce, de 0,58 à 2,5× la portée de la couronne.
  - ❌ `[rendu]` Une portée et une exposition trop fortes (1,03 / 1,24) donnent un cœur blanc énorme. 0,68 / 1,14 corrige.
  - ❌ `[rendu]` Un sujet trop décentré vers un bord (centre à −0,21) est coupé en format téléphone. Il faut tester aussi en portrait (−0,09 marche dans les deux formats).
- **Aurora Curtains** (2026-12-22, agent Astra) : 3 voiles superposés avec des plis déformés, des bords lumineux et un déplacement par colonne sur 5 octaves. Le buffer demi-résolution est plafonné à 1440 px ; la passe principale fait 1 lecture de texture. 1,8–2,5 ms/image en 2880×1800. Presets : Polar Night, Orchid Rain, Rose Tide, Blue Hour. 25–36 % de noir pur.
  - Verdict visuel : les stries verticales sont bien dans l'esprit des références, mais **les plis de rideau se lisent mal**. On voit des taches étirées plutôt que des voiles, et les dents sont un peu grossières. À retravailler (voile plus fin, bord inférieur plus net, moins d'amplitude).
  - ✅ `[rendu]` Stries verticales : 5 octaves, fréquence 9–10, lacunarité 2,13, gain 0,63–0,70, déplacement 0,04–0,065.
  - ✅ `[rendu]` Une décroissance asymétrique donne l'aspect « suspendu » : `exp2` avec un coefficient de 3,4 au-dessus de l'ourlet, 40 en dessous, et 90 pour le liseré lumineux.
  - ✅ `[rendu]` Compresser les hautes lumières au-dessus de 0,8 évite les aplats blancs là où les voiles se superposent. Le clip dur ne marche pas.
  - ❌ `[rendu]` Un déplacement fort (0,095–0,105) avec des pics étroits donne des puits isolés et déchiquetés.
  - ❌ `[rendu]` Une déformation de phase des plis à 0,86 avec un ourlet d'amplitude 0,20 donne des silhouettes de montagnes répétitives. 0,62 / 0,145 corrige en partie.
- **Ribbon Flow** (2026-12-22, agent Astra) : 1 à 3 rubans de soie qui se tordent le long de courbes lisses. Les parties vues de profil deviennent des lignes fines et brillantes ; un déplacement sur 5 octaves crée des fibres le long du ruban. 1,9–2,3 ms/image en 2880×1800. Presets : Orchid Twist (Neon Orchid), Gold Thread (Gold Leaf), Jade Weave (Aurora), Ice Cascade (Glacier). Testé aussi avec Solar Jet, Violet Fall, Ember Drift et Sunset. 42–55 % de noir pur.
  - ✅ `[rendu]` Fibres : 5 octaves, anisotropie 8,3:1, gain 0,65–0,68, amplitude 0,085–0,115.
  - ✅ `[rendu]` Un liseré étroit à chaque torsion garde la continuité quand la largeur projetée tend vers 0. Sans compensation, on voit des pincements sombres.
  - ✅ `[rendu]` En portrait, faire pivoter la composition garde toute la courbe visible.
  - ❌ `[rendu]` Un liseré large (0,003–0,012) donne des bords mous. 0,0025–0,0065 corrige.
  - ❌ `[rendu]` 3 rubans avec torsion 5 et écart 0,24 font une vague trop régulière. 3,25 et 0,18 donnent un rendu plus naturel.
- **Prism Rays** (2026-12-22, agent Astra) : des puits de lumière entrent en diagonale à travers des fentes irrégulières et s'ouvrent en éventail, avec un déplacement sur 5 octaves le long des rayons. 2,4–2,9 ms/image en 2880×1800. Presets : Cathedral Glass (Sunset), Honeycomb (Gold Leaf), Canopy (Aurora), Blue Shift (Cherenkov). 41–55 % de noir pur ; testé avec les 12 palettes de la bibliothèque.
  - Verdict visuel : Canopy est le plus réussi (éventail vert net). Cathedral Glass est un peu granuleux dans les rayons.
  - ✅ `[rendu]` Gain 0,67–0,74, fréquence longitudinale ×0,12, déplacement 0,115–0,165.
  - ✅ `[rendu]` Des bords de fente asymétriques et un reflet secondaire fin donnent du volume aux puits.
  - ✅ `[rendu]` Des coordonnées relatives au cadre gardent la composition en portrait.
  - ❌ `[rendu]` Des fentes symétriques (douceur `0,035 + depth × 0,085`) donnent des bandes laser plates et floues.
  - ❌ `[rendu]` Une palette dont le premier stop est clair (Solar Jet) fait tomber le noir pur à ~29 %. Pour les layouts à rayons, préférer un stop 1 très sombre.
  - ⚠️ `[rendu]` En aperçu à qualité réduite, les stries fines disparaissent (anti-aliasing volontaire près de la taille d'un pixel du buffer). Juger à l'export.
- **Ink Bloom** et **Contour Glow** (2026-12-22, agents Astra) : **rejetés par l'utilisateur** et supprimés. Ink Bloom = encre/fumée lumineuse dans l'eau ; Contour Glow = courbes de niveau lumineuses façon carte topographique.
  - ❌ `[goût]` L'utilisateur veut de l'innovation, pas une énième « lueur douce sur fond noir » ni un look de carte ou de lampe à lave. Prochaines pistes : traditions visuelles réelles (photo, impression, génératif), recherchées avant d'être codées.
  - ✅ `[rendu]` Techniques réutilisables de Contour Glow : des gradients symétriques sur 4 pixels évitent les artefacts de dérivées du half-float, et les lignes fines anti-aliasées par gradient restent nettes en pleine résolution.
- **Guilloché Plate** (2026-12-22, agent Astra) : gravure de billet de banque. Un champ de ton en demi-résolution module la **largeur de lignes** analytiques calculées en pleine résolution. Le déplacement est borné pour que les lignes ne se croisent jamais, et des hachures à 60° s'ajoutent au-dessus d'un seuil. Modes : Rosette, Relief Rulings, Crosshatch Plate. 1,7–2,9 ms/image en 2880×1800. Presets : Mint Seal (Gold Leaf), Verdigris (Sea Glass), Endless Knot (Copper), Orrery (Steel).
  - Verdict visuel : **Orrery est le meilleur à ce jour hors références** (planète gravée, très « billet »), et il est superbe en Encre. Endless Knot est bon. Les rosettes sont nettes en pleine résolution mais chargées en vignette (beaucoup de moiré à l'échelle réduite).
  - ✅ `[rendu]` Le relief vient de la largeur du trait, pas de la couleur : c'est ce qui donne l'aspect gravé, et ça marche aussi en N&B et en Encre.
  - ✅ `[rendu]` 148–193 lignes par hauteur d'écran, demi-largeur 4–46 % ; seuil de hachure 0,59.
  - ✅ `[rendu]` Une enveloppe radiale quadratique (rayon 0,34) garde le centre des rosettes propre.
  - ❌ `[rendu]` Un fort déplacement angulaire près du centre tasse les premiers anneaux. Il faut l'atténuer.
  - ⚠️ `[rendu]` En petit aperçu, la densité est plafonnée à ~4 px d'écart pour éviter la bouillie : juger à l'export.
  - Piste : technique « forme décrite par l'épaisseur de lignes parallèles » réutilisable pour d'autres sujets (portraits, typographie, paysages).
- **Kinetic Grating** (2026-12-22, agent Astra) : op art, avec des réseaux de bandes noires et claires déformées (illusion de mouvement), un damier bombé en lentille et un moiré de deux trames. Le déplacement est stocké en demi-résolution (en périodes, pas en indice absolu, pour garder la précision du half-float) ; la phase des bandes est calculée en pleine résolution avec un AA par dérivées. Modes : Current, Paired Current, Vega, Moiré. 0,8–1,6 ms/image en 2880×1800 (2,2–3 ms avec une passe de ton). Presets : Undertow (Buttercream), Counterpoint (Firefly), Vega (Lantern), Interference (Electric Cyan).
  - Verdict visuel : **Undertow est très fort**, surtout en N&B (vraie vibration optique). Le damier bombé et le moiré Interference sont réussis. Counterpoint (vert sur noir) est plus plat.
  - ✅ `[rendu]` Undertow : 51 bandes, compression 5,8×, déformation sur 1,5 période. Une compression `(c−1)/(c+1)` sur un sinus ne produit jamais d'inversion de rang.
  - ✅ `[rendu]` Bombement 0,6 avec une décroissance de lentille au carré : transition douce vers la grille.
  - ✅ `[rendu]` Deux ondes croisées dans la seconde trame du moiré donnent des bandes d'interférence fermées.
  - ❌ `[rendu]` Une compression de 2,9× au centre de la lentille étire trop. 1,55× rend l'impression de sphère.
  - ❌ `[rendu]` Une seule déformation sinusoïdale pour le moiré donne des bandes répétitives.
  - ⚠️ `[rendu]` La densité est plafonnée (périodes min. 8 px et 4 px) : en petit aperçu, il y a moins de bandes que demandé.
- Agents Astra interrompus (limite d'usage Codex) : Caustic Floor, Schlieren, Sonagraph. Leur état partiel était déjà bon (Pool Net, Karman Wake, Drawn Glass) ; repris par des agents Claude.
- **Sonagraph** (2026-12-22, agents Astra puis Claude) : spectrogramme façon Kay Sona-Graph (années 1940–50, parole et chant d'oiseau). Le temps est en x, la fréquence en y et l'énergie donne la densité d'encre en dB. On y voit des empilements d'harmoniques qui glissent, des formants, des pulsations glottiques (stries verticales), du bruit de fricative et un plancher en dB. Le buffer demi-résolution est un atlas R16F : 3 lignes temporelles (f0, vitesse de chirp, phase glottique), l'enveloppe du conduit vocal et le bruit apériodique. Les harmoniques et les pulsations sont calculées analytiquement en pleine résolution. Modes : Voix, Chant d'oiseau, Abysse (baleine). 1,5–1,8 ms/image en 2880×1800 (2,4 ms en Encre). Presets : Vowels (Honey), Starling (Matcha), Sounding (Biolume), Plosives (Infrared). 70–87 % de noir pur.
  - Verdict visuel : très lisible et « document scientifique ». En Encre, on obtient un vrai sonagramme imprimé (traits sombres sur papier) sans preset dédié.
  - ❌ `[rendu]` Un bruit de Rayleigh à une seule fenêtre (module d'un champ gaussien complexe bilinéaire) passe par zéro, donc par −∞ dB. Résultat : un réseau de veines noires partout dans le bruit et sur les harmoniques, très visible en Encre (veines blanches). C'est le « poivre et sel » rejeté.
  - ✅ `[rendu]` Une estimation multitaper (moyenne de 3 puissances indépendantes, χ² à 6 degrés de liberté, moyenne 1) garde le grain mais ne descend presque jamais sous −10 dB. Avec une interpolation smoothstep au lieu de bilinéaire, il n'y a plus de plis de grille.
  - ✅ `[rendu]` Grain anisotrope vertical : cellule de 1,6 texel buffer en temps et `max(3,2 × largeur de bande, 2,5 px)` en fréquence. Le bruit se lit comme de fines stries verticales de fricative, comme sur un vrai sonagramme large bande. Une cellule qui suit la fenêtre d'analyse en temps donnait des pavés carrés en bande étroite (Vowels).
  - ✅ `[rendu]` Le grain multiplie l'enveloppe des harmoniques à 60 % au plus : les bandes restent lisses au lieu d'être perlées.
  - ✅ `[rendu]` Un fondu de bord en dB (−0,85 × plage sur 16 % du petit côté, à gauche et à droite) dissout les syllabes coupées par le cadre dans le plancher, au lieu d'un bord dur.
  - ✅ `[rendu]` En portrait, réduire le nombre de syllabes par écran (× clamp(aspect/1,6 ; 0,55 ; 1)) : sinon, 7 cris d'oiseau tassés dans 450 px deviennent des traits verticaux illisibles.
  - ✅ `[rendu]` Une échelle en dB pivotée à mi-plage (`v = 1 + (dB + 0,5·(60 − plage))/plage`), avec l'exposition minimale relevée de 0,5 à 1. Avant, exposition 0,5 + plage 30 dB laissait 2–3 traits sur un écran noir ; exposition 4 + plage 90 noyait tout. Un genou doux au-dessus de 0,85 remplace le clamp.
  - ⚠️ `[rendu]` Fenêtre très large + 20 syllabes + glissement 2 donne des barres verticales pleines : ni harmoniques ni pulsations ne sont résolues. Le comportement est physiquement juste mais peu décoratif.
- **Raster Relief** (2026-12-22, agents Astra puis Claude) : tracés empilés avec suppression des lignes cachées, comme le graphique du pulsar CP 1919, les sismogrammes ou les « joy plots ». Chaque ligne horizontale est soulevée par un champ de hauteur ; les lignes de devant masquent celles de derrière (remplies avec la couleur du fond, ou une teinte de profondeur). Le buffer demi-résolution range le signal **une ligne de texels par tracé** (hash stable quand le défilement passe entre deux pixels). La passe principale parcourt de l'avant vers l'arrière les ≤ 16 tracés qui peuvent atteindre le pixel, avec épaisseur corrigée par la pente. Modes : Pulsar, Rutt-Etra (additif, sans occlusion), Gravure (largeur de trait + léger soulèvement). 2,0–3,6 ms/image en 2880×1800. Presets : Radio Silence (Champagne), Fault Range (Sunset), Phase Loop (Electric Cyan), Nautilus (Toxic Lime).
  - Verdict visuel : Radio Silence, Fault Range et Phase Loop sont bons d'emblée ; Phase Loop est sans doute le meilleur. Le premier Nautilus (coquille plissée en gravure pure) ressemblait à une tache verte floue en aperçu.
  - ❌ `[rendu]` Gravure en largeur seule, 138 lignes, trait jusqu'à 87 % du pas : à 1000 px de large (pas de 4 px), les traits fusionnent et on ne voit plus de lignes, seulement une forme floue. Le champ flou (bords en smoothstep 0,12–0,24) aggravait le problème.
  - ✅ `[rendu]` Nautilus refait en vraie coupe de nautile : spirale logarithmique ×3 par tour, tube arrondi par tour, septa courbes tous les 0,52 rad, chambre d'habitation sans septa sur le dernier ~⅓ de tour, rayures sur le dernier tour, lumière rasante en haut à gauche. Repère isotrope (`min(W,H)`) pour garder les proportions en portrait.
  - ✅ `[rendu]` En gravure, largeur plafonnée à 62 % du pas (un blanc survit toujours) et 96 lignes + soulèvement de 0,3 × amplitude (2,4 lignes) : les lignes plient avec la forme, ce qui la rend lisible même en petit aperçu. En Encre, on obtient une vraie gravure noire sur papier.
  - ✅ `[mesuré]` Le coût fixe venait de la rampe OKLab (`rampOk5`, espace 3) appelée par tracé contributif. Les traits et les fonds n'accumulent plus que des poids et des positions de rampe, puis 2 appels `ink` au plus par pixel : Fault Range passe de ~4,9 à 3,6 ms. Mélanger les positions plutôt que les couleurs ne se voit pas, car les tracés voisins sont proches sur la rampe.
  - ✅ `[mesuré]` Les 2 lectures de pente (différence centrée) sont sautées quand |dy| > 10,05 demi-largeurs (pente plafonnée à 10) : c'est le cas de la plupart du ciel.
  - ❌ `[rendu]` Avec la teinte de profondeur (Fault Range), une bande de couleur 0 nue restait au-dessus du dernier tracé (~20 px en 2×), puisque rien ne la recouvre. Corrigé en prolongeant le fond jusqu'au cadre, avec une teinte qui suit la hauteur à l'écran (proche en bas, lointaine en haut), sinon une bande violette apparaît sous le premier tracé.
  - ✅ `[rendu]` Défilement continu : n = k + floor(scroll), z = (k − fract)/count. Les images juste avant et après un passage entier ont le même PSNR qu'une paire témoin (écart < 0,07 dB), donc pas de saut. Deux exports 4K à t=4 sont identiques à l'octet.
  - ⚠️ `[rendu]` À amplitude 14 + perspective 0,5, les tracés les plus hauts dépassent un peu le haut du cadre intérieur. Acceptable aux extrêmes.
  - ⚠️ `[mesuré]` Les benchs étaient très bruités (Chrome de l'utilisateur actif en parallèle, Guilloché mesuré de 1,6 à 3,0 ms). Prendre le minimum de plusieurs runs entrelacés avec une référence.
- **Caustic Floor** (2026-12-22, agents Claude) : caustiques de lumière, c'est-à-dire des rayons réfractés ou réfléchis qui se concentrent en plis et en points de rebroussement (catastrophes *fold* et *cusp*). Lignes vives avec une retombée douce d'un seul côté, cellules sombres entre elles. Modes : 0 fond de piscine (8 ondes planes), 1 verre cannelé (ondes quasi parallèles), 2 tasse (enveloppe des rayons réfléchis par la paroi d'une tasse : cardioïde avec un seul point de rebroussement). Le buffer demi-résolution, plafonné à 720 px, stocke log2(intensité) ; la passe principale fait 1 lecture de texture. 2,4–3,4 ms/image en 2880×1800 (Guilloché à 1,5 ms dans le même run). Presets : Pool Net (Seafoam), Reeded Glass (Champagne), Coffee Cusp (Copper), Night Swim (Biolume).
  - ✅ `[rendu]` Rendu physique « par rassemblement » : chaque patch d'eau projette une gaussienne de covariance J·Jᵀ, dont le pic vaut 1/|det J|, et on somme tous les patchs qui touchent le pixel. Les deux nappes d'un pli sont comptées, ce qui donne naturellement la ligne vive avec un côté doux, et un epsilon (`softness`) borne l'intensité au pli. sin et cos avancent par rotation le long d'une ligne de la grille (pas de sin/cos dans la boucle).
  - ✅ `[mesuré]` Perf : centrer la grille sur une estimation de la source, c = p + 0,5·D(p) (un seul pas amorti du point fixe s = p + D(s)), permet de passer de 13×13 à 9×9 moins les 4 coins (77 patchs). On passe de ~7–7,6 à 3,3 ms pour Pool Net, avec un écart moyen de 0,16/255 par rapport à la grille carrée 9×9.
  - ❌ `[rendu]` Grille 9×9 non centrée : taches sombres près des points de rebroussement (rayons lointains manquants). Grille 7×7 même centrée : ombres le long des lignes. 2 ou 3 itérations du point fixe, ou un amortissement de 0,8–1,0 : pire qu'un seul pas à 0,5, car l'itération diverge dans les plis où |∇D| > 1. Fenêtre ronde (69 patchs) : petite encoche sombre au point de rebroussement, donc on n'enlève que les 4 coins.
  - ✅ `[rendu]` Coffee Cusp : seule, la cardioïde ressemblait à Eclipse Halo (disque sombre cerclé). Ajouter la tasse (paroi de rayon 3 autour du centre, lampe sur le bord en (−3,0), lèvre en céramique entre 3 et 3,26, table sombre au-delà, reflet fin sur le bord) rend le sujet lisible. Le bord est calculé sur le point non déformé, sinon il ondule avec le frémissement du liquide.
  - ✅ `[rendu]` Biolume sur fond quasi noir (ground 0,32, profondeur 1,7, 6 ondes) donne une piscine de nuit nette ; on ne retombe pas dans la « lueur molle », parce que les lignes restent des plis vifs. Shoal (Glacier) a été retiré : trop proche de Pool Net.
  - ✅ `[rendu]` Encre (ton 4) : le réseau devient un dessin à l'encre très réussi, avec des traits pleins et des cellules blanches. Portrait 900×1600 : correct pour les 4 presets. 129 cas aux extrêmes des curseurs, sans sortie plate ni erreur GL.
  - ⚠️ `[rendu]` Avec une profondeur < 0,7, le mode 2 n'est pas focalisé : on voit un halo flou, ce qui est voulu (la mise au point vient de `depth`).
