// Microphone and speaker choices, and the Voice page in Settings.
import { S, savePrefs } from './state.js';
import { esc, toast } from './util.js';
import { ic } from './icons.js';

export function voicePrefs() {
    return S.prefs.voice = { mic: '', speaker: '', output: 1, noise: true, echo: true, gain: true, ...(S.prefs.voice || {}) };
}
export function captureOptions() {
    const p = voicePrefs();
    return { ...(p.mic ? { deviceId: p.mic } : {}), noiseSuppression: p.noise, echoCancellation: p.echo, autoGainControl: p.gain };
}

const canPickSpeaker = () => 'setSinkId' in HTMLMediaElement.prototype;
const BARS = 28;

// Draws the page into `pane` and returns a function that stops the test.
export function renderVoiceSettings(pane, onChange) {
    const p = voicePrefs();
    let stream = null, ctx = null, raf = 0, monitor = null;
    const save = () => { savePrefs(); onChange?.(); };
    const toggle = (key, title, text) => `<div class="toggle-row"><div><b>${title}</b><small>${text}</small></div><label class="switch"><input type="checkbox" data-vp="${key}" ${p[key] ? 'checked' : ''} aria-label="${title}"><span></span></label></div>`;
    pane.innerHTML = `<h2>Voice</h2>
        <div class="vs-pair">
            <label class="field"><span>Microphone</span><select id="vsMic"></select></label>
            <label class="field"><span>Speaker</span><select id="vsOut"></select></label>
        </div>
        <label class="field"><span>Speaker volume</span><span class="vs-range"><input type="range" id="vsVol" min="0" max="100" value="${Math.round(p.output * 100)}"><output id="vsVolN">${Math.round(p.output * 100)}%</output></span></label>
        <div class="vs-test">
            <button class="btn btn-primary" id="vsTest">${ic('mic', 18)} Test microphone</button>
            <div class="vs-bars" aria-hidden="true">${'<i></i>'.repeat(BARS)}</div>
        </div>
        <p class="hint" id="vsNote" aria-live="polite">You hear yourself while the test is on. Use headphones to avoid an echo.</p>
        <h3>Clean up your sound</h3>
        ${toggle('noise', 'Remove background noise', 'Fans, typing and people talking behind you.')}
        ${toggle('echo', 'Remove echo', 'Keep this on when you use speakers.')}
        ${toggle('gain', 'Even out my volume', 'Makes a quiet voice louder and a loud one softer.')}`;
    const $ = s => pane.querySelector(s);

    const fill = async () => {
        let list = [];
        try { list = await navigator.mediaDevices.enumerateDevices(); } catch {}
        const put = (sel, kind, chosen, word) => {
            const found = list.filter(d => d.kind === kind && d.deviceId && d.deviceId !== 'default');
            sel.innerHTML = `<option value="">System default</option>` + found.map((d, i) => `<option value="${esc(d.deviceId)}"${d.deviceId === chosen ? ' selected' : ''}>${esc(d.label || `${word} ${i + 1}`)}</option>`).join('');
        };
        if (!pane.contains($('#vsMic'))) return;
        put($('#vsMic'), 'audioinput', p.mic, 'Microphone');
        put($('#vsOut'), 'audiooutput', p.speaker, 'Speaker');
        if (!canPickSpeaker()) { $('#vsOut').disabled = true; $('#vsOut').title = 'This browser always uses the system speaker.'; }
    };
    fill();
    navigator.mediaDevices?.addEventListener?.('devicechange', fill);

    const stop = () => {
        cancelAnimationFrame(raf);
        stream?.getTracks().forEach(t => t.stop());
        ctx?.close().catch(() => {});
        if (monitor) monitor.srcObject = null;
        stream = ctx = monitor = null;
        const b = $('#vsTest');
        if (b) { b.innerHTML = `${ic('mic', 18)} Test microphone`; b.classList.replace('btn-danger', 'btn-primary'); }
        pane.querySelectorAll('.vs-bars i').forEach(i => i.classList.remove('on', 'hot'));
    };
    const run = async () => {
        try { stream = await navigator.mediaDevices.getUserMedia({ audio: captureOptions() }); }
        catch (e) {
            const msg = e.name === 'NotAllowedError' ? 'The browser is blocking your microphone. Allow it in the address bar, then try again.' : 'No microphone was found.';
            if ($('#vsNote')) $('#vsNote').textContent = msg; else toast(msg, 'error');
            return;
        }
        if (!$('#vsTest')) { stop(); return; }
        fill();
        $('#vsTest').innerHTML = `${ic('x', 18)} Stop test`;
        $('#vsTest').classList.replace('btn-primary', 'btn-danger');
        ctx = new AudioContext();
        const an = ctx.createAnalyser();
        an.fftSize = 1024;
        ctx.createMediaStreamSource(stream).connect(an);
        monitor = new Audio();
        monitor.srcObject = stream;
        monitor.volume = p.output;
        if (p.speaker && monitor.setSinkId) monitor.setSinkId(p.speaker).catch(() => {});
        monitor.play().catch(() => {});
        const buf = new Float32Array(an.fftSize), bars = [...pane.querySelectorAll('.vs-bars i')];
        let level = 0;
        const draw = () => {
            an.getFloatTimeDomainData(buf);
            let sum = 0;
            for (const v of buf) sum += v * v;
            const db = 20 * Math.log10(Math.sqrt(sum / buf.length) || 1e-6);
            level = Math.max(Math.min(1, Math.max(0, (db + 60) / 50)), level - .03);
            const lit = Math.round(level * BARS);
            bars.forEach((b, i) => { b.classList.toggle('on', i < lit); b.classList.toggle('hot', i < lit && i > BARS * .85); });
            raf = requestAnimationFrame(draw);
        };
        draw();
    };
    $('#vsTest').addEventListener('click', () => (stream ? stop() : run()));
    $('#vsMic').addEventListener('change', e => { p.mic = e.target.value; save(); if (stream) { stop(); run(); } });
    $('#vsOut').addEventListener('change', e => { p.speaker = e.target.value; save(); monitor?.setSinkId?.(p.speaker).catch(() => {}); });
    $('#vsVol').addEventListener('input', e => { p.output = e.target.value / 100; $('#vsVolN').textContent = `${e.target.value}%`; if (monitor) monitor.volume = p.output; save(); });
    pane.querySelectorAll('[data-vp]').forEach(i => i.addEventListener('change', () => { p[i.dataset.vp] = i.checked; save(); if (stream) { stop(); run(); } }));
    return () => { stop(); navigator.mediaDevices?.removeEventListener?.('devicechange', fill); };
}
