/**
 * A small in-memory stand-in for firebase-admin's Firestore, enough for
 * serverlib/auth.js and serverlib/mcp.js: doc and collection paths, equality
 * and array-contains queries, getAll, batches, merge, delete, serverTimestamp and
 * arrayUnion. Every write is logged in `writes`, so tests can check that a
 * request never touched anyone else's data.
 */

export class FakeTimestamp {
    /** @param {number} ms */
    constructor(ms) { this.ms = ms; }
    toMillis() { return this.ms; }
    toDate() { return new Date(this.ms); }
}

class ServerTimestamp {}
class ArrayUnion {
    /** @param {any[]} values */
    constructor(values) { this.values = values; }
}

/** What the handlers take as `fieldValue`. */
export const fakeFieldValue = {
    serverTimestamp: () => new ServerTimestamp(),
    /** @param {...any} values */
    arrayUnion: (...values) => new ArrayUnion(values)
};

/** @param {string} path */
const segments = (path) => path.split('/').filter(Boolean);

export class FakeFirestore {
    /**
     * @param {Object<string, Object>} [seed] documents by path
     * @param {number} [now] what serverTimestamp() becomes
     */
    constructor(seed = {}, now = Date.UTC(2026, 11, 8)) {
        /** @type {Map<string, Object>} */
        this.store = new Map(Object.entries(seed).map(([path, data]) => [path, { ...data }]));
        this.now = now;
        this.nextId = 1;
        /** @type {{op: string, path: string, data?: any}[]} */
        this.writes = [];
        /** @type {string[]} */
        this.reads = [];
    }

    /** @param {string} path */
    doc(path) {
        if (segments(path).length % 2 !== 0) throw new Error('Not a document path: ' + path);
        return new FakeDocRef(this, segments(path).join('/'));
    }

    /** @param {string} path */
    collection(path) {
        if (segments(path).length % 2 !== 1) throw new Error('Not a collection path: ' + path);
        return new FakeQuery(this, segments(path).join('/'), []);
    }

    batch() {
        return new FakeBatch(this);
    }

    /** @param {...FakeDocRef} refs */
    async getAll(...refs) {
        return refs.map(ref => this._snapshot(ref.path));
    }

    /** @param {string} path */
    data(path) {
        return this.store.get(path);
    }

    /** @param {string} path */
    _snapshot(path) {
        this.reads.push(path);
        const data = this.store.get(path);
        return {
            exists: data !== undefined,
            id: path.split('/').pop(),
            ref: new FakeDocRef(this, path),
            data: () => (data === undefined ? undefined : data)
        };
    }

    /**
     * @param {any} value
     * @param {any} [current]
     */
    _resolve(value, current) {
        if (value instanceof ServerTimestamp) return new FakeTimestamp(this.now);
        if (value instanceof ArrayUnion) {
            const before = Array.isArray(current) ? current : [];
            return [...before, ...value.values.filter(v => !before.includes(v))];
        }
        if (Array.isArray(value)) return value.map(v => this._resolve(v));
        if (value && typeof value === 'object' && !(value instanceof FakeTimestamp) && !(value instanceof Date)) {
            const out = {};
            Object.keys(value).forEach(key => { if (value[key] !== undefined) out[key] = this._resolve(value[key]); });
            return out;
        }
        return value;
    }

    /**
     * @param {string} path
     * @param {Object} data
     * @param {{merge?: boolean}} [options]
     */
    _set(path, data, options = {}) {
        this.writes.push({ op: 'set', path, data });
        const before = options.merge ? (this.store.get(path) || {}) : {};
        const after = { ...before };
        Object.keys(data).forEach(key => {
            if (data[key] !== undefined) after[key] = this._resolve(data[key], before[key]);
        });
        this.store.set(path, after);
    }

    /** @param {string} path */
    _delete(path) {
        this.writes.push({ op: 'delete', path });
        this.store.delete(path);
    }

    /** @param {string} path @param {Object} data */
    _update(path, data) {
        this.writes.push({ op: 'update', path, data });
        if (!this.store.has(path)) throw new Error('No document to update: ' + path);
        this._set(path, data, { merge: true });
        this.writes.pop();
    }
}

class FakeDocRef {
    /** @param {FakeFirestore} db @param {string} path */
    constructor(db, path) {
        this.db = db;
        this.path = path;
        this.id = path.split('/').pop();
    }
    async get() { return this.db._snapshot(this.path); }
    /** @param {Object} data @param {{merge?: boolean}} [options] */
    async set(data, options) { this.db._set(this.path, data, options); }
    /** @param {Object} data */
    async update(data) { this.db._update(this.path, data); }
    async delete() { this.db._delete(this.path); }
}

class FakeQuery {
    /**
     * @param {FakeFirestore} db
     * @param {string} path
     * @param {{field: string, op: string, value: any}[]} filters
     */
    constructor(db, path, filters) {
        this.db = db;
        this.path = path;
        this.filters = filters;
        this.max = Infinity;
    }

    /** @param {string} field @param {string} op @param {any} value */
    where(field, op, value) {
        if (op !== '==' && op !== 'array-contains') throw new Error('Unsupported operator ' + op);
        return new FakeQuery(this.db, this.path, [...this.filters, { field, op, value }]);
    }

    /** @param {number} count */
    limit(count) {
        const query = new FakeQuery(this.db, this.path, this.filters);
        query.max = count;
        return query;
    }

    /** @param {string} [id] */
    doc(id) {
        return new FakeDocRef(this.db, `${this.path}/${id || 'auto' + this.db.nextId++}`);
    }

    async get() {
        const depth = segments(this.path).length + 1;
        const docs = [...this.db.store.keys()]
            .filter(path => path.startsWith(this.path + '/') && segments(path).length === depth)
            .filter(path => this.filters.every(({ field, op, value }) => {
                const data = this.db.store.get(path);
                const found = field.split('.').reduce((/** @type {any} */ at, name) => (at ? at[name] : undefined), data);
                return op === '==' ? found === value : Array.isArray(found) && found.includes(value);
            }))
            .sort()
            .slice(0, this.max)
            .map(path => this.db._snapshot(path));
        return { docs, empty: docs.length === 0, size: docs.length };
    }
}

class FakeBatch {
    /** @param {FakeFirestore} db */
    constructor(db) {
        this.db = db;
        /** @type {(() => void)[]} */
        this.ops = [];
    }
    /** @param {FakeDocRef} ref @param {Object} data @param {{merge?: boolean}} [options] */
    set(ref, data, options) { this.ops.push(() => this.db._set(ref.path, data, options)); return this; }
    /** @param {FakeDocRef} ref @param {Object} data */
    update(ref, data) { this.ops.push(() => this.db._update(ref.path, data)); return this; }
    /** @param {FakeDocRef} ref */
    delete(ref) { this.ops.push(() => this.db._delete(ref.path)); return this; }
    async commit() { this.ops.forEach(op => op()); this.ops = []; }
}
