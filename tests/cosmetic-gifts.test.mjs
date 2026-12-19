import test from 'node:test';
import assert from 'node:assert/strict';
import { purchaseCosmeticGift, giftDirectMessage } from '../assets/js/cosmetic-gifts.js';

function store() {
    const data = new Map([
        ['users/sender/cosmetics/wallet', { tokens: 30 }],
        ['users/recipient', { stats: { xp: 0 } }]
    ]);
    const api = {
        db: {}, doc: (_db, ...parts) => parts.join('/'), serverTimestamp: () => 'now', levelFromXP: xp => xp,
        runTransaction: async (_db, action) => {
            const writes = [];
            await action({
                get: async ref => ({ exists: () => data.has(ref), data: () => data.get(ref) }),
                update: (ref, value) => writes.push(() => data.set(ref, { ...data.get(ref), ...value })),
                set: (ref, value) => writes.push(() => data.set(ref, value))
            });
            writes.forEach(write => write());
        }
    };
    return { api, data };
}
const item = { id: 'name-blue', type: 'name', price: 10 };

test('a gift charges the sender and adds the item to the recipient', async () => {
    const { api, data } = store();
    await purchaseCosmeticGift(api, 'sender', 'recipient', item);
    assert.deepEqual(data.get('users/sender/cosmetics/wallet'), {
        tokens: 20, lastPurchase: 'name-blue', lastGiftTo: 'recipient', lastGiftAt: 'now'
    });
    assert.deepEqual(data.get('users/recipient/cosmetics/name-blue'), { ownedAt: 'now', type: 'name' });
});

test('owner gifts leave the wallet unchanged', async () => {
    const { api, data } = store();
    await purchaseCosmeticGift(api, 'sender', 'recipient', item, true);
    assert.equal(data.get('users/sender/cosmetics/wallet').tokens, 30);
    assert.ok(data.has('users/recipient/cosmetics/name-blue'));
});

test('duplicate, unaffordable and invalid gifts leave balances unchanged', async () => {
    const { api, data } = store();
    await assert.rejects(purchaseCosmeticGift(api, 'sender', 'sender', item), /invalid-recipient/);
    await assert.rejects(purchaseCosmeticGift(api, 'sender', 'missing', item), /recipient-missing/);
    await assert.rejects(purchaseCosmeticGift(api, 'sender', 'recipient', { ...item, price: 31 }), /not-enough-tokens/);
    data.set('users/recipient/cosmetics/name-blue', {});
    await assert.rejects(purchaseCosmeticGift(api, 'sender', 'recipient', item), /already-owned/);
    assert.equal(data.get('users/sender/cosmetics/wallet').tokens, 30);
});

test('gift DMs name the item and include an optional personal note', () => {
    const named = { name: 'Starlight Crown' };
    assert.match(giftDirectMessage(named), /Gift received[\s\S]*Starlight Crown/);
    assert.match(giftDirectMessage(named, '  Enjoy!  '), /\n\nEnjoy!$/);
    assert.equal(giftDirectMessage(named, 'x'.repeat(300)).split('\n\n').at(-1).length, 240);
});

test('a denied read (permission-denied) charges nobody and gives nothing', async () => {
    const { api, data } = store();
    const run = api.runTransaction;
    api.runTransaction = (db, action) => run(db, tx => action({
        ...tx,
        get: async ref => {
            if (ref === 'users/recipient/cosmetics/name-blue') throw new Error('permission-denied');
            return tx.get(ref);
        }
    }));
    await assert.rejects(purchaseCosmeticGift(api, 'sender', 'recipient', item), /permission-denied/);
    assert.equal(data.get('users/sender/cosmetics/wallet').tokens, 30);
    assert.equal(data.has('users/recipient/cosmetics/name-blue'), false);
});
