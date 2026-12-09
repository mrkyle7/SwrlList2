import { StateController } from "../views/stateController";
import { Screen } from "./Screen";
import { setHeaderColour } from "../components/headerColour";
import { showLoginButtons } from "../firebase/login";

/** The consent screen an AI agent sends a person to: /connect/<id> (views/connect.js). */
export class ConnectScreen extends Screen {
    /**
     * @param {StateController} stateController
     */
    constructor(stateController) {
        super(stateController);
    }

    updateTitleBar() {
        // the person came from an agent: there is no list to go back to, and no menu to open
        document.getElementById('menuButton').classList.add('hidden');
        document.getElementById('backButtonDiv').classList.add('hidden');
        document.getElementById('titleText').innerText = 'Connect an agent';
        setHeaderColour('#4990E2');
        document.getElementById('recommendSendContainer').classList.add('hidden');
        document.getElementById('filterContainer').classList.add('hidden');
        showLoginButtons();
    }

    /**
     * @param {boolean} newScreen
     */
    updateLocationHistory(newScreen) {
        const title = `Connect an agent`;
        const id = this.stateController.currentState.connectId;
        const state = {
            pageTitle: title,
            stateId: this.stateController.currentState.id
        };
        const url = id ? `/connect/${encodeURIComponent(id)}` : `/connect`;

        if (newScreen) {
            window.history.pushState(state, title, url);
        } else {
            window.history.replaceState(state, title, url);
        }

        document.title = title;

        // @ts-ignore
        document.querySelector('meta[property="og:title"]').content = title;
        // @ts-ignore
        document.querySelector('meta[property="og:description"]').content = `Connect an AI agent to your Swrl List`;
        // @ts-ignore
        document.querySelector('meta[property="og:url"]').content = `https://swrl-list.com/connect`;
        // @ts-ignore
        document.querySelector('meta[property="og:image"]').content = 'https://swrl-list.com/img/logo.png';
    }
}
