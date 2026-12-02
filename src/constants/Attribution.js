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
     */
    constructor(name, url, logo, logoOnDark, logoSaysPoweredBy, notice, extraLinks) {
        this.name = name;
        this.url = url;
        this.logo = logo;
        this.logoOnDark = logoOnDark;
        this.logoSaysPoweredBy = logoSaysPoweredBy;
        this.notice = notice;
        this.extraLinks = extraLinks || [];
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
