import test from 'node:test';
import assert from 'node:assert/strict';
import { deck } from '../games/landlord/engine.js';
import { cardArt, cardLabel } from '../games/landlord/cards.js';

test('every Landlord card has a labelled, reusable face', () => {
    for (const code of deck()) {
        const art = cardArt(code);
        assert.match(art, /^<svg class="card-art" viewBox="0 0 100 140"/);
        assert.doesNotMatch(art, /undefined|NaN/);
        assert.equal(cardArt(code), art);
        assert.ok(cardLabel(code).length > 3);
    }
    assert.equal(cardLabel('Kh'), 'King of hearts');
    assert.equal(cardLabel('10c'), '10 of clubs');
    assert.equal(cardLabel('BJ'), 'Big joker');
    assert.equal(cardLabel('SJ'), 'Small joker');
});
