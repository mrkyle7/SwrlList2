import { hasSpotifyData } from '../model/musicMerge';

/**
 * Credit a data provider requires wherever its data is shown.
 */
export class Attribution {
    /**
     * @param {string} name
     * @param {string} url where the logo links to
     * @param {string | undefined} logo none for a credit in words only (Google Maps)
     * @param {boolean} logoOnDark the logo is drawn for a dark background
     * @param {boolean} logoSaysPoweredBy the logo already contains the words "Powered by"
     * @param {string | (() => string)} [notice] wording the provider requires alongside the logo (a function when it changes, like a copyright year)
     * @param {{label: string, url: string}[]} [extraLinks] other links the provider asks for (Data Thistle: add or update an event)
     * @param {string} [altText] what the logo says to a screen reader, when not "Powered by <name>" or the name
     */
    constructor(name, url, logo, logoOnDark, logoSaysPoweredBy, notice, extraLinks, altText) {
        this.name = name;
        this.url = url;
        this.logo = logo;
        this.logoOnDark = logoOnDark;
        this.logoSaysPoweredBy = logoSaysPoweredBy;
        this.notice = notice;
        this.extraLinks = extraLinks || [];
        this.altText = altText;
        Object.freeze(this);
    }
}

export const TMDB_ATTRIBUTION = new Attribution(
    'The Movie Database (TMDB)',
    'https://www.themoviedb.org/',
    'img/tmdb_logo.png',
    false,
    true,
    'This product uses the TMDB API but is not endorsed or certified by TMDB.');

export const BGG_ATTRIBUTION = new Attribution(
    'BoardGameGeek',
    'https://boardgamegeek.com/',
    'img/bgg.svg',
    true,
    false);

/** Google Places data off a Google map: credited in words (the photo's author is credited on the swrl page). */
export const GOOGLE_ATTRIBUTION = new Attribution(
    'Google Maps',
    'https://www.google.com/maps',
    undefined,
    false,
    false);

/**
 * Data Thistle (Go: theatre and shows). Its terms ask for its logo (hosted
 * here, not loaded from its servers) with a link to datathistle.com, links to
 * its pages for adding or updating an event, and "© <this year> Data Thistle".
 */
export const DATATHISTLE_ATTRIBUTION = new Attribution(
    'Data Thistle',
    'https://www.datathistle.com/',
    'img/datathistle-logo.svg',
    false,
    false,
    () => `© ${new Date().getFullYear()} Data Thistle`,
    [{ label: 'Add or update an event', url: 'https://www.datathistle.com/update/event-listing/' }]);

/**
 * Spotify (Listen's other source). Its terms: any Spotify metadata or artwork
 * comes with its full logo (hosted here, unaltered, never smaller than 70px
 * wide: the CSS sets 28px high, about 100px wide) and a link back to the album
 * or show on Spotify (the swrl page's "Listen on Spotify"). The artwork is
 * shown whole, never cropped or covered.
 */
export const SPOTIFY_ATTRIBUTION = new Attribution(
    'Spotify',
    'https://www.spotify.com/',
    'img/spotify-logo.svg',
    false,
    true,
    undefined,
    undefined,
    'Spotify');

/**
 * The credit a swrl's data needs: its type's, or Spotify's for an album or
 * podcast that has Spotify's data (its links or ids say so, or an older id).
 *
 * @param {{type: {attribution?: Attribution}, swrlID?: string, details?: any}} swrl
 * @return {Attribution | undefined}
 */
export function attributionFor(swrl) {
    return hasSpotifyData(swrl) ? SPOTIFY_ATTRIBUTION : swrl.type.attribution;
}

/**
 * The credit on a swrl's own page. For Spotify's it links to that very album
 * or podcast on Spotify (Spotify wants a link back with its metadata and
 * artwork) and adds a visible "Listen on Spotify" under the logo.
 *
 * @param {{type: {attribution?: Attribution}, swrlID?: string, details?: {links?: {url: string}[]}}} swrl
 * @return {Attribution | undefined}
 */
export function pageAttributionFor(swrl) {
    const credit = attributionFor(swrl);
    if (credit !== SPOTIFY_ATTRIBUTION) return credit;
    const link = ((swrl.details && swrl.details.links) || []).find(l => /^https:\/\/open\.spotify\.com\//.test(l.url));
    if (!link) return credit;
    return new Attribution(credit.name, link.url, credit.logo, credit.logoOnDark, credit.logoSaysPoweredBy,
        credit.notice, [{ label: 'Listen on Spotify', url: link.url }], credit.altText);
}
