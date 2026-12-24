import { Constant } from "./Constant";
import { Attribution, TMDB_ATTRIBUTION, BGG_ATTRIBUTION, GOOGLE_ATTRIBUTION, DATATHISTLE_ATTRIBUTION } from "./Attribution";
import { DetailGetter } from "../detailGetters/detailGetter";
import { TmdbFilmDetailGetter } from "../detailGetters/tmdbFilmDetailGetter";
import { TmdbTVDetailGetter } from "../detailGetters/tmdbTVDetailGetter";
import { OpenLibraryBookDetailGetter } from "../detailGetters/openLibraryBookDetailGetter";
import { GeekDetailGetter } from "../detailGetters/geekDetailGetter";
import { ItunesAlbumGetter } from "../detailGetters/itunesAlbumGetter";
import { ItunesPodcastGetter } from "../detailGetters/itunesPodcastGetter";
import { SpotifyAlbumGetter } from "../detailGetters/spotifyAlbumGetter";
import { SpotifyShowGetter } from "../detailGetters/spotifyShowGetter";
import { MusicDetailGetter } from "../detailGetters/musicGetter";
import { GooglePlaceGetter } from "../detailGetters/googlePlaceGetter";
import { LinkPageGetter } from "../detailGetters/linkPageGetter";
import { DataThistleEventGetter } from "../detailGetters/dataThistleEventGetter";

export class Type extends Constant {
    /**
     * @param {number} id
     * @param {string} name
     * @param {string} displayName
     * @param {string} geekType
     * @param {DetailGetter} detailGetter
     * @param {Attribution} [attribution] credit the data source requires
     */
    constructor(id, name, displayName, geekType, detailGetter, attribution) {
        super(id);
        this.name = name;
        this.displayName = displayName;
        this.geekType = geekType;
        this.detailGetter = detailGetter;
        this.attribution = attribution;
        Object.freeze(this);
    }
}

export const FILM = new Type(
    1,
    'FILM',
    'film',
    null,
    new TmdbFilmDetailGetter(),
    TMDB_ATTRIBUTION
)
export const TV = new Type(
    2,
    'TV',
    'TV show',
    null,
    new TmdbTVDetailGetter(),
    TMDB_ATTRIBUTION
)
export const BOOK = new Type(
    3,
    'BOOK',
    'book',
    null,
    new OpenLibraryBookDetailGetter()
)
export const PODCAST = new Type(
    4,
    'PODCAST',
    'podcast',
    null,
    // both Apple's and Spotify's, merged (detailGetters/musicGetter.js)
    new MusicDetailGetter('podcast', new ItunesPodcastGetter(), new SpotifyShowGetter())
)
export const ALBUM = new Type(
    5,
    'ALBUM',
    'album',
    null,
    new MusicDetailGetter('album', new ItunesAlbumGetter(), new SpotifyAlbumGetter())
)
export const BOARDGAME = new Type(
    6,
    'BOARDGAME',
    'board game',
    'boardgame',
    new GeekDetailGetter('boardgame'),
    BGG_ATTRIBUTION
)
export const VIDEOGAME = new Type(
    7,
    'VIDEO GAME',
    'video game',
    'videogame',
    new GeekDetailGetter('videogame'),
    BGG_ATTRIBUTION
)

/** A place to eat (restaurant, café, pub, ...) from Google Places; its card says which kind. */
export const RESTAURANT = new Type(
    8,
    'RESTAURANT',
    'restaurant',
    null,
    new GooglePlaceGetter(),
    GOOGLE_ATTRIBUTION
)

/** Theatre and shows, from Data Thistle (Go). */
export const SHOW = new Type(
    9,
    'SHOW',
    'show',
    null,
    new DataThistleEventGetter(),
    DATATHISTLE_ATTRIBUTION
)

/**
 * Something added from its web page (model/linkPage.js), in whichever
 * category it belongs to; its card says what kind it is ("Exhibition").
 */
export const LINK = new Type(
    10,
    'LINK',
    'link',
    null,
    new LinkPageGetter()
)

export const types = Object.freeze([FILM, TV, BOOK, PODCAST, ALBUM, BOARDGAME, VIDEOGAME, RESTAURANT, SHOW, LINK])

export const typeFromId =
    /**
     * @param {number} id
     * @return {Type}
     */
    (id) => {
        return types.find(t => t.id === id);
    }

/**
 * How a type is written on a card: its display name in sentence case
 * ("Film", "TV show", "Board game").
 *
 * @param {Type} type
 * @return {string}
 */
export const typeLabel = (type) => type.displayName.charAt(0).toUpperCase() + type.displayName.slice(1);

/**
 * What a card calls a swrl: a place to eat says which kind ("Café", "Pub"),
 * an album too ("Single", "EP", "Compilation"), everything else its type
 * ("Film", "Board game").
 *
 * @param {Type} type
 * @param {{page?: {kind?: string}, place?: {kind?: string}, music?: {kind?: string}}} [details]
 * @return {string}
 */
export const swrlKind = (type, details) => (details && details.page && details.page.kind)
    || (details && details.place && details.place.kind)
    || (details && details.music && details.music.kind) || typeLabel(type);
