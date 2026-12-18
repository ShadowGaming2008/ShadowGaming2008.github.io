import test from 'node:test';
import assert from 'node:assert/strict';
import { createImageBudget, IMAGE_UPLOADS_PER_HOUR, IMAGE_BUDGET_WINDOW_MS } from '../assets/js/image-budget.js';

function storage() {
    const values = new Map();
    return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test('limits each browser account over a rolling hour', () => {
    assert.equal(IMAGE_UPLOADS_PER_HOUR, 3);
    const store = storage(), budget = createImageBudget(() => store);
    const now = 1_800_000_000_000;
    for (let i = 0; i < IMAGE_UPLOADS_PER_HOUR; i++) assert.ok(budget.reserve('one', now + i));
    assert.equal(budget.reserve('one', now + 10), null);
    assert.equal(budget.status('one', now + 10).resetAt, now + IMAGE_BUDGET_WINDOW_MS);
    assert.equal(budget.status('two', now + 10).remaining, IMAGE_UPLOADS_PER_HOUR);
    const anotherTab = createImageBudget(() => store);
    assert.equal(anotherTab.status('one', now + 10).remaining, 0);
    assert.equal(anotherTab.status('one', now + IMAGE_BUDGET_WINDOW_MS).remaining, 1);
});

test('a failed send can release its reservation', () => {
    const budget = createImageBudget(() => null);
    const token = budget.reserve('one', 1000);
    assert.equal(budget.status('one', 1000).remaining, IMAGE_UPLOADS_PER_HOUR - 1);
    budget.release('one', token, 1000);
    assert.equal(budget.status('one', 1000).remaining, IMAGE_UPLOADS_PER_HOUR);
});

test('falls back to memory when browser storage fails', () => {
    const budget = createImageBudget(() => ({ getItem: () => null, setItem: () => { throw Error('unavailable'); } }));
    assert.ok(budget.reserve('one', 1000));
    assert.equal(budget.status('one', 1000).remaining, IMAGE_UPLOADS_PER_HOUR - 1);
});
