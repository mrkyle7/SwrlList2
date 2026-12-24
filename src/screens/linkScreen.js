import { StateController } from "../views/stateController";
import { Screen } from "./Screen";
import { setHeaderColour } from "../components/headerColour";
import { showLoginButtons } from "../firebase/login";

/** Adding something from a web page: a pasted link, or one shared to the app (views/addFromLink.js). */
export class LinkScreen extends Screen {
    /**
     * @param {StateController} stateController
     */
    constructor(stateController) {
        super(stateController);
    }

    updateTitleBar() {
        document.getElementById('menuButton').classList.add('hidden');
        document.getElementById('backButtonDiv').classList.remove('hidden');
        document.getElementById('titleText').innerText = 'Add from a link';
        setHeaderColour('#FF2E63');
        document.getElementById('recommendSendContainer').classList.add('hidden');
        document.getElementById('filterContainer').classList.add('hidden');
        showLoginButtons();
    }

    /**
     * The address is the share target's own, so opening it again (a reload, a
     * restored tab) comes back to the same link.
     *
     * @param {boolean} newScreen
     */
    updateLocationHistory(newScreen) {
        const title = 'Add from a link';
        const { id, link } = this.stateController.currentState;
        const state = { pageTitle: title, stateId: id };
        const params = new URLSearchParams(link ? { url: link.url, ...(link.words ? { title: link.words } : {}) } : {});
        const url = `/share?${params}`;
        if (newScreen) {
            window.history.pushState(state, title, url);
        } else {
            window.history.replaceState(state, title, url);
        }
        document.title = title;
        const meta = { 'og:title': title, 'og:description': 'Add something to your Swrl List from its web page', 'og:url': 'https://swrl-list.com/share', 'og:image': 'https://swrl-list.com/img/logo.png' };
        Object.keys(meta).forEach(name => document.querySelector(`meta[property="${name}"]`).setAttribute('content', meta[name]));
    }
}
