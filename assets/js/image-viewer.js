import { ic } from './icons.js';

const MAX_ZOOM = 8;

export function fitImageScale(width, height, stageWidth, stageHeight) {
    if (![width, height, stageWidth, stageHeight].every(n => Number.isFinite(n) && n > 0)) return 1;
    return Math.min(1, Math.max(1, stageWidth - 32) / width, Math.max(1, stageHeight - 32) / height);
}

export function clampImagePan(pan, width, height, scale, stageWidth, stageHeight) {
    const limitX = Math.max(0, (width * scale - stageWidth + 32) / 2);
    const limitY = Math.max(0, (height * scale - stageHeight + 32) / 2);
    return {
        x: Math.max(-limitX, Math.min(limitX, pan.x)),
        y: Math.max(-limitY, Math.min(limitY, pan.y))
    };
}

export function zoomImageAt(pan, from, to, anchor, nextAnchor = anchor) {
    const ratio = to / from;
    return {
        x: nextAnchor.x - (anchor.x - pan.x) * ratio,
        y: nextAnchor.y - (anchor.y - pan.y) * ratio
    };
}

export function openImageViewer(selected) {
    const row = selected.closest('[data-mid]');
    const images = row ? [...row.querySelectorAll('img[data-img]')] : [selected];
    let index = Math.max(0, images.indexOf(selected));
    let scale = null;
    let pan = { x: 0, y: 0 };
    let loaded = false;
    const pointers = new Map();
    let gestureMoved = false;
    let pressedImage = false;
    let pressPoint = null;
    const previousFocus = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.className = 'image-viewer';
    dialog.setAttribute('aria-label', 'Image preview');
    dialog.innerHTML = `
        <header class="iv-header">
            <div class="iv-identity"><span class="iv-avatar">${ic('image', 20)}</span>
                <div class="iv-heading"><strong>Image preview</strong><span class="iv-details"></span></div>
            </div>
            <div class="iv-actions">
                <div class="iv-tools">
                    <button type="button" data-iv="out" aria-label="Zoom out" title="Zoom out">${ic('minus', 18)}</button>
                    <button type="button" data-iv="fit" title="Fit image to window">Fit</button>
                    <button type="button" data-iv="in" aria-label="Zoom in" title="Zoom in">${ic('plus', 18)}</button>
                </div>
                <button class="iv-close" type="button" data-iv="close" aria-label="Close image preview" title="Close">${ic('x', 20)}</button>
            </div>
        </header>
        <div class="iv-stage" tabindex="0" aria-label="Image. Scroll or pinch to zoom, drag to move.">
            <img alt="" draggable="false">
            <p class="iv-error" hidden>Image could not be loaded.</p>
            <span class="iv-hint" aria-hidden="true"><span class="iv-desktop-hint">Scroll to zoom</span><span class="iv-touch-hint">Pinch to zoom</span> · Drag to move</span>
        </div>
        <footer class="iv-footer" hidden>
            <button type="button" data-iv="prev" aria-label="Previous image">${ic('chevron-left', 20)}</button>
            <span class="iv-count" aria-live="polite"></span>
            <button type="button" data-iv="next" aria-label="Next image">${ic('chevron-right', 20)}</button>
        </footer>`;
    const stage = dialog.querySelector('.iv-stage');
    const image = stage.querySelector('img');
    const error = stage.querySelector('.iv-error');
    const hint = stage.querySelector('.iv-hint');
    const details = dialog.querySelector('.iv-details');
    const footer = dialog.querySelector('.iv-footer');
    let authorRow = row;
    while (authorRow?.classList.contains('msg') && !authorRow.querySelector('.m-name')) authorRow = authorRow.previousElementSibling;
    const author = authorRow?.querySelector('.m-name')?.textContent?.trim();
    const authorFace = authorRow?.querySelector('.m-av')?.firstElementChild;
    if (author) dialog.querySelector('.iv-heading strong').textContent = author;
    if (authorFace) dialog.querySelector('.iv-avatar').replaceChildren(authorFace.cloneNode(true));
    const button = action => dialog.querySelector(`[data-iv="${action}"]`);
    const fit = () => fitImageScale(image.naturalWidth, image.naturalHeight, stage.clientWidth, stage.clientHeight);
    const actualScale = () => scale ?? fit();
    function point(clientX, clientY) {
        const rect = stage.getBoundingClientRect();
        return { x: clientX - rect.left - rect.width / 2, y: clientY - rect.top - rect.height / 2 };
    }
    function layout() {
        if (!loaded) return;
        const actual = actualScale();
        pan = clampImagePan(pan, image.naturalWidth, image.naturalHeight, actual, stage.clientWidth, stage.clientHeight);
        image.style.transform = `translate3d(${pan.x}px,${pan.y}px,0) translate(-50%,-50%) scale(${actual})`;
        const movable = image.naturalWidth * actual > stage.clientWidth - 32.5 || image.naturalHeight * actual > stage.clientHeight - 32.5;
        stage.classList.toggle('is-zoomed', movable && scale !== null);
        details.textContent = `${image.naturalWidth} × ${image.naturalHeight} · ${Math.round(actual * 100)}%`;
        button('out').disabled = scale === null;
        button('in').disabled = actual >= MAX_ZOOM;
    }
    function zoomTo(next, anchor = { x: 0, y: 0 }, nextAnchor = anchor) {
        if (!loaded) return;
        const minimum = fit();
        const target = Math.max(minimum, Math.min(MAX_ZOOM, next));
        pan = zoomImageAt(pan, actualScale(), target, anchor, nextAnchor);
        scale = target <= minimum * 1.001 ? null : target;
        if (scale === null) pan = { x: 0, y: 0 };
        layout();
    }
    function resetView() {
        scale = null;
        pan = { x: 0, y: 0 };
        layout();
    }
    function show(next) {
        index = (next + images.length) % images.length;
        const source = images[index];
        loaded = false;
        scale = null;
        pan = { x: 0, y: 0 };
        error.hidden = true;
        hint.hidden = false;
        image.hidden = false;
        image.removeAttribute('style');
        image.alt = source.alt || 'Image';
        details.textContent = 'Loading…';
        for (const action of ['out', 'in']) button(action).disabled = true;
        footer.hidden = images.length < 2;
        footer.querySelector('.iv-count').textContent = `${index + 1} / ${images.length}`;
        image.src = source.currentSrc || source.src;
    }
    image.addEventListener('load', () => {
        loaded = true;
        image.style.width = `${image.naturalWidth}px`;
        image.style.height = `${image.naturalHeight}px`;
        layout();
    });
    image.addEventListener('error', () => {
        loaded = false;
        image.hidden = true;
        error.hidden = false;
        hint.hidden = true;
        details.textContent = 'Unavailable';
    });
    stage.addEventListener('wheel', e => {
        if (!loaded || !e.deltaY) return;
        e.preventDefault();
        const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? stage.clientHeight : 1;
        const delta = Math.max(-180, Math.min(180, e.deltaY * unit));
        zoomTo(actualScale() * Math.exp(-delta * .0025), point(e.clientX, e.clientY));
    }, { passive: false });
    function gesture(points) {
        const [a, b] = points;
        return {
            center: point((a.x + b.x) / 2, (a.y + b.y) / 2),
            distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))
        };
    }
    stage.addEventListener('pointerdown', e => {
        if (!loaded || (e.pointerType === 'mouse' && e.button !== 0)) return;
        e.preventDefault();
        if (!pointers.size) {
            gestureMoved = false;
            pressedImage = e.target === image;
            pressPoint = { x: e.clientX, y: e.clientY };
        } else {
            gestureMoved = true;
        }
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        stage.setPointerCapture(e.pointerId);
    });
    stage.addEventListener('pointermove', e => {
        const previous = pointers.get(e.pointerId);
        if (!previous) return;
        const before = [...pointers.values()];
        const current = { x: e.clientX, y: e.clientY };
        pointers.set(e.pointerId, current);
        if (pointers.size > 1) {
            const oldGesture = gesture(before);
            const newGesture = gesture([...pointers.values()]);
            zoomTo(actualScale() * newGesture.distance / oldGesture.distance, oldGesture.center, newGesture.center);
            gestureMoved = true;
        } else {
            if (pressPoint && Math.hypot(current.x - pressPoint.x, current.y - pressPoint.y) > 5) gestureMoved = true;
            if (gestureMoved) {
                pan.x += current.x - previous.x;
                pan.y += current.y - previous.y;
                stage.classList.add('is-dragging');
                layout();
            }
        }
    });
    function endPointer(e, cancelled = false) {
        if (!pointers.has(e.pointerId)) return;
        pointers.delete(e.pointerId);
        if (pointers.size) return;
        stage.classList.remove('is-dragging');
        if (!cancelled && !gestureMoved) {
            if (pressedImage) {
                if (scale === null) zoomTo(Math.max(1, fit() * 2), point(e.clientX, e.clientY));
                else resetView();
            } else dialog.close();
        }
    }
    stage.addEventListener('pointerup', e => endPointer(e));
    stage.addEventListener('pointercancel', e => endPointer(e, true));
    stage.addEventListener('lostpointercapture', e => endPointer(e, true));
    button('out').onclick = () => zoomTo(actualScale() / 1.5);
    button('in').onclick = () => zoomTo(actualScale() * 1.5);
    button('fit').onclick = resetView;
    button('close').onclick = () => dialog.close();
    button('prev').onclick = () => show(index - 1);
    button('next').onclick = () => show(index + 1);
    dialog.addEventListener('keydown', e => {
        if (e.key === '+' || e.key === '=') zoomTo(actualScale() * 1.5);
        else if (e.key === '-') zoomTo(actualScale() / 1.5);
        else if (e.key === '0') resetView();
        else if (scale !== null && !e.altKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
            if (e.key === 'ArrowLeft') pan.x += 60;
            if (e.key === 'ArrowRight') pan.x -= 60;
            if (e.key === 'ArrowUp') pan.y += 60;
            if (e.key === 'ArrowDown') pan.y -= 60;
            layout();
        } else if (e.key === 'ArrowLeft' && images.length > 1) show(index - 1);
        else if (e.key === 'ArrowRight' && images.length > 1) show(index + 1);
        else return;
        e.preventDefault();
    });
    window.addEventListener('resize', layout);
    dialog.addEventListener('close', () => {
        window.removeEventListener('resize', layout);
        dialog.remove();
        previousFocus?.focus?.();
    }, { once: true });
    document.body.appendChild(dialog);
    dialog.showModal();
    button('close').focus();
    show(index);
}
