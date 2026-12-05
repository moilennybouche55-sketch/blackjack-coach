# Blackjack Coach

Application d’entraînement au blackjack (PWA, en français, pensée pour le téléphone en vertical).
Chaque décision est expliquée en un coup d’œil : deux barres (ton choix et le bon coup, avec tes chances
de gagner et de perdre), une phrase, et la ligne de la grille de stratégie. Le détail des chiffres reste à un clic.

## Ce qu’il y a dedans

- **Table** : vraie partie (sabot de 1 à 8 jeux, mises, doubler, séparer jusqu’à 4 mains, assurance, abandon).
  Après chaque coup, le coach dit si c’était le bon. Sur une erreur, la partie se met en pause :
  tu peux jouer le bon coup ou garder le tien.
- **Exercices** : situations en rafale (mains dures, souples, paires, pièges classiques, tes propres erreurs)
  et un entraînement au comptage Hi-Lo.
- **Stratégie** : la grille de stratégie de base calculée pour tes règles. Touche une case pour voir les probabilités.
  L’option « Ma précision » colore la grille selon tes résultats.
- **Stats** : précision globale et par type de main, progression, erreurs les plus coûteuses, résultats à la table.
- **Guide** : règles, vocabulaire, espérance, assurance, comptage.

Les probabilités viennent d’un moteur de calcul exact (composition du sabot, règles du croupier).
La grille générée correspond aux tableaux de stratégie de base publiés pour chaque jeu de règles.

## Installer sur ton téléphone

Une PWA doit être servie en HTTPS. Le plus simple :

1. Héberge le dossier (au choix) :
   - **Netlify Drop** : va sur app.netlify.com/drop et glisse le dossier `blackjack-coach`.
   - **GitHub Pages** : mets le dossier dans un dépôt, puis Settings > Pages > branche `main`.
2. Ouvre l’adresse obtenue sur ton téléphone :
   - **iPhone (Safari)** : bouton Partager > « Sur l’écran d’accueil ».
   - **Android (Chrome)** : menu ⋮ > « Installer l’application ».

Une fois ouverte une première fois, l’app marche hors ligne. Tes stats restent sur ton téléphone.

## Tester sur l’ordinateur

```
python -m http.server 8765 --directory blackjack-coach
```

Puis ouvre http://localhost:8765. Ajoute `?dev` à l’adresse pour désactiver le cache hors ligne pendant les modifications.

Tests : `node test/engine.test.mjs`, `node test/game.test.mjs` et `node test/short.test.mjs`.
