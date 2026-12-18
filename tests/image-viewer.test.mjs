import test from 'node:test';
import assert from 'node:assert/strict';
import { openImageViewer } from '../assets/js/image-viewer.js';

class Element {
    constructor() {
        this.listeners = new Map();
        this.style = {};
        this.attributes = new Map();
        const classes = new Set();
        this.classList = {
            add: name => classes.add(name),
            remove: name => classes.delete(name),
            toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
            contains: name => classes.has(name)
        };
    }
    addEventListener(name, handler) { this.listeners.set(name, handler); }
    removeEventListener(name) { this.listeners.delete(name); }
    dispatch(name, event = {}) { this.listeners.get(name)?.({ preventDefault() {}, ...event }); }
    setAttribute(name, value) { this.attributes.set(name, value); }
    removeAttribute(name) { this.attributes.delete(name); }
    focus() {}
    remove() {}
    setPointerCapture() {}
}

function viewerFixture(t) {
    const oldDocument = globalThis.document;
    const oldWindow = globalThis.window;
    const stage = new Element();
    stage.clientWidth = 532;
    stage.clientHeight = 400;
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 532, height: 400 });
    const image = new Element();
    image.naturalWidth = 1000;
    image.naturalHeight = 500;
    const error = new Element();
    const hint = new Element();
    const details = new Element();
    const footer = new Element();
    const count = new Element();
    footer.querySelector = () => count;
    const buttons = Object.fromEntries(['out', 'in', 'fit', 'close', 'prev', 'next'].map(name => [name, new Element()]));
    const dialog = new Element();
    dialog.querySelector = selector => {
        const fixed = { '.iv-stage': stage, '.iv-error': error, '.iv-hint': hint, '.iv-details': details, '.iv-footer': footer };
        return fixed[selector] || buttons[selector.match(/data-iv="(.*?)"/)?.[1]];
    };
    stage.querySelector = selector => selector === 'img' ? image : selector === '.iv-error' ? error : hint;
    dialog.showModal = () => {};
    dialog.close = () => dialog.dispatch('close');
    globalThis.document = { createElement: () => dialog, body: { appendChild() {} }, activeElement: null };
    globalThis.window = new Element();
    t.after(() => { globalThis.document = oldDocument; globalThis.window = oldWindow; });
    openImageViewer({ closest: () => null, src: 'sample.webp', alt: 'Sample' });
    image.dispatch('load');
    return { stage, image, details, buttons, dialog };
}

test('wheel zooms around the pointer and Fit restores the image', t => {
    const { stage, image, details, buttons } = viewerFixture(t);
    assert.match(details.textContent, /50%/);
    const initial = image.style.transform;
    let prevented = false;
    stage.dispatch('wheel', { deltaY: -120, deltaMode: 0, clientX: 350, clientY: 200, preventDefault: () => { prevented = true; } });
    assert.equal(prevented, true);
    assert.notEqual(image.style.transform, initial);
    assert.doesNotMatch(image.style.transform, /translate3d\(0px,0px,0\)/);
    buttons.fit.onclick();
    assert.equal(image.style.transform, initial);
});

test('dragging and pinching move and zoom the image', t => {
    const { stage, image, buttons } = viewerFixture(t);
    buttons.in.onclick();
    const beforeDrag = image.style.transform;
    stage.dispatch('pointerdown', { pointerId: 1, pointerType: 'mouse', button: 0, target: image, clientX: 266, clientY: 200 });
    stage.dispatch('pointermove', { pointerId: 1, clientX: 306, clientY: 200 });
    stage.dispatch('pointerup', { pointerId: 1, clientX: 306, clientY: 200 });
    assert.notEqual(image.style.transform, beforeDrag);
    const beforePinch = image.style.transform;
    stage.dispatch('pointerdown', { pointerId: 2, pointerType: 'touch', target: image, clientX: 200, clientY: 200 });
    stage.dispatch('pointerdown', { pointerId: 3, pointerType: 'touch', target: image, clientX: 300, clientY: 200 });
    stage.dispatch('pointermove', { pointerId: 3, clientX: 350, clientY: 200 });
    stage.dispatch('pointerup', { pointerId: 3 });
    stage.dispatch('pointerup', { pointerId: 2 });
    assert.notEqual(image.style.transform, beforePinch);
});
