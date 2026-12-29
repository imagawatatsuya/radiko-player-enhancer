// ==UserScript==
// @name         radiko シークバー拡張（6ボタン）
// @namespace    http://tampermonkey.net/
// @version      4.6.0
// @description  ±10/30/60秒、ホイール、矢印キー、Spaceでradiko公式の再生/停止ボタンを直接操作。radiko本体DOM/CSSを極力変更しない安全版
// @match        https://radiko.jp/*
// @grant        unsafeWindow
// @run-at       document-idle
// @noframes
// @homepageURL  https://github.com/imagawatatsuya/radiko-player-enhancer
// @downloadURL  https://raw.githubusercontent.com/imagawatatsuya/radiko-player-enhancer/main/radiko-seekbar-enhancer.user.js
// @updateURL    https://raw.githubusercontent.com/imagawatatsuya/radiko-player-enhancer/main/radiko-seekbar-enhancer.user.js
// ==/UserScript==

(function () {
    'use strict';

    const PAGE = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const NS = '__radikoSeekEnhancerV44';
    if (PAGE[NS] || PAGE.__radikoEnhancerActive) return;
    PAGE[NS] = true;
    PAGE.__radikoEnhancerActive = 'seekbar-controller';

    const STEP = 10;
    const STEP_LARGE = 30;
    const STEP_XLARGE = 60;
    const attachedBars = new WeakSet();
    const POSITION_KEY = 'radiko_seek_panel_position_v1';
    const THEME_KEY = 'radiko_seek_panel_theme_v1';
    let panelTheme = readTheme();
    let panelPosition = readPanelPosition();
    let panelDrag = null;
    let previousPanel = null;

    const log = (...args) => console.debug('[radiko-seek]', ...args);

    function qs(sel, root = document) {
        try { return root.querySelector(sel); } catch (_) { return null; }
    }

    function clamp(v, min, max) {
        return Math.min(max, Math.max(min, v));
    }

    function isInteractiveTarget(el) {
        return !!el && (el.isContentEditable || el.matches?.(
            'button, a, input, textarea, select, summary, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="slider"], [role="textbox"], [role="combobox"], [role="checkbox"], [role="menuitem"], [role="radio"], [role="tab"], [role="switch"], [role="listbox"]'));
    }

    // 読み取り専用。radiko側のstyle/class/data属性は変更しない。
    function getSeekBar() {
        const exact = qs('#seekbar');
        if (exact) {
            const r = exact.getBoundingClientRect();
            if (r.width > 80) return exact;
        }

        const selectors = [
            '[data-testid="seekbar"]',
            '[data-testid*="seek-bar" i]',
            '[data-testid*="seekbar" i]',
            '[role="slider"]'
        ];

        for (const sel of selectors) {
            for (const el of document.querySelectorAll(sel)) {
                const r = el.getBoundingClientRect();
                if (r.width > 120 && r.width > r.height * 4) return el;
            }
        }

        // class名の部分一致は最後の手段。読み取りにしか使わない。
        for (const sel of ['[class*="seekbar" i]', '[class*="seek-bar" i]']) {
            for (const el of document.querySelectorAll(sel)) {
                const r = el.getBoundingClientRect();
                if (r.width > 120 && r.width > r.height * 4) return el;
            }
        }

        return null;
    }

    function getKnob(bar) {
        if (!bar) return null;
        for (const sel of ['.knob', '[class*="thumb" i]', '[class*="handle" i]']) {
            const el = qs(sel, bar);
            if (el && el !== bar) return el;
        }
        return null;
    }

    function toMs(v) {
        if (v == null) return NaN;
        if (v instanceof Date) return v.getTime();
        if (typeof v === 'number') return v < 1e11 ? v * 1000 : v;
        if (typeof v.getTime === 'function') {
            const n = Number(v.getTime());
            if (Number.isFinite(n)) return n;
        }
        const n = Number(v.valueOf?.());
        return Number.isFinite(n) ? n : NaN;
    }

    function playerBounds() {
        try {
            const p = PAGE.player;
            if (!p) return null;
            const ft = typeof p.fttm === 'function' ? p.fttm() : p.fttm;
            const to = typeof p.totm === 'function' ? p.totm() : p.totm;
            const ftMs = toMs(ft);
            const toMsValue = toMs(to);
            if (Number.isFinite(ftMs) && Number.isFinite(toMsValue) && toMsValue > ftMs) {
                return {
                    ftMs,
                    toMs: toMsValue,
                    durationSec: (toMsValue - ftMs) / 1000
                };
            }
        } catch (e) {
            log('playerBounds failed', e);
        }
        return null;
    }

    function parseRadikoTimestamp(s) {
        if (!s) return NaN;
        const m = String(s).match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/);
        if (!m) return NaN;
        return new Date(
            Number(m[1]), Number(m[2]) - 1, Number(m[3]),
            Number(m[4]), Number(m[5]), Number(m[6])
        ).getTime();
    }

    function formatRadikoTimestamp(ms) {
        const d = new Date(ms);
        const p = n => String(n).padStart(2, '0');
        return String(d.getFullYear()) +
            p(d.getMonth() + 1) + p(d.getDate()) +
            p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
    }

    function getPlaybackUrlInput() {
        const direct = [qs('#url'), qs('input[name="url"]')].filter(Boolean);
        for (const el of direct) {
            const v = String(el.value || '');
            if (/([?&])(ft|to|seek)=/i.test(v)) return el;
        }

        // hidden input全走査は旧radiko互換用。値の読み取りのみ。
        for (const el of document.querySelectorAll('input[type="hidden"]')) {
            const v = String(el.value || '');
            if (/([?&])(ft|to|seek)=/i.test(v)) return el;
        }
        return null;
    }

    function parsePlaybackUrl() {
        const input = getPlaybackUrlInput();
        if (!input || !input.value) return null;
        try {
            const u = new URL(input.value, location.href);
            const ftMs = parseRadikoTimestamp(u.searchParams.get('ft'));
            const toMsValue = parseRadikoTimestamp(u.searchParams.get('to'));
            const seekMs = parseRadikoTimestamp(
                u.searchParams.get('seek') || u.searchParams.get('ft')
            );
            if (![ftMs, toMsValue, seekMs].every(Number.isFinite)) return null;
            if (toMsValue <= ftMs) return null;
            return { input, url: u, ftMs, toMs: toMsValue, seekMs };
        } catch (_) {
            return null;
        }
    }

    function restartWithUrl(info, targetMs) {
        try {
            info.url.searchParams.set('seek', formatRadikoTimestamp(targetMs));
            const href = info.url.toString();

            // 旧radikoでのみ使用。ページDOMのstyleは触らない。
            info.input.value = href;

            const p = PAGE.player;
            if (p && typeof p.stop === 'function') {
                try { p.stop(); } catch (_) {}
            }
            if (typeof PAGE.play === 'function') {
                PAGE.play(href);
                return true;
            }
        } catch (e) {
            log('restartWithUrl failed', e);
        }
        return false;
    }

    function seekByUrlDelta(deltaSec) {
        const info = parsePlaybackUrl();
        if (!info) return false;
        const target = clamp(
            info.seekMs + deltaSec * 1000,
            info.ftMs,
            info.toMs - 1000
        );
        return restartWithUrl(info, target);
    }

    function seekByUrlRatio(ratio) {
        const info = parsePlaybackUrl();
        if (!info) return false;
        const target = info.ftMs + clamp(ratio, 0, 1) * (info.toMs - info.ftMs);
        return restartWithUrl(info, Math.min(target, info.toMs - 1000));
    }

    function currentRatioFromDom(bar) {
        if (!bar) return NaN;

        const slider = bar.matches?.('[role="slider"]') ? bar : qs('[role="slider"]', bar);
        if (slider) {
            const min = Number(slider.getAttribute('aria-valuemin'));
            const max = Number(slider.getAttribute('aria-valuemax'));
            const now = Number(slider.getAttribute('aria-valuenow'));
            if ([min, max, now].every(Number.isFinite) && max > min) {
                return clamp((now - min) / (max - min), 0, 1);
            }
        }

        const br = bar.getBoundingClientRect();
        if (!br.width) return NaN;

        const knob = getKnob(bar);
        if (knob) {
            const kr = knob.getBoundingClientRect();
            const x = (kr.left + kr.width / 2) - br.left;
            if (Number.isFinite(x)) return clamp(x / br.width, 0, 1);
        }

        return NaN;
    }

    function durationFromDom(bar) {
        if (bar) {
            const slider = bar.matches?.('[role="slider"]') ? bar : qs('[role="slider"]', bar);
            if (slider) {
                const min = Number(slider.getAttribute('aria-valuemin'));
                const max = Number(slider.getAttribute('aria-valuemax'));
                if (Number.isFinite(min) && Number.isFinite(max) && max > min + 100) {
                    return max - min;
                }
            }
        }

        const bounds = playerBounds();
        if (bounds) return bounds.durationSec;

        const info = parsePlaybackUrl();
        if (info) return (info.toMs - info.ftMs) / 1000;

        return NaN;
    }

    // radiko側のドラッグを模倣するが、style/classは書き換えない。
    function dispatchPointerSeek(bar, ratio) {
        if (!bar) return false;
        const br = bar.getBoundingClientRect();
        if (!br.width || !br.height) return false;

        const knob = getKnob(bar);
        const kr = knob?.getBoundingClientRect();
        const startX = kr && kr.width ? kr.left + kr.width / 2 : br.left + br.width * clamp(ratio, 0, 1);
        const startY = kr && kr.height ? kr.top + kr.height / 2 : br.top + br.height / 2;
        const targetX = br.left + br.width * clamp(ratio, 0, 1);
        const targetY = br.top + br.height / 2;
        const downTarget = knob || bar;

        const base = {
            bubbles: true,
            cancelable: true,
            composed: true,
            button: 0
        };

        try {
            if (typeof PointerEvent === 'function') {
                downTarget.dispatchEvent(new PointerEvent('pointerdown', {
                    ...base,
                    clientX: startX,
                    clientY: startY,
                    buttons: 1,
                    pointerId: 1,
                    pointerType: 'mouse',
                    isPrimary: true
                }));
                document.dispatchEvent(new PointerEvent('pointermove', {
                    ...base,
                    clientX: targetX,
                    clientY: targetY,
                    buttons: 1,
                    pointerId: 1,
                    pointerType: 'mouse',
                    isPrimary: true
                }));
                document.dispatchEvent(new PointerEvent('pointerup', {
                    ...base,
                    clientX: targetX,
                    clientY: targetY,
                    buttons: 0,
                    pointerId: 1,
                    pointerType: 'mouse',
                    isPrimary: true
                }));
            } else {
                downTarget.dispatchEvent(new MouseEvent('mousedown', {
                    ...base, clientX: startX, clientY: startY, buttons: 1
                }));
                document.dispatchEvent(new MouseEvent('mousemove', {
                    ...base, clientX: targetX, clientY: targetY, buttons: 1
                }));
                document.dispatchEvent(new MouseEvent('mouseup', {
                    ...base, clientX: targetX, clientY: targetY, buttons: 0
                }));
            }
            return true;
        } catch (e) {
            log('dispatchPointerSeek failed', e);
            return false;
        }
    }

    function getMedia() {
        try {
            const internal = PAGE.player?._player?._audio;
            if (internal && typeof internal.currentTime === 'number') return internal;
        } catch (_) {}

        const list = [...document.querySelectorAll('audio,video')];
        return list.find(m => !m.paused) || list.find(m => m.currentTime > 0) || list[0] || null;
    }

    function seekMediaDelta(deltaSec) {
        const m = getMedia();
        if (!m || !Number.isFinite(m.currentTime)) return false;
        try {
            let lo = 0;
            let hi = Number.isFinite(m.duration) ? m.duration : NaN;
            if (m.seekable && m.seekable.length) {
                lo = m.seekable.start(0);
                hi = m.seekable.end(m.seekable.length - 1);
            }
            if (!Number.isFinite(hi) || hi <= lo) return false;
            m.currentTime = clamp(m.currentTime + deltaSec, lo, hi - 0.01);
            return true;
        } catch (_) {
            return false;
        }
    }

    function seekMediaRatio(ratio) {
        const m = getMedia();
        if (!m) return false;
        try {
            let lo = 0;
            let hi = Number.isFinite(m.duration) ? m.duration : NaN;
            if (m.seekable && m.seekable.length) {
                lo = m.seekable.start(0);
                hi = m.seekable.end(m.seekable.length - 1);
            }
            if (!Number.isFinite(hi) || hi <= lo) return false;
            m.currentTime = lo + clamp(ratio, 0, 1) * (hi - lo);
            return true;
        } catch (_) {
            return false;
        }
    }

    function seekToRatio(ratio) {
        ratio = clamp(ratio, 0, 1);
        if (seekByUrlRatio(ratio)) return true;
        const bar = getSeekBar();
        if (dispatchPointerSeek(bar, ratio)) return true;
        return seekMediaRatio(ratio);
    }

    function adjustTime(deltaSec) {
        if (seekByUrlDelta(deltaSec)) return true;

        const bar = getSeekBar();
        const ratio = currentRatioFromDom(bar);
        const durationSec = durationFromDom(bar);
        if (Number.isFinite(ratio) && Number.isFinite(durationSec) && durationSec > 0) {
            const next = clamp(ratio + deltaSec / durationSec, 0, 1);
            if (dispatchPointerSeek(bar, next)) return true;
        }

        return seekMediaDelta(deltaSec);
    }

    function onSeekBarClick(e) {
        if (!e.isTrusted || e.button !== 0) return;
        const bar = getSeekBar();
        if (!bar || !bar.contains(e.target)) return;
        if (e.target.closest?.('.knob,[class*="thumb" i],[class*="handle" i]')) return;

        const r = bar.getBoundingClientRect();
        if (!r.width) return;
        const ratio = clamp((e.clientX - r.left) / r.width, 0, 1);

        // 公式clickを妨害しない。こちらは補助操作だけを行う。
        seekToRatio(ratio);
    }

    function onWheel(e) {
        const bar = getSeekBar();
        if (!bar || !bar.contains(e.target)) return;
        e.preventDefault();
        adjustTime(e.deltaY > 0 ? -STEP : STEP);
    }

    function isVisible(el) {
        if (!el) return false;
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden';
    }

    function findNativePlayStopButton() {
        // 現行radikoのタイムフリー詳細画面。
        // ユーザー確認済みDOM:
        //   再生: a.play-radio.btn--play[data-elabel="play"]
        //   停止: a.play-radio.btn--stop[data-elabel="stop"]
        // 広い部分一致セレクタは使わず、radiko公式ボタンだけを対象にする。
        const selectors = [
            '.live-detail__play a.play-radio[data-elabel="play"]',
            '.live-detail__play a.play-radio[data-elabel="stop"]',
            '.live-detail__play a.play-radio.btn--play',
            '.live-detail__play a.play-radio.btn--stop'
        ];

        for (const sel of selectors) {
            const el = qs(sel);
            if (el && isVisible(el)) return el;
        }
        return null;
    }

    function togglePlayback() {
        // radiko自身の再生/停止処理をそのまま呼ぶ。
        // audio要素や旧player APIを直接触るとradiko内部状態とずれるため、
        // v4.4以降は公式ボタン以外へフォールバックしない。
        const btn = findNativePlayStopButton();
        if (!btn) {
            log('official play/stop button not found');
            return false;
        }

        try {
            btn.click();
            log('official play/stop clicked:', btn.getAttribute('data-elabel') || btn.className);
            return true;
        } catch (e) {
            log('official play/stop click failed', e);
            return false;
        }
    }

    function onKeydown(e) {
        if (panelDrag || e.defaultPrevented || e.composedPath().some(isInteractiveTarget)) return;
        if (e.altKey || e.ctrlKey || e.metaKey) return;

        // IME ON/OFF・変換状態に依存しない物理キー判定。
        if (e.code === 'Space') {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) togglePlayback();
            return;
        }

        switch (e.key) {
            case 'ArrowLeft':
                e.preventDefault();
                adjustTime(-STEP);
                break;
            case 'ArrowRight':
                e.preventDefault();
                adjustTime(STEP);
                break;
            case 'ArrowUp':
                e.preventDefault();
                adjustTime(STEP_LARGE);
                break;
            case 'ArrowDown':
                e.preventDefault();
                adjustTime(-STEP_LARGE);
                break;
        }
    }

    function readPanelPosition() {
        try {
            const value = JSON.parse(localStorage.getItem(POSITION_KEY));
            if (value && Number.isFinite(value.x) && Number.isFinite(value.y)) {
                return { x: value.x, y: value.y };
            }
        } catch (_) {}
        return null;
    }

    function readTheme() {
        try {
            const value = localStorage.getItem(THEME_KEY);
            if (value === 'light' || value === 'dark') return value;
        } catch (_) {}
        return 'auto';
    }

    function savePanelPosition() {
        try {
            if (panelPosition) localStorage.setItem(POSITION_KEY, JSON.stringify(panelPosition));
            else localStorage.removeItem(POSITION_KEY);
        } catch (_) {}
    }

    function setupPanelMovement(host, handle, reset) {
        // If radiko rebuilds the host, release listeners belonging to the removed panel.
        if (previousPanel) previousPanel();
        const controller = new AbortController();
        const signal = controller.signal;
        const margin = 12;

        function place(x, y) {
            reset.hidden = false;
            const r = host.getBoundingClientRect();
            const position = {
                x: Math.round(clamp(x, margin, Math.max(margin, document.documentElement.clientWidth - r.width - margin))),
                y: Math.round(clamp(y, margin, Math.max(margin, document.documentElement.clientHeight - r.height - margin)))
            };
            host.style.right = 'auto';
            host.style.bottom = 'auto';
            host.style.left = position.x + 'px';
            host.style.top = position.y + 'px';
            return position;
        }

        function restore() {
            if (panelPosition) {
                place(panelPosition.x, panelPosition.y);
            } else {
                host.style.removeProperty('left');
                host.style.removeProperty('top');
                host.style.right = margin + 'px';
                host.style.bottom = margin + 'px';
                reset.hidden = true;
            }
        }

        function finish(commit) {
            const drag = panelDrag;
            if (!drag) return;
            panelDrag = null;
            handle.classList.remove('dragging');
            try {
                if (handle.hasPointerCapture(drag.id)) handle.releasePointerCapture(drag.id);
            } catch (_) {}
            if (!drag.moving) return;
            if (commit && drag.position) {
                panelPosition = drag.position;
                savePanelPosition();
            } else {
                restore();
            }
        }

        handle.addEventListener('pointerdown', e => {
            if (panelDrag || e.button !== 0 || e.isPrimary === false) return;
            e.preventDefault();
            e.stopPropagation();
            const r = host.getBoundingClientRect();
            panelDrag = {
                id: e.pointerId, startX: e.clientX, startY: e.clientY,
                offsetX: e.clientX - r.left, offsetY: e.clientY - r.top,
                moving: false, position: null
            };
            try { handle.setPointerCapture(e.pointerId); } catch (_) {}
        }, { signal });

        window.addEventListener('pointermove', e => {
            const drag = panelDrag;
            if (!drag || drag.id !== e.pointerId) return;
            if (e.pointerType === 'mouse' && e.buttons === 0) {
                finish(true);
                return;
            }
            if (!drag.moving && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 4) return;
            e.preventDefault();
            e.stopPropagation();
            drag.moving = true;
            handle.classList.add('dragging');
            drag.position = place(e.clientX - drag.offsetX, e.clientY - drag.offsetY);
        }, { capture: true, passive: false, signal });

        window.addEventListener('pointerup', e => {
            if (!panelDrag || panelDrag.id !== e.pointerId) return;
            e.preventDefault();
            e.stopPropagation();
            finish(true);
        }, { capture: true, signal });
        window.addEventListener('pointercancel', e => {
            if (panelDrag?.id === e.pointerId) finish(false);
        }, { capture: true, signal });
        handle.addEventListener('lostpointercapture', e => {
            if (panelDrag?.id === e.pointerId) finish(false);
        }, { signal });
        window.addEventListener('blur', () => finish(false), { signal });
        window.addEventListener('resize', () => {
            finish(false);
            restore();
        }, { signal });

        handle.addEventListener('keydown', e => {
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
            if (!delta) return;
            e.preventDefault();
            e.stopPropagation();
            const r = host.getBoundingClientRect();
            const step = e.shiftKey ? 50 : 10;
            panelPosition = place(r.left + delta[0] * step, r.top + delta[1] * step);
            savePanelPosition();
        }, { signal });
        reset.addEventListener('click', () => {
            finish(false);
            panelPosition = null;
            savePanelPosition();
            restore();
            handle.focus({ preventScroll: true });
        }, { signal });
        previousPanel = () => { finish(false); controller.abort(); };
        restore();
    }

    // Shadow DOM内に完全隔離。radiko本体CSSと相互干渉させない。
    function addControls() {
        if (document.getElementById('radiko-seek-enhancer-host-v44')) return;
        if (!document.body) return;

        const host = document.createElement('div');
        host.id = 'radiko-seek-enhancer-host-v44';
        host.dataset.theme = panelTheme;
        host.style.cssText = [
            'all:initial',
            'position:fixed',
            'right:12px',
            'bottom:12px',
            'z-index:2147483647',
            'display:block',
            'width:max-content',
            'max-width:calc(100vw - 24px)',
            'height:auto',
            'margin:0',
            'padding:0',
            'border:0',
            'contain:layout style paint'
        ].join(';');

        const shadow = host.attachShadow({ mode: 'open' });
        const style = document.createElement('style');
        style.textContent = `
            :host {
                all: initial;
                --r-scheme: light;
                --r-bg: #fff; --r-fg: #222; --r-surface: #f5f5f5;
                --r-hover: #e9e9e9; --r-border: #737373; --r-focus: #005fcc;
            }
            :host([data-theme="dark"]) {
                --r-scheme: dark;
                --r-bg: #202124; --r-fg: #f1f3f4; --r-surface: #303236;
                --r-hover: #414349; --r-border: #a2a4aa; --r-focus: #8ac7ff;
            }
            @media (prefers-color-scheme: dark) {
                :host([data-theme="auto"]) {
                    --r-scheme: dark;
                    --r-bg: #202124; --r-fg: #f1f3f4; --r-surface: #303236;
                    --r-hover: #414349; --r-border: #a2a4aa; --r-focus: #8ac7ff;
                }
            }
            .box {
                color-scheme: var(--r-scheme);
                display: flex;
                align-items: center;
                flex-wrap: wrap;
                gap: 4px;
                box-sizing: border-box;
                padding: 6px;
                border-radius: 6px;
                background: var(--r-bg);
                color: var(--r-fg);
                box-shadow: 0 2px 10px rgba(0,0,0,.35);
                font: 12px/1.2 sans-serif;
                max-width: calc(100vw - 24px);
                max-height: calc(100vh - 24px);
                overflow: auto;
            }
            button, select {
                box-sizing: border-box;
                border: 1px solid var(--r-border);
                border-radius: 4px;
                background: var(--r-surface);
                color: var(--r-fg);
                padding: 4px 7px;
                margin: 0;
                cursor: pointer;
                font: inherit;
                line-height: 1.2;
                min-height: 28px;
                max-width: 100%;
            }
            button { appearance: none; white-space: nowrap; }
            button:hover { background: var(--r-hover); }
            .theme-control { display: inline-flex; align-items: center; gap: 3px; }
            .box :focus-visible { outline: 3px solid var(--r-focus); outline-offset: 1px; }
            .drag-handle { cursor: grab; touch-action: none; user-select: none; }
            .drag-handle.dragging { cursor: grabbing; }
            .position-reset[hidden] { display: none; }
            @media (forced-colors: active) {
                :host, :host([data-theme]) {
                    --r-bg: Canvas; --r-fg: CanvasText; --r-surface: ButtonFace;
                    --r-hover: ButtonFace; --r-border: ButtonText; --r-focus: Highlight;
                }
                .box { border: 1px solid CanvasText; box-shadow: none; }
            }
        `;

        const box = document.createElement('div');
        box.className = 'box';
        box.setAttribute('role', 'group');
        box.setAttribute('aria-label', 'radiko シーク操作');

        const handle = document.createElement('button');
        handle.type = 'button';
        handle.className = 'drag-handle';
        handle.textContent = '⠿ SEEK';
        handle.title = 'ドラッグで移動（キーボード：矢印キー）';
        handle.setAttribute('aria-label', '操作パネルを移動。ドラッグまたは矢印キー');
        box.appendChild(handle);

        const defs = [
            ['−60', '60秒戻す', -STEP_XLARGE],
            ['−30', '30秒戻す (↓)', -STEP_LARGE],
            ['−10', '10秒戻す (←)', -STEP],
            ['+10', '10秒進む (→)', STEP],
            ['+30', '30秒進む (↑)', STEP_LARGE],
            ['+60', '60秒進む', STEP_XLARGE]
        ];

        for (const [text, title, delta] of defs) {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = text;
            b.title = title;
            b.setAttribute('aria-label', Math.abs(delta) + '秒' + (delta < 0 ? '戻る' : '進む'));
            b.addEventListener('click', e => {
                e.preventDefault();
                e.stopPropagation();
                adjustTime(delta);
            });
            box.appendChild(b);
        }

        const reset = document.createElement('button');
        reset.type = 'button';
        reset.className = 'position-reset';
        reset.textContent = '位置リセット';
        reset.hidden = true;
        box.appendChild(reset);

        const themeLabel = document.createElement('label');
        themeLabel.className = 'theme-control';
        themeLabel.textContent = '表示 ';
        const theme = document.createElement('select');
        theme.className = 'theme-select';
        theme.setAttribute('aria-label', '操作パネルの表示テーマ');
        for (const [value, label] of [['auto', '自動'], ['light', 'ライト'], ['dark', 'ダーク']]) {
            const opt = document.createElement('option');
            opt.value = value;
            opt.textContent = label;
            theme.appendChild(opt);
        }
        theme.value = panelTheme;
        theme.addEventListener('change', () => {
            panelTheme = theme.value;
            host.dataset.theme = panelTheme;
            try { localStorage.setItem(THEME_KEY, panelTheme); } catch (_) {}
        });
        themeLabel.appendChild(theme);
        box.appendChild(themeLabel);

        shadow.append(style, box);
        document.body.appendChild(host);
        setupPanelMovement(host, handle, reset);
    }

    function attachSeekBar() {
        const bar = getSeekBar();
        if (!bar || attachedBars.has(bar)) return;
        attachedBars.add(bar);
        bar.addEventListener('click', onSeekBarClick, false);
        bar.addEventListener('wheel', onWheel, { passive: false });
        log('seekbar attached');
    }

    function init() {
        document.addEventListener('keydown', onKeydown, true);

        // SPA監視でDOM全体をMutationObserverしない。軽い定期確認だけにする。
        addControls();
        attachSeekBar();
        setInterval(() => {
            addControls();
            attachSeekBar();
        }, 2000);

        log('v4.6 initialized');
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
