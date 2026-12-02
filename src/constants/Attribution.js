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
     * @param {string} [notice] wording the provider requires alongside the logo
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
 * Data Thistle (Go: theatre and shows). Its terms ask for its logo with a link,
 * and links to its pages for adding or updating an event. It publishes no
 * logo file to use, so for now the credit is in words with both links.
 */
export const DATATHISTLE_ATTRIBUTION = new Attribution(
    'Listings from Data Thistle',
    'https://www.datathistle.com/',
    undefined,
    false,
    false,
    undefined,
    [{ label: 'Add or update an event', url: 'https://www.datathistle.com/update/event-listing/' }]);
