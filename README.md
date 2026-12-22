# Shader Background

Studio de shaders plein écran (Next.js + three.js + lil-gui) pour générer des fonds d'écran.

- **Créer ton fond d'écran** : https://shader-background.vercel.app (réglages dans le panneau, `E` pour exporter en PNG, jusqu'en 5K)
- **Télécharger les fonds d'écran 4K déjà rendus** : [Releases](https://github.com/louisdescotes/shader-background/releases), un zip par shader

```bash
pnpm dev        # http://localhost:3000
```

## Raccourcis

- `Espace` : pause / lecture de l'animation
- `E` : export PNG (taille choisie dans « View & export »)
- `R` : seed aléatoire
- `P` : génère une palette aléatoire (OKLCH, suit les règles de `docs/NOTES.md`)
- `L` : palette au hasard dans la bibliothèque
- `T` : passe au mode de ton suivant (Couleur → Noir & blanc → Full noir → Full blanc → Encre)
- `H` : masquer / afficher le panneau

L'état courant (shader + paramètres) est gardé dans le hash de l'URL : recharger ou partager le lien redonne la même image.
`?t=4` fige le temps à 4 s, `?tone=0..4` choisit le mode de ton, `?ui=0` masque le panneau, `?preset=Solar%20Jet` charge un preset.

## Export en lot

`scripts/render-all.mjs` rend, pour chaque preset, ses couleurs d'origine dans les 5 modes de ton, puis chaque palette de la bibliothèque en mode Couleur seulement (les autres modes ne gardent que la luminosité, ils seraient presque identiques d'une palette à l'autre). La palette qui correspond aux couleurs du preset (tous les stops à ±20/255) est sautée : elle donnerait la même image que `00-original`. Rendu à `t = 4 s`, tout à plat dans `exports/` :

```
<desktop|mobile>-<WxH>_<shader>_<preset>_<NN-palette>_<mode>.png
desktop-3840x2160_eclipse-halo_totality_00-original_encre.png     # 00-original = couleurs du preset
desktop-3840x2160_silk-dunes_gilded-sand_33-electric-cyan_couleur.png
```

Taille par défaut : 4K (3840×2160). Le format et la taille sont dans le nom, donc deux résolutions ne s'écrasent jamais. Un fichier existant n'est jamais écrasé : il est sauté, donc un rendu interrompu reprend où il s'était arrêté. Pour refaire une image, supprimer le fichier. Il passe par le hook de dev `window.__renderVariant`, donc `pnpm dev` doit tourner.

```bash
node scripts/render-all.mjs --url http://localhost:3000 --size 1920x1080
node scripts/render-all.mjs --size 1290x2796 --shaders eclipse-halo,prism-rays
node scripts/render-all.mjs --size 1920x1080 --prune   # supprime aussi les fichiers que ces règles ne produisent plus
```

## Palettes

Toutes les palettes sont communes à tous les shaders : menu **Palette** du panneau (bibliothèque dans `src/shaders/palettes.data.ts`, générateur dans `src/lib/paletteGen.ts`). « Keep across shaders/presets » garde la palette choisie quand on change de shader ou de preset.

Pour qu'un shader accepte les palettes, il doit utiliser les paramètres standard `...paletteParams` (`src/shaders/palettes.ts`) : `u_color0..4`, `u_pos1..3`, `u_space`, avec `rampOk5(v, u_color0, …, vec3(u_pos1, u_pos2, u_pos3), int(u_space))`.

## Modes de ton

Une passe finale commune à tous les shaders (`src/lib/tone.ts`, dossier **Tone** du panneau). Elle travaille dans l'espace OKLab de l'image déjà rendue :

| Mode | Effet | Level | Tint |
| --- | --- | --- | --- |
| Couleur | aucun traitement, la passe est sautée | – | – |
| Noir & blanc | garde la luminance, retire la chroma | – | part de couleur gardée |
| Full noir | tout est assombri, fond noir, lueur discrète | luminosité max (0,28 par défaut) | part de couleur gardée |
| Full blanc | luminance inversée et compressée : fond blanc, formes gris pâle | densité (0,2) | part de couleur gardée |
| Encre | même inversion, plus dense : encre noire sur papier blanc | densité (0,92) | part de couleur gardée |

La passe coûte environ +2 ms/image en Retina ; elle n'est exécutée que si le mode n'est pas « Couleur ».

## Ajouter un shader

1. Créer `src/shaders/<nom>/index.ts` qui exporte un `ShaderDef` (voir `src/shaders/types.ts`).
2. Chaque paramètre `key` devient un uniform `u_<key>` (`float` ou `vec3` pour les couleurs).
   `uResolution` (px) et `uTime` (s) sont toujours fournis.
3. Le déclarer dans `src/shaders/index.ts`.

Pour un champ lisse mais coûteux, échantillonné plusieurs fois par pixel (flou, étirement…), déclarer un `buffer` dans le `ShaderDef` : il est calculé une fois par image dans une texture réduite (`uniform sampler2D uBuffer`), et la passe principale ne fait que la lire. C'est ce qui rend Streak Plume ~15× plus rapide qu'en une seule passe.

En dev, `window.__bench(10)` dans la console renvoie le temps GPU par image (ms) à la taille courante.

Les helpers GLSL communs (hash, bruit, fbm, rampe 5 couleurs) sont dans `src/shaders/lib/noise.glsl.ts`.

## Shaders

- **Streak Plume** : un panache de lumière qui part d'un bord, étiré dans le sens du flux avec des longueurs variables par ligne (effet pixels étirés / slit-scan). Presets : Violet Fall, Solar Jet, Ember Drift, Rose Rise.
