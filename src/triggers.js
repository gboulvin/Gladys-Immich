// -----------------------------------------------------------------------------
// Scene triggers (SDK v0.14+, Gladys 5.1+), fired with `publishSceneEvent`.
//
//   - `photo_displayed`: the slideshow loop put a new photo on a camera.
//   - `slideshow_problem`: a camera started failing (Immich unreachable, empty
//     album, key refused...). Fired once per outage, not at every retry.
//
// The `camera` data key is the device external_id, so the core can match it
// against the camera chosen in the filter of the scene. Trigger keys and
// variables are forever, like the other manifest keys.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { errorMessage } from './devices/slideshowCamera.js';
import { inLanguage } from './i18n.js';

const logger = createLogger({ name: 'triggers' });

export const SCENE_TRIGGER_KEYS = Object.freeze({
  PHOTO_DISPLAYED: 'photo_displayed',
  SLIDESHOW_PROBLEM: 'slideshow_problem',
});

async function publish(gladys, key, data) {
  try {
    await gladys.publishSceneEvent(key, data);
  } catch (error) {
    // A trigger never breaks the slideshow.
    logger.error(`Failed to fire the scene trigger ${key}`, error);
  }
}

/** A new photo is on the camera. */
export function firePhotoDisplayed(gladys, blueprint, config, slide) {
  const language = blueprint.profile(config).caption_language;
  return publish(gladys, SCENE_TRIGGER_KEYS.PHOTO_DISPLAYED, {
    camera: blueprint.deviceExternalId(gladys),
    file_name: slide?.originalFileName ?? '',
    source_name: inLanguage(slide?.sourceName, language),
  });
}

/** The camera failed; `error` is the failure (never the API key). */
export function fireSlideshowProblem(gladys, blueprint, config, error) {
  const language = blueprint.profile(config).caption_language;
  return publish(gladys, SCENE_TRIGGER_KEYS.SLIDESHOW_PROBLEM, {
    camera: blueprint.deviceExternalId(gladys),
    message: inLanguage(errorMessage(error), language),
  });
}
