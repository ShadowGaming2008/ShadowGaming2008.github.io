import test from 'node:test';
import assert from 'node:assert/strict';
import { createMessageStore } from '../assets/js/message-store.js';

const makeStore = database => createMessageStore({
    database,
    collection: (db, ...path) => ({ db, path })
});

test('server and direct messages retain their existing document paths', () => {
    const database = {};
    const store = makeStore(database);
    assert.deepEqual(store.forConversation({ type: 'server', id: 's1', channelId: 'c1' }), {
        db: database, path: ['servers', 's1', 'channels', 'c1', 'messages']
    });
    assert.deepEqual(store.forConversation({ type: 'dm', id: 'd1' }), {
        db: database, path: ['dms', 'd1', 'messages']
    });
});

test('each store uses its supplied database', () => {
    const original = makeStore({ name: 'original' });
    const separate = makeStore({ name: 'messages' });
    const conversation = { type: 'dm', id: 'd1' };
    assert.equal(original.forConversation(conversation).db, original.database);
    assert.equal(separate.forConversation(conversation).db, separate.database);
    assert.notEqual(original.database, separate.database);
});

test('incomplete conversations do not produce a message path', () => {
    const store = makeStore({});
    for (const context of [null, {}, { type: 'server', id: 's1' }, { type: 'other', id: 'x' }]) {
        assert.throws(() => store.forConversation(context));
    }
});
