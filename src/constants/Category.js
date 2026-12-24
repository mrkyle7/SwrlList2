import { WatchSearch } from '../search/watchSearch';
import { ReadSearch } from '../search/readSearch';
import { ListenSearch } from '../search/listenSearch';
import { PlaySearch } from '../search/playSearch';
import { EatSearch } from '../search/eatSearch';
import { GoSearch } from '../search/goSearch';
import { AllSearch } from '../search/allSearch';
import { Constant } from './Constant';
import { Attribution, TMDB_ATTRIBUTION, BGG_ATTRIBUTION, GOOGLE_ATTRIBUTION, DATATHISTLE_ATTRIBUTION } from './Attribution';
import { Search } from '../search/search';
import { WhereFilter, FILM_FILTER, TV_FILTER, BOOK_FILTER, ALBUM_FILTER, PODCAST_FILTER, BOARDGAME_FILTER, VIDEOGAME_FILTER, RESTAURANT_FILTER, SHOW_FILTER } from './WhereFilter';

export class Category extends Constant {
    /**
     * @param {number} id
     * @param {string} name
     * @param {string} displayName
     * @param {string} noSwrlsMessage
     * @param {string} noSwrlsDiscoverMessage
     * @param {string} searchMessage
     * @param {string} searchPlaceholder
     * @param {Search} search
     * @param {string} colour
     * @param {string} image
     * @param {WhereFilter[]} typeFilters
     * @param {Attribution} [attribution] credit the category's data source requires
     */
    constructor(id, name, displayName, noSwrlsMessage, noSwrlsDiscoverMessage,
         searchMessage, searchPlaceholder, search, colour, image, typeFilters, attribution) {
        super(id);
        this.name = name;
        this.displayName = displayName;
        this.noSwrlsMessage = noSwrlsMessage;
        this.noSwrlsDiscoverMessage = noSwrlsDiscoverMessage;
        this.searchMessage = searchMessage;
        this.searchPlaceholder = searchPlaceholder;
        this.search = search;
        this.colour = colour;
        this.image = image;
        this.typeFilters = typeFilters;
        this.attribution = attribution;
        Object.freeze(this);
    }
}

export const WATCH = new Category(
    1,
    'watch',
    'Watch',
    'Nothing to watch :( Try searching or discover a TV show or movie!',
    'Nothing to watch :( Try searching for a TV show or movie!',
    'Search for a TV show or movie',
    'Search by title',
    new WatchSearch(),
    '#3EB283',
    'img/movie-24px.svg',
    [FILM_FILTER, TV_FILTER],
    TMDB_ATTRIBUTION);

export const READ = new Category(
    2,
    'read',
    'Read',
    'Nothing to read :( Try searching or discover a book!',
    'Nothing to read :( Try searching for a book!',
    'Search for a book',
    'Search by title or author',
    new ReadSearch(),
    '#F6A900',
    'img/menu_book-24px.svg',
    [BOOK_FILTER]);

export const LISTEN = new Category(
    3,
    'listen',
    'Listen',
    'Nothing to listen to :( Try searching or discover an album or podcast!',
    'Nothing to listen to :( Try searching for an album or podcast!',
    'Search for an album or podcast',
    'Search by title or artist',
    new ListenSearch(),
    '#b042f4',
    'img/headset-24px.svg',
    [ALBUM_FILTER, PODCAST_FILTER]);

export const PLAY = new Category(
    4,
    'play',
    'Play',
    'Nothing to play :( Try searching or discover a boardgame or video game!',
    'Nothing to play :( Try searching for a boardgame or video game!',
    'Search for a boardgame or video game',
    'Search by title',
    new PlaySearch(),
    '#71A8D6',
    'img/videogame_asset-24px.svg',
    [BOARDGAME_FILTER, VIDEOGAME_FILTER],
    BGG_ATTRIBUTION);

/**
 * Places to eat: restaurants, cafés, pubs and takeaways, from Google Places
 * (searched by name or cuisine, near me or in a town or city). Id 6: 5 is ALL.
 */
export const EAT = new Category(
    6,
    'eat',
    'Eat',
    'Nowhere to eat yet :( Try searching for a restaurant, café or pub!',
    'Nowhere to eat yet :( Try searching for a restaurant, café or pub!',
    'Search for a restaurant, café or pub',
    'Search by name or cuisine',
    new EatSearch(),
    '#2A9D8F',
    'img/restaurant-24px.svg',
    [RESTAURANT_FILTER],
    GOOGLE_ATTRIBUTION);

/**
 * Not a list of its own: "search everything", for when we do not know what
 * kind of thing is wanted (a share from another app, the /search page). It is
 * left out of `Categories`, so it has no home section, list or Discover.
 */
export const ALL = new Category(
    5,
    'search',
    'Search',
    'Nothing here.',
    'Nothing here.',
    'Search films, TV, books, music, podcasts and games all at once',
    'Search, or paste a link',
    new AllSearch(),
    '#FF2E63',
    'img/search-24px-white.svg',
    [FILM_FILTER, TV_FILTER, BOOK_FILTER, ALBUM_FILTER, PODCAST_FILTER, BOARDGAME_FILTER, VIDEOGAME_FILTER]);

/** Theatre and shows, from Data Thistle: plays, musicals, comedy, dance, panto. */
export const GO = new Category(
    7,
    'go',
    'Go',
    'Nothing to see yet :( Try searching for a play, musical or comedy!',
    'Nothing to see yet :( Try searching for a play, musical or comedy!',
    'Search for a play, musical, comedy or show',
    'Search by title, or a kind of show (musical, comedy)',
    new GoSearch(),
    '#D9576B',
    'img/theatre-24px.svg',
    [SHOW_FILTER],
    DATATHISTLE_ATTRIBUTION);

export const Categories = Object.freeze([WATCH, READ, LISTEN, PLAY, EAT, GO]);

export const categoryFromId =
    /**
     * @param {number} id
     * @return {Category}
     */
    (id) => {
        return Categories.find(c => c.id === id) || (id === ALL.id ? ALL : undefined);
    }