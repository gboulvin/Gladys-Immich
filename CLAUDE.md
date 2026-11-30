# CLAUDE.md

Project rules for coding assistants (Claude Code reads this file) and for human
contributors.

## What this is

A Gladys Assistant **external integration** that turns Immich albums or
"on this day" memories into up to two virtual dashboard cameras. A Node.js
service (Node 22+, ESM, no build step) running in its own sandboxed Docker
container, talking to Gladys through
[`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js).
It started from the official JavaScript template. Its runtime dependencies are
the SDK and `sharp` (image resizing and captions).

## Commands

```bash
npm install
npm test                                  # node --test, the built-in runner
node --test test/app.test.js              # one file
npm run lint                              # ESLint
npm run format:check                      # Prettier, as the CI runs it
npm run format                            # Prettier, fix in place
npm run check                             # the three CI gates in a row
npx github:GladysAssistant/integration-store .   # store admission checks
```

The CI (`.github/workflows/ci.yml`) runs `format:check`, `lint` and `test` on
Node 22 and 24, and builds the Docker image.

## Architecture

```
index.js                          creates the SDK client, registers src/app.js, connects
src/app.js                        SDK wiring: discovery, images, actions, status, transport badges
src/devices/index.js              registry of the cameras + dispatch helpers
src/devices/slideshowCamera.js    one virtual camera per slideshow profile (1 and 2)
src/widgets.js                    `immich_photo` dashboard widget (manifest `widgets`)
src/scenes.js                     `show_next_photo` scene action (manifest `scene_actions`)
src/triggers.js                   `photo_displayed` and `slideshow_problem` scene triggers (manifest `scene_triggers`)
src/config.js                     DEFAULT_CONFIG (mirrors the manifest defaults) + normalization
src/transport.js                  local / cloud badge derived from the Immich URL
src/immichClient.js               Immich REST client (x-api-key, timeouts, typed errors)
src/photoProvider.js              albums, memories, video filtering, dedup, captions
src/slideshow.js                  asset-list cache and slide rotation
src/imageTransformer.js           orientation, caption band, JPEG under the camera size limit
gladys-assistant-integration.json manifest: name, config_schema, actions, image...
src/i18n.js                       languages (en, fr, de, es), per-language text helpers
docs/{en,fr,de,es}.md             user documentation, re-hosted by Gladys (mandatory)
test/                             node --test, against the SDK's fake Gladys (integration-sdk/testing)
.github/scripts/release.mjs       release helpers (manifest bump, changelog), tested in test/
```

## Rules

- **External ids are forever.** `immich-slideshow` and `immich-slideshow-2`
  identify the two cameras users already created; the manifest keys of
  slideshow 1 have no suffix and those of slideshow 2 end in `_2`. Never rename
  a device id, config key or action key: it orphans dashboards and settings.
- **Camera channel limits.** At most 12 images/minute per camera and 150 KB
  per image: `slide_interval` stays ≥ 10 s and `imageTransformer.js` keeps the
  JPEG under the limit.
- **The container rootfs is read-only.** Write only under `/data`. Never log
  the Immich API keys.
- **Versions belong to the Release workflow** (Actions → Release). Never edit
  `version` in `package.json` or in the manifest, nor the `docker_image` tag,
  by hand. `test/manifest.test.js` checks they agree.
- **Changelog.** Every user-visible change adds a line under `## [Unreleased]`
  in `CHANGELOG.md` (`### Added`, `Changed`, `Fixed`, `Removed`, `Security`).
  Never write a version heading.
- **Manifest.** Texts are multi-language objects
  `{ "en": ..., "fr": ..., "de": ..., "es": ... }`.
  The catalog `description` holds 10 to 100 characters per language.
  `widgets` and `scene_actions` need `gladys_version >= 5.1.0`, and a widget
  description holds at most 100 characters. `test/manifest.test.js` ties the
  manifest to the code (defaults, action, scene and widget handlers): change
  both sides together. Scene action outputs and widget keys are forever too.
- **Widgets.** Check every content with `validateWidgetContent` (`[]` means
  rendered as sent) and every image with `validateWidgetImage`. A widget image
  is cached one hour by key: a different image needs a different key.
- **User-facing text** exists in English, French, German and Spanish
  (`LANGUAGES` in `src/i18n.js`): action messages, status messages, widget
  texts, manifest texts and `docs/{en,fr,de,es}.md`, in sync.
  `test/manifest.test.js` refuses a manifest text missing a language. Texts
  built from Immich data (caption dates, source names) are built for every
  language with `perLanguage`.
- **Style.** Prettier formats, ESLint catches mistakes. Comments explain why,
  in English. Tests never touch the network.

Déclencheurs, actions de scène et widgets (obligatoire) :

- Sauf pour une intégration de type `calendar` ou `ai` (champ `type` du manifeste) : Gladys n'a ni déclencheurs, ni actions de scène, ni widgets pour ces types. Ne pas en écrire, retirer les exemples du modèle (entrées du manifeste, code, tests, documentation) et ignorer le reste de cette section.
- Pour les autres types que `device` (`communication`, `weather`, `provider`, `tts`…) : ces entrées sont facultatives. En écrire seulement si elles sont vraiment utiles (un `provider` doit en déclarer au moins une) ; sinon retirer les exemples du modèle (entrées du manifeste, code, tests, documentation).
- Le modèle n'en a que des exemples (`motion_detected`, `identify_device`, `demo_status`) : les **remplacer** par ceux de cette intégration, jamais les supprimer sans rien mettre à la place.
- `scene_triggers` : au moins un déclencheur pour chaque événement utile du service ou des appareils (alerte, changement d'état, nouvelle donnée, appareil hors ligne…), avec des `fields` pour filtrer et des `variables` pour la scène.
- `scene_actions` : une action pour chaque commande utile du service (rafraîchir, envoyer, activer…), avec ses `fields` et `outputs`.
- `widgets` : au moins un widget de tableau de bord qui montre l'essentiel de l'intégration (état, dernières valeurs, raccourcis).
- Coder chaque entrée avec les fonctions du SDK prévues pour ça (voir son README) : un déclencheur doit vraiment être émis, une action vraiment exécutée, un widget vraiment rempli.
- Les tester avec le faux Gladys du SDK, et les décrire dans les 4 fichiers `docs/*.md` (section « Scènes et tableaux de bord »).
- Seule exception : le service n'a vraiment aucun événement, aucune commande ou rien à afficher. L'expliquer alors dans la pull request.

Manifeste : transports, pays et langues (obligatoire) :

- `transports` : `["local"]`, `["cloud"]` ou les deux, selon ce que l'intégration utilise vraiment (local = réseau de la maison, cloud = service en ligne). Ne jamais garder la valeur du modèle sans vérifier. Avec les deux, Gladys affiche le choix « préférer la connexion locale » (clé `GLADYS_PREFER_LOCAL`) : le code doit le lire.
- `countries` : codes pays ISO à 2 lettres (`["FR", "BE"]`) quand le service ne marche que dans certains pays (fournisseur d'énergie, opérateur, service national…). Sinon pas de champ (= monde entier) et le dire dans la pull request. Avec `countries`, `gladys_version` doit valoir au moins `>=5.3.0`.
- Langues : chaque texte multilingue du manifeste (`description`, `label`, `placeholder`, options, sections, déclencheurs, actions, widgets…) en `en`, `fr`, `de` et `es`. Pareil pour les textes montrés par le code (contenu des widgets, messages), quand le SDK le permet.
- `SECURITY.md` : le garder juste pour cette intégration (nom, lien vers l'onglet Security du dépôt).
