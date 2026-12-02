import { doc, setDoc } from 'firebase/firestore';
import { Collection } from '../constants/Collection';
import { swrlUser } from '../firebase/login';
import { musicSourceChanged } from '../listeners/listEntries';
import { chooseMusicSource } from '../model/musicChoice';
import { MusicSource } from '../model/musicSource';

/**
 * Changes where Listen searches: stores it on my profile (`musicSource`) when
 * I am signed in, and updates the choice in memory (and this device's copy)
 * at once. A signed-out visitor's choice stays on the device.
 *
 * @param {MusicSource} source
 * @param {import('firebase/firestore').Firestore} firestore
 * @return {Promise<void>}
 */
export default async function setMusicSource(source, firestore) {
    // the search switches now, whatever the network does
    chooseMusicSource(source);
    musicSourceChanged();
    if (swrlUser && !swrlUser.isAnonymous) {
        await setDoc(doc(firestore, Collection.SWRLERS, swrlUser.uid), { musicSource: source.id }, { merge: true });
    }
}
