import { sourceOfSwrl, SPOTIFY } from '../model/musicSource';

/**
 * Spotify's terms say its artwork is never cropped, covered or altered, so a
 * cover from Spotify is shown whole (square, centred on the poster's grey)
 * instead of filling the tall poster box: `data-artwork="whole"`, which the
 * styles for `.swrlImage` and `.stripPoster` read.
 *
 * @param {HTMLElement} element the card (or the strip's poster itself)
 * @param {{swrlID?: string}} swrl
 */
export function markWholeArtwork(element, swrl) {
    if (sourceOfSwrl(swrl) === SPOTIFY) element.dataset.artwork = 'whole';
}
