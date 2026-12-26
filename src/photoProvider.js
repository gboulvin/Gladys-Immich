// -----------------------------------------------------------------------------
// Immich photo-source domain layer.
//
// This module is intentionally independent from the Gladys SDK. It provides a
// small, tested contract that can power the current virtual-camera dashboard
// display and a future native Gladys Photo widget provider without duplicating
// any Immich-specific logic.
// -----------------------------------------------------------------------------

import { SOURCE_MODES } from './config.js';
import { DEFAULT_CAPTION_LANGUAGE, localeOf, perLanguage } from './i18n.js';

const MEMORIES_SOURCE_NAME = Object.freeze({
  en: 'Memories — on this day',
  fr: 'Souvenirs — ce jour-là',
  de: 'Erinnerungen — an diesem Tag',
  es: 'Recuerdos — tal día como hoy',
});

const ALBUMS_PREFIX = Object.freeze({ en: 'Albums', fr: 'Albums', de: 'Alben', es: 'Álbumes' });

function asArray(value) {
  if (Array.isArray(value)) {
    return value;
  }
  if (Array.isArray(value?.items)) {
    return value.items;
  }
  return [];
}

function assetDate(asset) {
  const candidate =
    asset.fileCreatedAt ??
    asset.localDateTime ??
    asset.exifInfo?.dateTimeOriginal ??
    asset.createdAt;
  const date = candidate ? new Date(candidate) : null;
  return date && !Number.isNaN(date.valueOf()) ? date : null;
}

function compareMostRecentFirst(left, right) {
  return (assetDate(right)?.valueOf() ?? 0) - (assetDate(left)?.valueOf() ?? 0);
}

function shuffle(items, random = Math.random) {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const chosen = Math.floor(random() * (index + 1));
    [result[index], result[chosen]] = [result[chosen], result[index]];
  }
  return result;
}

// One formatter per locale, built once: each Intl.DateTimeFormat holds native
// ICU memory the garbage collector does not see, so one per caption would grow
// the container's memory until it is killed.
const dateFormats = new Map();

function formatDate(value, locale) {
  const date = assetDate({ fileCreatedAt: value });
  if (!date) {
    return '';
  }
  let format = dateFormats.get(locale);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });
    dateFormats.set(locale, format);
  }
  return format.format(date);
}

/**
 * Generate a short human-readable caption from the metadata commonly supplied
 * by Immich. The function omits unavailable information rather than inventing
 * it, and the caller may disable captions in its dashboard presentation.
 */
export function buildCaption(asset, language = DEFAULT_CAPTION_LANGUAGE) {
  const description = asset.exifInfo?.description?.trim() || asset.description?.trim();
  const location = [asset.exifInfo?.city, asset.exifInfo?.state, asset.exifInfo?.country]
    .filter(Boolean)
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ');
  const date = formatDate(
    asset.exifInfo?.dateTimeOriginal ?? asset.fileCreatedAt ?? asset.localDateTime,
    localeOf(language),
  );

  const parts = [description, location, date].filter(Boolean);
  return parts.join(' — ');
}

/** Return the direct asset array regardless of minor Immich response variants. */
export function assetsFromMemories(memories) {
  return memories.flatMap((memory) => asArray(memory.assets ?? memory.data?.assets));
}

export function isImage(asset) {
  return String(asset?.type ?? asset?.mediaType ?? '').toUpperCase() === 'IMAGE';
}

/**
 * Resolve an Immich source into the standardized photo metadata required by a
 * slideshow. Preview bytes are deliberately fetched only when the next slide
 * is displayed; large albums therefore do not trigger many image downloads.
 */
export class ImmichPhotoProvider {
  constructor({ client, random = Math.random }) {
    this.client = client;
    this.random = random;
  }

  async listAlbums() {
    const albums = await this.client.listAlbums();
    return albums.map((album) => ({
      id: album.id,
      name: album.albumName ?? album.name ?? album.id,
      assetCount: Number(album.assetCount ?? 0),
    }));
  }

  async resolve(config) {
    let assets;
    let sourceName;

    if (config.source_mode === SOURCE_MODES.MEMORIES) {
      const memories = await this.client.getOnThisDayMemories();
      assets = assetsFromMemories(memories);
      sourceName = MEMORIES_SOURCE_NAME;
    } else {
      const albumIds = config.album_ids;
      const albums = await Promise.all(albumIds.map((albumId) => this.client.getAlbum(albumId)));
      const albumNames = albums.map((album, index) => album.albumName ?? albumIds[index]);
      sourceName =
        albumNames.length === 1
          ? albumNames[0]
          : perLanguage((language) => `${ALBUMS_PREFIX[language]} — ${albumNames.join(', ')}`);

      try {
        // Immich may interpret several `albumIds` as an intersection. Fetch each
        // album separately, then merge locally to guarantee a true union.
        const assetsByAlbum = await Promise.all(
          albumIds.map((albumId) =>
            this.client.getAlbumAssets(albumId, { size: config.max_assets }),
          ),
        );
        assets = assetsByAlbum.flat();
      } catch (error) {
        // Older Immich servers returned the assets inline on each album object.
        // Keep that compatibility path, but do not hide modern API failures.
        const legacyAssets = albums.flatMap((album) => asArray(album.assets));
        if (error?.status === 404 && legacyAssets.length > 0) {
          assets = legacyAssets;
        } else {
          throw error;
        }
      }
    }

    // Albums and memory groups can overlap. Preserve just one entry per UUID.
    const uniqueImages = [
      ...new Map(assets.filter(isImage).map((asset) => [asset.id, asset])).values(),
    ];
    const ordered = config.random_order
      ? shuffle(uniqueImages, this.random)
      : uniqueImages.sort(compareMostRecentFirst);

    return {
      sourceName,
      totalImageCount: uniqueImages.length,
      photos: ordered.slice(0, config.max_assets).map((asset) => ({
        id: asset.id,
        originalFileName: asset.originalFileName ?? '',
        createdAt: assetDate(asset)?.toISOString() ?? null,
        // One caption per language: the dashboard widget shows the viewer's,
        // the burned-in band the one of the slideshow settings.
        caption: perLanguage((language) => buildCaption(asset, language)),
      })),
    };
  }

  async getPreview(assetId) {
    return this.client.getPreview(assetId);
  }
}
