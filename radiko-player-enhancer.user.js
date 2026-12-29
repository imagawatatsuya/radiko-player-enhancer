// ==UserScript==
// @name         radiko スキップ操作拡張（10ボタン）
// @namespace    https://github.com/imagawatatsuya/radiko-player-enhancer
// @version      1.2.0
// @description  radikoプレイヤーUIの下に指定秒数スキップする大きめボタン、キー割り当て設定、音量キー操作、音量記憶を追加します
// @author       hetima / modified
// @match        *://radiko.jp/*
// @grant        unsafeWindow
// @run-at       document-end
// @noframes
// @homepageURL  https://github.com/imagawatatsuya/radiko-player-enhancer
// @supportURL   https://github.com/imagawatatsuya/radiko-player-enhancer/issues
// @downloadURL  https://raw.githubusercontent.com/imagawatatsuya/radiko-player-enhancer/main/radiko-player-enhancer.user.js
// @updateURL    https://raw.githubusercontent.com/imagawatatsuya/radiko-player-enhancer/main/radiko-player-enhancer.user.js
// ==/UserScript==

(function () {
    'use strict';

    // Both variants use the same shortcut keys. Never activate both on one page.
    var page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    if (page.__radikoEnhancerActive) return;
    page.__radikoEnhancerActive = 'skip-controller';

    /*
        radiko skip 改訂版

        追加機能：
        - 最大移動幅を 5分 に変更
        - 大きめボタンUI
        - キーボード操作
        - キー割り当てオプション画面
        - localStorage に設定保存
        - Space キーで再生/停止（オプションでON/OFF可能）
        - Shift+矢印キーで音量調整（オプションで変更可能）
        - 音量調整はUIだけでなく、radiko側のドラッグ処理に近いイベントを発火
        - 最後に設定した音量を記憶し、別番組・再読み込み後にも復元

        デフォルトキー割り当て：
        ←        -1分
        →        +1分
        ↑        +3分
        ↓        -3分
        Ctrl+←   -5分
        Ctrl+→   +5分
        Space     再生/停止
        Shift+←   音量 -5
        Shift+→   音量 +5
        Shift+↑   音量 +10
        Shift+↓   音量 -10
    */

    var STORAGE_KEY = 'radiko_skip_options_v1';
    var VOLUME_STORAGE_KEY = 'radiko_skip_last_volume_v1';
    var POSITION_STORAGE_KEY = 'radiko_skip_panel_position_v1';
    var THEME_STORAGE_KEY = 'radiko_skip_panel_theme_v1';
    var panelTheme = readTheme();
    var modalReturnFocus = null;


    var DEFAULT_OPTIONS = {
        keyboardEnabled: true,
        autoPlay: true,
        rememberVolume: true,
        keymap: {
            'ArrowLeft': -60,
            'ArrowRight': 60,
            'ArrowUp': 180,
            'ArrowDown': -180,
            'Ctrl+ArrowLeft': -300,
            'Ctrl+ArrowRight': 300,
            'Shift+ArrowLeft': 'volDown5',
            'Shift+ArrowRight': 'volUp5',
            'Shift+ArrowUp': 'volUp10',
            'Shift+ArrowDown': 'volDown10',
            'Space': 'playpause'
        }
    };

    var SKIP_BUTTONS = [
        [-300, '↶ -5分'],
        [-180, '↶ -3分'],
        [-60,  '↶ -1分'],
        [-30,  '↶ -30秒'],
        [-10,  '↶ -10秒'],

        [10,   '+10秒 ↷'],
        [30,   '+30秒 ↷'],
        [60,   '+1分 ↷'],
        [180,  '+3分 ↷'],
        [300,  '+5分 ↷']
    ];

    var MOVE_OPTIONS = [
        { value: '', label: '未割り当て' },
        { value: '-300', label: '-5分' },
        { value: '-180', label: '-3分' },
        { value: '-60',  label: '-1分' },
        { value: '-30',  label: '-30秒' },
        { value: '-10',  label: '-10秒' },
        { value: '10',   label: '+10秒' },
        { value: '30',   label: '+30秒' },
        { value: '60',   label: '+1分' },
        { value: '180',  label: '+3分' },
        { value: '300',  label: '+5分' },
        { value: 'playpause', label: '再生/停止' },
        { value: 'volUp10',   label: '音量 +10' },
        { value: 'volUp5',    label: '音量 +5' },
        { value: 'volDown5',  label: '音量 -5' },
        { value: 'volDown10', label: '音量 -10' }
    ];

    var KEY_ROWS = [
        { id: 'Space',           label: 'Space',       keyLabel: 'スペース' },
        { id: 'ArrowLeft',       label: '←',           keyLabel: '左矢印' },
        { id: 'ArrowRight',      label: '→',           keyLabel: '右矢印' },
        { id: 'ArrowUp',         label: '↑',           keyLabel: '上矢印' },
        { id: 'ArrowDown',       label: '↓',           keyLabel: '下矢印' },
        { id: 'Ctrl+ArrowLeft',  label: 'Ctrl + ←',    keyLabel: 'Ctrl + 左矢印' },
        { id: 'Ctrl+ArrowRight', label: 'Ctrl + →',    keyLabel: 'Ctrl + 右矢印' },
        { id: 'Shift+ArrowLeft', label: 'Shift + ←',   keyLabel: 'Shift + 左矢印' },
        { id: 'Shift+ArrowRight',label: 'Shift + →',   keyLabel: 'Shift + 右矢印' },
        { id: 'Shift+ArrowUp',   label: 'Shift + ↑',   keyLabel: 'Shift + 上矢印' },
        { id: 'Shift+ArrowDown', label: 'Shift + ↓',   keyLabel: 'Shift + 下矢印' }
    ];

    var options = loadOptions();
    var initialized = false;
    var panelWrap = null;
    var panelPosition = loadPanelPosition();
    var panelDrag = null;

    var _restoreTimers = [];
    var _lastUserVolumeSet = 0;
    var _volumeRestoreInProgress = false;
    var _isUserDraggingVolume = false;

    initWhenReady();
    setupKeyboard();
    setupRememberedVolumeRestore();

    if (options.autoPlay) {
        tryAutoPlay();
    }

    function clearAllRestoreTimers() {
        _restoreTimers.forEach(function (id) { clearTimeout(id); });
        _restoreTimers = [];
    }

    function initWhenReady() {
        var timer = setInterval(function () {
            var playerArea = document.querySelector('#stream-player');
            if (!playerArea) return;

            clearInterval(timer);
            initUI();
        }, 500);
    }

    function initUI() {
        if (initialized) return;
        initialized = true;

        injectStyle();

        var wrap = getSkipButtons();
        if (!wrap) return;

        panelWrap = wrap;
        createSkipUI(wrap);
        setupPanelMovement();
        if (panelPosition) placeFloating(panelPosition.x, panelPosition.y);
        scheduleRestoreVolume('initUI');
    }

    function createSkipUI(wrap) {
        wrap.innerHTML = '';
        wrap.setAttribute('role', 'group');
        wrap.setAttribute('aria-label', 'radiko スキップ操作');
        wrap.dataset.theme = panelTheme;

        var main = document.createElement('div');
        main.className = 'my-skip-main';

        var topLine = document.createElement('div');
        topLine.className = 'my-skip-direction-line';

        var leftLabel = document.createElement('div');
        leftLabel.className = 'my-skip-direction my-skip-left-label';
        leftLabel.textContent = '← もどる';

        var rightLabel = document.createElement('div');
        rightLabel.className = 'my-skip-direction my-skip-right-label';
        rightLabel.textContent = 'すすむ →';

        var positionControls = document.createElement('div');
        positionControls.className = 'my-skip-position-controls';

        var handle = document.createElement('button');
        handle.type = 'button';
        handle.className = 'my-skip-drag-handle';
        handle.textContent = '⠿ 移動';
        handle.title = 'ドラッグで移動（キーボード：矢印キー）';
        handle.setAttribute('aria-label', '操作パネルを移動。ドラッグまたは矢印キー');
        handle.addEventListener('pointerdown', startPanelDrag);
        handle.addEventListener('keydown', movePanelByKey);

        var resetPosition = document.createElement('button');
        resetPosition.type = 'button';
        resetPosition.className = 'my-skip-position-reset';
        resetPosition.textContent = '位置をリセット';
        resetPosition.addEventListener('click', resetPanelPosition);

        positionControls.appendChild(handle);
        positionControls.appendChild(resetPosition);
        positionControls.appendChild(createThemeControl());
        topLine.appendChild(leftLabel);
        topLine.appendChild(positionControls);
        topLine.appendChild(rightLabel);

        var buttonRow = document.createElement('div');
        buttonRow.className = 'my-skip-button-row';

        SKIP_BUTTONS.forEach(function (item, index) {
            if (index === 5) {
                var divider = document.createElement('span');
                divider.className = 'my-skip-divider';
                buttonRow.appendChild(divider);
            }

            var val = item[0];
            var label = item[1];

            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'my-skip-button';
            button.textContent = label;
            button.setAttribute('aria-label', (Math.abs(val) >= 60 ?
                Math.abs(val) / 60 + '分' : Math.abs(val) + '秒') +
                (val < 0 ? '戻る' : '進む'));

            if (val < 0) {
                button.classList.add('my-skip-back');
            } else {
                button.classList.add('my-skip-forward');
            }

            button.addEventListener('click', function () {
                skipPosition(val);
            }, false);

            buttonRow.appendChild(button);
        });

        var bottomRow = document.createElement('div');
        bottomRow.className = 'my-skip-bottom-row';

        var hint = document.createElement('div');
        hint.className = 'my-skip-hint';
        hint.textContent = getKeyboardHintText();

        var settingButton = document.createElement('button');
        settingButton.type = 'button';
        settingButton.className = 'my-skip-setting-button';
        settingButton.textContent = '⚙ キー設定';
        settingButton.addEventListener('click', openOptionsModal, false);

        bottomRow.appendChild(hint);
        bottomRow.appendChild(settingButton);

        main.appendChild(topLine);
        main.appendChild(buttonRow);
        main.appendChild(bottomRow);

        wrap.appendChild(main);
    }

    function readTheme() {
        try {
            var value = localStorage.getItem(THEME_STORAGE_KEY);
            if (value === 'light' || value === 'dark') return value;
        } catch (e) {}
        return 'auto';
    }

    function createThemeControl() {
        var label = document.createElement('label');
        label.className = 'my-skip-theme-control';
        label.textContent = '表示 ';
        var select = document.createElement('select');
        select.className = 'my-skip-theme-select';
        select.setAttribute('aria-label', '操作パネルの表示テーマ');
        [['auto', '自動'], ['light', 'ライト'], ['dark', 'ダーク']].forEach(function (item) {
            var opt = document.createElement('option');
            opt.value = item[0];
            opt.textContent = item[1];
            select.appendChild(opt);
        });
        select.value = panelTheme;
        select.addEventListener('change', function () {
            panelTheme = select.value;
            panelWrap.dataset.theme = panelTheme;
            try { localStorage.setItem(THEME_STORAGE_KEY, panelTheme); } catch (e) {}
        });
        label.appendChild(select);
        return label;
    }

    function loadPanelPosition() {
        try {
            var value = JSON.parse(localStorage.getItem(POSITION_STORAGE_KEY));
            if (value && typeof value.x === 'number' && typeof value.y === 'number' &&
                Number.isFinite(value.x) && Number.isFinite(value.y)) {
                return { x: value.x, y: value.y };
            }
        } catch (e) {
        }
        return null;
    }

    function savePanelPosition() {
        try {
            if (panelPosition) localStorage.setItem(POSITION_STORAGE_KEY, JSON.stringify(panelPosition));
            else localStorage.removeItem(POSITION_STORAGE_KEY);
        } catch (e) {
        }
    }

    function placeFloating(x, y) {
        if (!panelWrap) return null;
        panelWrap.classList.add('my-skip-floating');
        // Use the viewport, independent of the player's stacking/overflow contexts.
        if (panelWrap.parentNode !== document.body) document.body.appendChild(panelWrap);
        var rect = panelWrap.getBoundingClientRect();
        var position = {
            x: Math.round(clamp(x, 8, Math.max(8, document.documentElement.clientWidth - rect.width - 8))),
            y: Math.round(clamp(y, 8, Math.max(8, document.documentElement.clientHeight - rect.height - 8)))
        };
        panelWrap.style.left = position.x + 'px';
        panelWrap.style.top = position.y + 'px';
        return position;
    }

    function dockPanel() {
        if (!panelWrap) return;
        panelWrap.classList.remove('my-skip-floating');
        panelWrap.style.removeProperty('left');
        panelWrap.style.removeProperty('top');
        var playerArea = document.querySelector('#stream-player');
        if (playerArea) playerArea.appendChild(panelWrap);
        else panelWrap.remove();
    }

    function resetPanelPosition() {
        finishPanelDrag(false);
        panelPosition = null;
        savePanelPosition();
        dockPanel();
        var handle = panelWrap && panelWrap.querySelector('.my-skip-drag-handle');
        if (handle) handle.focus({ preventScroll: true });
    }

    function startPanelDrag(event) {
        if (panelDrag || event.button !== 0 || event.isPrimary === false) return;
        event.preventDefault();
        event.stopPropagation();
        var rect = panelWrap.getBoundingClientRect();
        var grip = event.currentTarget.getBoundingClientRect();
        panelDrag = {
            id: event.pointerId, handle: event.currentTarget,
            startX: event.clientX, startY: event.clientY,
            offsetX: event.clientX - rect.left, offsetY: event.clientY - rect.top,
            gripX: event.clientX - grip.left, gripY: event.clientY - grip.top,
            moving: false, position: null
        };
        try { event.currentTarget.setPointerCapture(event.pointerId); } catch (e) {}
    }

    function movePanelDrag(event) {
        var drag = panelDrag;
        if (!drag || event.pointerId !== drag.id) return;
        if (event.pointerType === 'mouse' && event.buttons === 0) {
            finishPanelDrag(true);
            return;
        }
        if (!drag.moving && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
        event.preventDefault();
        event.stopPropagation();
        if (!drag.moving) {
            drag.moving = true;
            document.documentElement.classList.add('my-skip-panel-dragging');
            if (!panelWrap.classList.contains('my-skip-floating')) {
                placeFloating(event.clientX - drag.offsetX, event.clientY - drag.offsetY);
                // The floating panel can be narrower than the docked panel.
                // Keep the grabbed part of the handle under the pointer.
                var rect = panelWrap.getBoundingClientRect();
                var grip = drag.handle.getBoundingClientRect();
                drag.offsetX = grip.left - rect.left + drag.gripX;
                drag.offsetY = grip.top - rect.top + drag.gripY;
                try { drag.handle.setPointerCapture(drag.id); } catch (e) {}
            }
        }
        drag.position = placeFloating(event.clientX - drag.offsetX, event.clientY - drag.offsetY);
    }

    function finishPanelDrag(commit) {
        var drag = panelDrag;
        if (!drag) return;
        panelDrag = null;
        document.documentElement.classList.remove('my-skip-panel-dragging');
        try { if (drag.handle.hasPointerCapture(drag.id)) drag.handle.releasePointerCapture(drag.id); } catch (e) {}
        if (!drag.moving) return;
        if (commit && drag.position) {
            panelPosition = drag.position;
            savePanelPosition();
        } else if (panelPosition) {
            placeFloating(panelPosition.x, panelPosition.y);
        } else {
            dockPanel();
        }
    }

    function movePanelByKey(event) {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        var delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
        if (!delta) return;
        event.preventDefault();
        event.stopPropagation();
        var rect = panelWrap.getBoundingClientRect();
        var step = event.shiftKey ? 50 : 10;
        panelPosition = placeFloating(rect.left + delta[0] * step, rect.top + delta[1] * step);
        savePanelPosition();
        event.currentTarget.focus({ preventScroll: true });
    }

    function setupPanelMovement() {
        document.addEventListener('pointermove', movePanelDrag, { capture: true, passive: false });
        document.addEventListener('pointerup', function (event) {
            if (!panelDrag || panelDrag.id !== event.pointerId) return;
            event.preventDefault();
            event.stopPropagation();
            finishPanelDrag(true);
        }, true);
        document.addEventListener('pointercancel', function (event) {
            if (panelDrag && panelDrag.id === event.pointerId) finishPanelDrag(false);
        }, true);
        window.addEventListener('blur', function () { finishPanelDrag(false); });
        window.addEventListener('resize', function () {
            if (panelDrag) finishPanelDrag(false);
            if (panelPosition) placeFloating(panelPosition.x, panelPosition.y);
        });
        // The player's DOM may be replaced on a program change.
        new MutationObserver(function () {
            if (!panelWrap || panelWrap.isConnected) return;
            if (panelPosition) placeFloating(panelPosition.x, panelPosition.y);
            else if (document.querySelector('#stream-player')) dockPanel();
        }).observe(document.body, { childList: true, subtree: true });
    }

    /*
        unsafeWindow.play(url) にurlを投げるだけでシークできるみたいなのだが、
        上手くいかないことが多かったのでシークバーの操作をエミュレートすることにした
    */
    function skipPosition(secs) {
        secs = Number(secs);
        if (!secs) return;

        if (!unsafeWindow.$ || !unsafeWindow.player) return;

        var seekBar = unsafeWindow.$("#seekbar");
        if (!seekBar || seekBar.length === 0) return;

        var knob = seekBar.find(".knob");
        if (!knob || knob.length === 0) return;

        if (knob.is(':hidden')) return;

        var playTime = (unsafeWindow.player.totm() - unsafeWindow.player.fttm()) / 1000;
        if (!playTime || playTime <= 0) return;

        var secsWidth = seekBar.width() / playTime;
        var x = knob.position().left + (secsWidth * secs);

        if (x < 0) x = 0;

        var maxX = seekBar.width();
        if (x > maxX) x = maxX;

        knob.css('left', x);

        unsafeWindow.$.Radiko.Player.View.seekBarView.onDragSeekKnob();
    }

    function togglePlayPause() {
        var playBtn = document.querySelector('a.play-radio.btn--play');
        var stopBtn = document.querySelector('a.play-radio.btn--stop');
        if (playBtn) {
            playBtn.click();
            scheduleRestoreVolume('playButton');
        } else if (stopBtn) {
            stopBtn.click();
        }
    }

    function adjustVolume(delta) {
        delta = Number(delta);
        if (!delta) return;

        _lastUserVolumeSet = Date.now();
        clearAllRestoreTimers();

        var currentRatio = getCurrentVolumeRatio();
        var nextRatio = clamp(currentRatio + (delta / 100), 0, 1);

        setVolumeRatio(nextRatio, true);
    }

    function setVolumeRatio(ratio, shouldSave) {
        ratio = clamp(Number(ratio), 0, 1);

        if (shouldSave) {
            _lastUserVolumeSet = Date.now();
            clearAllRestoreTimers();
        }

        _volumeRestoreInProgress = true;

        var control = getVolumeControl();
        if (control) {
            var track = control.track;
            var trackRect = track.getBoundingClientRect();
            var trackWidth = trackRect.width || track.offsetWidth;

            if (trackWidth) {
                simulateVolumeDrag(control.knob, track, ratio);
                syncVolumeUI(control.knob, track, ratio);
            }
        }

        applyMediaElementVolume(ratio);

        if (shouldSave && options.rememberVolume) {
            saveVolumeRatio(ratio);
        }

        setTimeout(function () {
            _volumeRestoreInProgress = false;
        }, 100);
    }

    function getVolumeControl() {
        var knob = document.querySelector('[data-eaction="seek"][data-elabel="volume"]');
        if (!knob) return null;

        var track = null;
        if (knob.closest) {
            track = knob.closest('.volume-slider');
        }
        if (!track) track = knob.parentElement;
        if (!track) return null;

        return { knob: knob, track: track };
    }

    function getCurrentVolumeRatio() {
        var control = getVolumeControl();
        if (control) {
            var trackRect = control.track.getBoundingClientRect();
            var trackWidth = trackRect.width || control.track.offsetWidth;
            if (trackWidth) {
                return clamp(getCurrentVolumePercent(control.knob, control.track, trackWidth) / 100, 0, 1);
            }
        }

        var media = document.querySelector('audio, video');
        if (media && typeof media.volume === 'number') {
            return clamp(media.volume, 0, 1);
        }

        var saved = getSavedVolumeRatio();
        if (saved !== null) return saved;

        return 1;
    }

    function getCurrentVolumePercent(knob, track, trackWidth) {
        var styleLeft = String(knob.style.left || '');

        if (styleLeft.indexOf('%') !== -1) {
            return clamp(parseFloat(styleLeft), 0, 100);
        }

        var left = parseFloat(styleLeft);

        if (!isFinite(left)) {
            var knobRect = knob.getBoundingClientRect();
            var trackRect = track.getBoundingClientRect();
            left = (knobRect.left + knobRect.width / 2) - trackRect.left;
        }

        if (!isFinite(left)) left = trackWidth;

        return clamp((left / trackWidth) * 100, 0, 100);
    }

    function simulateVolumeDrag(knob, track, ratio) {
        var doc = unsafeWindow.document || document;
        var win = unsafeWindow || window;
        var trackRect = track.getBoundingClientRect();
        var knobRect = knob.getBoundingClientRect();
        var startX = knobRect.left + knobRect.width / 2;
        var startY = knobRect.top + knobRect.height / 2;
        var endX = trackRect.left + (trackRect.width * ratio);
        var endY = trackRect.top + trackRect.height / 2;

        fireMouseEvent(knob, 'mouseover', startX, startY, 0, win);
        fireMouseEvent(knob, 'mousemove', startX, startY, 0, win);
        fireMouseEvent(knob, 'mousedown', startX, startY, 1, win);
        fireMouseEvent(doc, 'mousemove', endX, endY, 1, win);
        fireMouseEvent(doc, 'mouseup', endX, endY, 0, win);

        fireJQueryMouseEvent(knob, doc, startX, startY, endX, endY);
    }

    function fireMouseEvent(target, type, x, y, buttons, win) {
        if (!target) return;

        var MouseEventCtor = win.MouseEvent || window.MouseEvent;
        var event = new MouseEventCtor(type, {
            bubbles: true,
            cancelable: true,
            view: win,
            clientX: Math.round(x),
            clientY: Math.round(y),
            screenX: Math.round(x),
            screenY: Math.round(y),
            button: 0,
            buttons: buttons
        });

        target.dispatchEvent(event);
    }

    function fireJQueryMouseEvent(knob, doc, startX, startY, endX, endY) {
        var $ = unsafeWindow.$;
        if (!$ || !$.Event) return;

        try {
            $(knob).trigger($.Event('mousedown', {
                which: 1,
                button: 0,
                pageX: Math.round(startX + window.pageXOffset),
                pageY: Math.round(startY + window.pageYOffset),
                clientX: Math.round(startX),
                clientY: Math.round(startY)
            }));

            $(doc).trigger($.Event('mousemove', {
                which: 1,
                button: 0,
                pageX: Math.round(endX + window.pageXOffset),
                pageY: Math.round(endY + window.pageYOffset),
                clientX: Math.round(endX),
                clientY: Math.round(endY)
            }));

            $(doc).trigger($.Event('mouseup', {
                which: 1,
                button: 0,
                pageX: Math.round(endX + window.pageXOffset),
                pageY: Math.round(endY + window.pageYOffset),
                clientX: Math.round(endX),
                clientY: Math.round(endY)
            }));
        } catch (e) {
        }
    }

    function syncVolumeUI(knob, track, ratio) {
        var trackWidth = track.offsetWidth || track.getBoundingClientRect().width;
        if (!trackWidth) return;

        var left = Math.round(trackWidth * ratio);
        knob.style.left = left + 'px';

        var volumeRoot = null;
        if (knob.closest) volumeRoot = knob.closest('#volume');
        if (!volumeRoot) volumeRoot = track.parentElement;

        if (volumeRoot) {
            var activeBar = volumeRoot.querySelector('.bar.active');
            if (activeBar) {
                activeBar.style.width = Math.round(ratio * 100) + '%';
            }
        }
    }

    function applyMediaElementVolume(ratio) {
        ratio = clamp(Number(ratio), 0, 1);

        var mediaList = document.querySelectorAll('audio, video');
        mediaList.forEach(function (media) {
            try {
                media.volume = ratio;
                if (ratio > 0 && media.muted) media.muted = false;
            } catch (e) {
            }
        });
    }

    function getSavedVolumeRatio() {
        try {
            var raw = localStorage.getItem(VOLUME_STORAGE_KEY);
            if (raw === null || raw === '') return null;

            var value = Number(raw);
            if (!isFinite(value)) return null;

            return clamp(value, 0, 1);
        } catch (e) {
            return null;
        }
    }

    function saveVolumeRatio(ratio) {
        try {
            ratio = clamp(Number(ratio), 0, 1);
            localStorage.setItem(VOLUME_STORAGE_KEY, String(Math.round(ratio * 1000) / 1000));
        } catch (e) {
        }
    }

    function restoreSavedVolume() {
        if (!options.rememberVolume) return false;
        if (_isUserDraggingVolume) return false;
        if (Date.now() - _lastUserVolumeSet < 2000) return false;
        if (_volumeRestoreInProgress) return false;

        var saved = getSavedVolumeRatio();
        if (saved === null) return false;

        setVolumeRatio(saved, false);
        return true;
    }

    function scheduleRestoreVolume(reason) {
        if (!options.rememberVolume) return;
        if (getSavedVolumeRatio() === null) return;
        if (_isUserDraggingVolume) return;
        if (Date.now() - _lastUserVolumeSet < 2000) return;
        if (_volumeRestoreInProgress) return;

        clearAllRestoreTimers();

        var delays = [0, 250, 700, 1500, 3000, 5000];
        delays.forEach(function (delay) {
            var id = setTimeout(function () {
                restoreSavedVolume(reason);
            }, delay);
            _restoreTimers.push(id);
        });
    }

    function setupRememberedVolumeRestore() {
        if (!options.rememberVolume) return;

        scheduleRestoreVolume('startup');

        document.addEventListener('click', function (event) {
            var target = event.target;
            if (!target) return;

            var playLike = null;
            if (target.closest) {
                playLike = target.closest('a.play-radio, a[data-elabel="play"], .music-start, #play a');
            }

            if (playLike) {
                scheduleRestoreVolume('playClick');
            }
        }, true);

        document.addEventListener('play', function () {
            scheduleRestoreVolume('mediaPlay');
        }, true);

        window.addEventListener('hashchange', function () {
            scheduleRestoreVolume('hashchange');
        }, false);

        window.addEventListener('popstate', function () {
            scheduleRestoreVolume('popstate');
        }, false);

        setupVolumeSliderWatcher();

        var observerTarget = document.getElementById('player-area') || document.body;
        if (observerTarget && window.MutationObserver) {
            var last = 0;
            var observer = new MutationObserver(function () {
                var now = Date.now();
                if (now - last < 3000) return;
                last = now;
                scheduleRestoreVolume('mutation');
            });

            observer.observe(observerTarget, {
                childList: true,
                subtree: true,
                attributes: true,
                attributeFilter: ['class', 'style']
            });
        }
    }

    function setupVolumeSliderWatcher() {
        var dragEndTimer = null;

        document.addEventListener('pointerdown', function (event) {
            var target = event.target;
            if (!target) return;

            var knob = null;
            if (target.matches && target.matches('[data-eaction="seek"][data-elabel="volume"]')) {
                knob = target;
            } else if (target.closest) {
                knob = target.closest('[data-eaction="seek"][data-elabel="volume"]');
            }

            if (!knob) return;

            _isUserDraggingVolume = true;
            clearAllRestoreTimers();

            var currentRatioAtStart = getCurrentVolumeRatio();

            var onRelease = function () {
                document.removeEventListener('pointerup', onRelease, true);
                document.removeEventListener('mouseup', onRelease, true);
                document.removeEventListener('touchend', onRelease, true);

                if (dragEndTimer) clearTimeout(dragEndTimer);

                dragEndTimer = setTimeout(function () {
                    _isUserDraggingVolume = false;

                    var newRatio = getCurrentVolumeRatio();
                    if (Math.abs(newRatio - currentRatioAtStart) > 0.005) {
                        _lastUserVolumeSet = Date.now();
                        saveVolumeRatio(newRatio);
                    }
                }, 300);
            };

            document.addEventListener('pointerup', onRelease, true);
            document.addEventListener('mouseup', onRelease, true);
            document.addEventListener('touchend', onRelease, true);
        }, true);
    }

    function clamp(value, min, max) {
        value = Number(value);
        if (!isFinite(value)) value = min;
        return Math.max(min, Math.min(max, value));
    }


    function tryAutoPlay() {
        var attempts = 0;
        var timer = setInterval(function () {
            if (attempts >= 40) {
                clearInterval(timer);
                return;
            }
            attempts++;
            var playBtn = document.querySelector('a.play-radio.btn--play');
            if (!playBtn) return;
            clearInterval(timer);
            playBtn.click();
            scheduleRestoreVolume('autoPlay');
        }, 500);
    }

    function getSkipButtons() {
        var skipButtons = document.querySelector('.my-skip-buttons');
        if (skipButtons) return skipButtons;

        var playerArea = document.querySelector('#stream-player');
        if (!playerArea) return null;

        skipButtons = document.createElement('div');
        skipButtons.className = 'my-skip-buttons';

        playerArea.appendChild(skipButtons);

        return skipButtons;
    }

    function setupKeyboard() {
        document.addEventListener('keydown', function (event) {
            if (!options.keyboardEnabled) return;
            if (panelDrag || document.getElementById('my-skip-modal-overlay')) return;
            if (event.defaultPrevented || event.composedPath().some(isInteractiveTarget)) return;
            if (event.altKey || event.metaKey) return;

            var keyId = getKeyId(event);
            if (!keyId) return;

            var action = options.keymap[keyId];

            if (action === undefined || action === null || action === '') return;

            event.preventDefault();
            event.stopPropagation();

            if (action === 'playpause') {
                if (event.repeat) return;
                togglePlayPause();
                flashKeyHint(keyId, '再生/停止');
                return;
            }

            if (action === 'volUp5') {
                adjustVolume(5);
                flashKeyHint(keyId, '音量 +5');
                return;
            }
            if (action === 'volDown5') {
                adjustVolume(-5);
                flashKeyHint(keyId, '音量 -5');
                return;
            }
            if (action === 'volUp10') {
                adjustVolume(10);
                flashKeyHint(keyId, '音量 +10');
                return;
            }
            if (action === 'volDown10') {
                adjustVolume(-10);
                flashKeyHint(keyId, '音量 -10');
                return;
            }

            var secs = Number(action);
            if (!secs) return;

            skipPosition(secs);
            flashKeyHint(keyId, secs);
        }, true);
    }

    function getKeyId(event) {
        if (event.ctrlKey) {
            if (event.key === 'ArrowLeft') return 'Ctrl+ArrowLeft';
            if (event.key === 'ArrowRight') return 'Ctrl+ArrowRight';
            return '';
        }
        if (event.shiftKey) {
            if (event.key === 'ArrowLeft') return 'Shift+ArrowLeft';
            if (event.key === 'ArrowRight') return 'Shift+ArrowRight';
            if (event.key === 'ArrowUp') return 'Shift+ArrowUp';
            if (event.key === 'ArrowDown') return 'Shift+ArrowDown';
            return '';
        }
        if (event.key === ' ') return 'Space';
        if (event.key === 'ArrowLeft') return 'ArrowLeft';
        if (event.key === 'ArrowRight') return 'ArrowRight';
        if (event.key === 'ArrowUp') return 'ArrowUp';
        if (event.key === 'ArrowDown') return 'ArrowDown';
        return '';
    }

    function isInteractiveTarget(target) {
        return !!target && (target.isContentEditable || target.matches &&
            target.matches('button, a, input, textarea, select, summary, [contenteditable]:not([contenteditable="false"]), [role="button"], [role="slider"], [role="textbox"], [role="combobox"], [role="checkbox"], [role="menuitem"], [role="radio"], [role="tab"], [role="switch"], [role="listbox"]'));
    }

    function openOptionsModal() {
        closeOptionsModal();
        modalReturnFocus = document.querySelector('.my-skip-setting-button');

        var overlay = document.createElement('dialog');
        overlay.className = 'my-skip-modal-overlay';
        overlay.id = 'my-skip-modal-overlay';
        overlay.dataset.theme = panelTheme;
        overlay.setAttribute('aria-modal', 'true');
        overlay.setAttribute('aria-labelledby', 'my-skip-modal-title');
        overlay.setAttribute('aria-describedby', 'my-skip-modal-desc');

        var modal = document.createElement('div');
        modal.className = 'my-skip-modal';

        var title = document.createElement('div');
        title.className = 'my-skip-modal-title';
        title.id = 'my-skip-modal-title';
        title.textContent = 'キー割り当て設定';

        var desc = document.createElement('div');
        desc.className = 'my-skip-modal-desc';
        desc.id = 'my-skip-modal-desc';
        desc.textContent = '矢印キー / Ctrl+矢印 / Shift+矢印 に、移動時間・音量・再生/停止を割り当てできます。';

        var enableRow = document.createElement('label');
        enableRow.className = 'my-skip-enable-row';

        var enableInput = document.createElement('input');
        enableInput.type = 'checkbox';
        enableInput.checked = !!options.keyboardEnabled;

        var enableText = document.createElement('span');
        enableText.textContent = 'キーボード操作を有効化';

        var defaultBadge = document.createElement('span');
        defaultBadge.className = 'my-skip-default-badge';
        defaultBadge.textContent = '初期設定あり';

        enableRow.appendChild(enableInput);
        enableRow.appendChild(enableText);
        enableRow.appendChild(defaultBadge);

        var autoPlayRow = document.createElement('label');
        autoPlayRow.className = 'my-skip-enable-row';

        var autoPlayInput = document.createElement('input');
        autoPlayInput.type = 'checkbox';
        autoPlayInput.checked = !!options.autoPlay;

        var autoPlayText = document.createElement('span');
        autoPlayText.textContent = 'ページ読み込み時に自動再生';

        autoPlayRow.appendChild(autoPlayInput);
        autoPlayRow.appendChild(autoPlayText);

        var rememberVolumeRow = document.createElement('label');
        rememberVolumeRow.className = 'my-skip-enable-row';

        var rememberVolumeInput = document.createElement('input');
        rememberVolumeInput.type = 'checkbox';
        rememberVolumeInput.checked = !!options.rememberVolume;

        var rememberVolumeText = document.createElement('span');
        rememberVolumeText.textContent = '最後の音量を記憶して復元';

        rememberVolumeRow.appendChild(rememberVolumeInput);
        rememberVolumeRow.appendChild(rememberVolumeText);

        var table = document.createElement('div');
        table.className = 'my-skip-key-table';

        var draftKeymap = cloneKeymap(options.keymap);

        KEY_ROWS.forEach(function (row) {
            var line = document.createElement('div');
            line.className = 'my-skip-key-row';

            var keyName = document.createElement('div');
            keyName.className = 'my-skip-key-name';
            keyName.textContent = row.label;

            var colon = document.createElement('div');
            colon.className = 'my-skip-colon';
            colon.textContent = '：';

            var select = document.createElement('select');
            select.className = 'my-skip-select';
            select.dataset.keyId = row.id;
            select.setAttribute('aria-label', row.keyLabel + ' の動作');

            MOVE_OPTIONS.forEach(function (move) {
                var opt = document.createElement('option');
                opt.value = move.value;
                opt.textContent = move.label;
                select.appendChild(opt);
            });

            var currentValue = draftKeymap[row.id];
            if (currentValue === undefined || currentValue === null) {
                select.value = '';
            } else {
                select.value = String(currentValue);
            }

            select.addEventListener('change', function () {
                draftKeymap[row.id] = normalizeActionValue(select.value, '');
                updatePreviewText(table);
            }, false);

            var keyLabel = document.createElement('div');
            keyLabel.className = 'my-skip-key-label';
            keyLabel.textContent = row.keyLabel;

            var resetOne = document.createElement('button');
            resetOne.type = 'button';
            resetOne.className = 'my-skip-small-button';
            resetOne.textContent = 'リセット';
            resetOne.setAttribute('aria-label', row.keyLabel + ' の割り当てをリセット');
            resetOne.addEventListener('click', function () {
                draftKeymap[row.id] = DEFAULT_OPTIONS.keymap[row.id];
                select.value = String(DEFAULT_OPTIONS.keymap[row.id]);
                updatePreviewText(table);
            }, false);

            line.appendChild(keyName);
            line.appendChild(colon);
            line.appendChild(select);
            line.appendChild(keyLabel);
            line.appendChild(resetOne);

            table.appendChild(line);
        });

        var note = document.createElement('div');
        note.className = 'my-skip-note';
        note.textContent = '初期設定：← -1分 / → +1分 / ↑ +3分 / ↓ -3分 / Ctrl+← -5分 / Ctrl+→ +5分 / Space 再生/停止 / Shift+↑↓ 音量 / 最後の音量を記憶';

        var footer = document.createElement('div');
        footer.className = 'my-skip-modal-footer';

        var resetAll = document.createElement('button');
        resetAll.type = 'button';
        resetAll.className = 'my-skip-modal-button my-skip-reset-button';
        resetAll.textContent = '初期設定に戻す';
        resetAll.addEventListener('click', function () {
            draftKeymap = cloneKeymap(DEFAULT_OPTIONS.keymap);
            enableInput.checked = DEFAULT_OPTIONS.keyboardEnabled;
            autoPlayInput.checked = DEFAULT_OPTIONS.autoPlay;
            rememberVolumeInput.checked = DEFAULT_OPTIONS.rememberVolume;

            var selects = table.querySelectorAll('select[data-key-id]');
            selects.forEach(function (sel) {
                var keyId = sel.dataset.keyId;
                sel.value = String(draftKeymap[keyId]);
            });

            updatePreviewText(table);
        }, false);

        var cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.className = 'my-skip-modal-button';
        cancel.textContent = 'キャンセル';
        cancel.addEventListener('click', closeOptionsModal, false);

        var save = document.createElement('button');
        save.type = 'button';
        save.className = 'my-skip-modal-button my-skip-save-button';
        save.textContent = '保存';
        save.addEventListener('click', function () {
            options.keyboardEnabled = !!enableInput.checked;
            options.autoPlay = !!autoPlayInput.checked;
            options.rememberVolume = !!rememberVolumeInput.checked;
            options.keymap = cloneKeymap(draftKeymap);
            saveOptions(options);
            closeOptionsModal();
            refreshSkipUI();
        }, false);

        footer.appendChild(resetAll);
        footer.appendChild(cancel);
        footer.appendChild(save);

        modal.appendChild(title);
        modal.appendChild(desc);
        modal.appendChild(enableRow);
        modal.appendChild(autoPlayRow);
        modal.appendChild(rememberVolumeRow);
        modal.appendChild(table);
        modal.appendChild(note);
        modal.appendChild(footer);

        overlay.appendChild(modal);
        document.body.appendChild(overlay);
        if (typeof overlay.showModal === 'function') {
            overlay.showModal();
        } else {
            overlay.setAttribute('open', '');
            overlay.setAttribute('role', 'dialog');
        }
        enableInput.focus();

        overlay.addEventListener('click', function (event) {
            if (event.target === overlay) {
                closeOptionsModal();
            }
        }, false);

        document.addEventListener('keydown', handleModalKey, true);
        overlay.addEventListener('cancel', function (event) {
            event.preventDefault();
            closeOptionsModal();
        });
    }

    function handleModalKey(event) {
        if (event.key === 'Escape') {
            event.preventDefault();
            event.stopPropagation();
            closeOptionsModal();
        } else if (event.key === 'Tab') {
            var overlay = document.getElementById('my-skip-modal-overlay');
            if (!overlay) return;
            var controls = overlay.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled])');
            var first = controls[0];
            var last = controls[controls.length - 1];
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        }
    }

    function closeOptionsModal() {
        var old = document.getElementById('my-skip-modal-overlay');
        if (old) {
            if (typeof old.close === 'function' && old.open) old.close();
            old.remove();
            if (modalReturnFocus && modalReturnFocus.isConnected) modalReturnFocus.focus();
        }
        modalReturnFocus = null;
        document.removeEventListener('keydown', handleModalKey, true);
    }

    function updatePreviewText(table) {
        var rows = table.querySelectorAll('.my-skip-key-row');

        rows.forEach(function (line) {
            var select = line.querySelector('select');
            var keyName = line.querySelector('.my-skip-key-name');
            if (!select || !keyName) return;

            var val = select.value;
            line.classList.toggle('my-skip-unassigned', val === '');
        });
    }

    function refreshSkipUI() {
        var hint = document.querySelector('.my-skip-hint');
        if (hint) hint.textContent = getKeyboardHintText();
    }

    function getKeyboardHintText() {
        if (!options.keyboardEnabled) {
            return 'キーボード操作：OFF';
        }

        var hasSpace = options.keymap['Space'] === 'playpause';
        var hasVol = options.keymap['Shift+ArrowUp'] && options.keymap['Shift+ArrowUp'] !== '';
        var base = 'キー：← -1分 / → +1分 / ↑ +3分 / ↓ -3分 / Ctrl+← -5分 / Ctrl+→ +5分';
        if (hasSpace) {
            base += ' / Space 再生/停止';
        }
        if (hasVol) {
            base += ' / Shift+↑↓ 音量';
        }
        return base;
    }

    function flashKeyHint(keyId, secs) {
        var hint = document.querySelector('.my-skip-hint');
        if (!hint) return;

        var oldText = getKeyboardHintText();
        if (typeof secs === 'string') {
            hint.textContent = formatKeyId(keyId) + '：' + secs;
        } else {
            hint.textContent = formatKeyId(keyId) + '：' + formatSeconds(secs);
        }

        hint.classList.add('my-skip-hint-flash');

        setTimeout(function () {
            hint.classList.remove('my-skip-hint-flash');
            hint.textContent = oldText;
        }, 550);
    }

    function formatKeyId(keyId) {
        return keyId
            .replace('Shift+', 'Shift + ')
            .replace('Ctrl+', 'Ctrl + ')
            .replace('Space', 'Space')
            .replace('ArrowLeft', '←')
            .replace('ArrowRight', '→')
            .replace('ArrowUp', '↑')
            .replace('ArrowDown', '↓');
    }

    function formatSeconds(secs) {
        secs = Number(secs);

        var sign = secs > 0 ? '+' : '-';
        var abs = Math.abs(secs);

        if (abs >= 60 && abs % 60 === 0) {
            return sign + String(abs / 60) + '分';
        }

        return sign + String(abs) + '秒';
    }

    function isVolumeAction(value) {
        return value === 'volUp10' ||
            value === 'volUp5' ||
            value === 'volDown5' ||
            value === 'volDown10';
    }

    function normalizeActionValue(value, fallback) {
        if (value === '') return '';
        if (value === 'playpause') return 'playpause';
        if (isVolumeAction(value)) return value;

        var num = Number(value);
        if (isFinite(num) && num !== 0) return num;

        if (fallback !== undefined) return fallback;
        return '';
    }

    function loadOptions() {
        try {
            var raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return cloneOptions(DEFAULT_OPTIONS);

            var parsed = JSON.parse(raw);
            var merged = cloneOptions(DEFAULT_OPTIONS);

            if (typeof parsed.keyboardEnabled === 'boolean') {
                merged.keyboardEnabled = parsed.keyboardEnabled;
            }

            if (typeof parsed.autoPlay === 'boolean') {
                merged.autoPlay = parsed.autoPlay;
            }

            if (typeof parsed.rememberVolume === 'boolean') {
                merged.rememberVolume = parsed.rememberVolume;
            }

            if (parsed.keymap) {
                Object.keys(DEFAULT_OPTIONS.keymap).forEach(function (key) {
                    if (parsed.keymap[key] !== undefined) {
                        merged.keymap[key] = normalizeActionValue(parsed.keymap[key], DEFAULT_OPTIONS.keymap[key]);
                    }
                });
            }

            return merged;
        } catch (e) {
            return cloneOptions(DEFAULT_OPTIONS);
        }
    }

    function saveOptions(opts) {
        try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(opts));
        } catch (e) {
        }
    }

    function cloneOptions(opts) {
        return {
            keyboardEnabled: !!opts.keyboardEnabled,
            autoPlay: !!opts.autoPlay,
            rememberVolume: opts.rememberVolume !== false,
            keymap: cloneKeymap(opts.keymap)
        };
    }

    function cloneKeymap(keymap) {
        var cloned = {};
        Object.keys(DEFAULT_OPTIONS.keymap).forEach(function (key) {
            cloned[key] = keymap[key];
        });
        return cloned;
    }

    function injectStyle() {
        if (document.getElementById('my-skip-style')) return;

        var style = document.createElement('style');
        style.id = 'my-skip-style';

        style.textContent = `
.my-skip-buttons {
    width: 100%;
    box-sizing: border-box;
    padding: 8px 12px 10px;
    background: rgba(255, 255, 255, 0.04);
}

.my-skip-buttons.my-skip-floating {
    position: fixed;
    z-index: 999998;
    width: min(980px, calc(100vw - 16px));
    max-height: calc(100vh - 16px);
    overflow: auto;
    padding: 0;
    border-radius: 12px;
    background: #fff;
    box-shadow: 0 3px 14px rgba(0, 0, 0, 0.28);
}

.my-skip-position-controls {
    display: flex;
    align-items: center;
    gap: 6px;
}

.my-skip-drag-handle,
.my-skip-position-reset {
    appearance: none;
    border: 1px solid #c72452;
    border-radius: 6px;
    padding: 4px 9px;
    background: #fff;
    color: #c72452;
    font: inherit;
    white-space: nowrap;
}

.my-skip-drag-handle {
    cursor: grab;
    touch-action: none;
    user-select: none;
}

.my-skip-position-reset {
    display: none;
    cursor: pointer;
}

.my-skip-floating .my-skip-position-reset {
    display: inline-block;
}

.my-skip-panel-dragging,
.my-skip-panel-dragging * {
    user-select: none !important;
    cursor: grabbing !important;
}

.my-skip-main {
    max-width: 1120px;
    margin: 0 auto;
    padding: 8px 10px;
    border-radius: 12px;
    background: rgba(255, 255, 255, 0.22);
    box-sizing: border-box;
}

.my-skip-direction-line {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin: 0 2px 6px;
    font-size: 12px;
    font-weight: bold;
    color: #c72452;
    line-height: 1.2;
}

.my-skip-button-row {
    display: flex;
    justify-content: center;
    align-items: stretch;
    flex-wrap: wrap;
    gap: 6px;
}

.my-skip-button {
    appearance: none;
    border: none;
    border-radius: 9px;
    min-width: 78px;
    height: 40px;
    padding: 0 10px;
    box-sizing: border-box;
    background: #c72452;
    color: #fff;
    font-size: 15px;
    font-weight: bold;
    line-height: 40px;
    cursor: pointer;
    box-shadow: 0 2px 0 rgba(0, 0, 0, 0.18);
    user-select: none;
}

.my-skip-button:hover {
    filter: brightness(1.08);
}

.my-skip-button:active {
    transform: translateY(1px);
    box-shadow: 0 1px 0 rgba(0, 0, 0, 0.18);
}

.my-skip-back {
    background: #b92a50;
}

.my-skip-forward {
    background: #d3335c;
}

.my-skip-divider {
    width: 1px;
    min-height: 40px;
    margin: 0 5px;
    border-left: 1px dashed rgba(110, 110, 110, 0.55);
}

.my-skip-bottom-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    margin-top: 7px;
}

.my-skip-hint {
    flex: 1;
    min-width: 0;
    color: #333;
    font-size: 12px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    opacity: 0.86;
}

.my-skip-hint-flash {
    color: #c72452;
    font-weight: bold;
}

.my-skip-setting-button {
    appearance: none;
    border: 1px solid #c72452;
    border-radius: 999px;
    background: #fff;
    color: #c72452;
    padding: 4px 12px;
    font-size: 12px;
    font-weight: bold;
    cursor: pointer;
    white-space: nowrap;
}

.my-skip-setting-button:hover {
    background: #ffe8ef;
}

.my-skip-modal-overlay {
    position: fixed;
    z-index: 999999;
    inset: 0;
    background: rgba(0, 0, 0, 0.45);
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
    box-sizing: border-box;
}

.my-skip-modal {
    width: min(760px, 96vw);
    max-height: 90vh;
    overflow: auto;
    background: #fff;
    color: #222;
    border-radius: 16px;
    box-shadow: 0 12px 40px rgba(0, 0, 0, 0.35);
    padding: 20px;
    box-sizing: border-box;
    font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}

.my-skip-modal-title {
    color: #c72452;
    font-size: 22px;
    font-weight: bold;
    margin-bottom: 6px;
}

.my-skip-modal-desc {
    color: #555;
    font-size: 13px;
    margin-bottom: 14px;
}

.my-skip-enable-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 12px;
    border: 1px solid #eee;
    border-radius: 10px;
    background: #fff7fa;
    font-weight: bold;
    margin-bottom: 12px;
}

.my-skip-enable-row input {
    width: 18px;
    height: 18px;
    accent-color: #c72452;
}

.my-skip-default-badge {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-left: auto;
    padding: 3px 10px;
    border-radius: 999px;
    border: 1px solid #c72452;
    color: #c72452;
    background: #fff;
    font-size: 12px;
    font-weight: bold;
}

.my-skip-key-table {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px 12px;
}

.my-skip-key-row {
    display: grid;
    grid-template-columns: 84px 18px 1fr 110px 76px;
    align-items: center;
    gap: 6px;
    padding: 9px 8px;
    border: 1px solid #eee;
    border-radius: 10px;
    background: #fff;
}

.my-skip-key-row.my-skip-unassigned {
    opacity: 0.62;
}

.my-skip-key-name {
    font-size: 20px;
    font-weight: bold;
    color: #111;
    text-align: center;
}

.my-skip-colon {
    color: #777;
    text-align: center;
}

.my-skip-select {
    height: 32px;
    border: 1px solid #ccc;
    border-radius: 7px;
    background: #fff;
    padding: 0 8px;
    font-weight: bold;
}

.my-skip-key-label {
    color: #666;
    font-size: 12px;
    white-space: nowrap;
}

.my-skip-small-button {
    appearance: none;
    height: 30px;
    border: 1px solid #ddd;
    border-radius: 7px;
    background: #f7f7f7;
    color: #333;
    font-size: 12px;
    cursor: pointer;
}

.my-skip-small-button:hover {
    background: #eee;
}

.my-skip-note {
    margin-top: 12px;
    color: #666;
    font-size: 12px;
    line-height: 1.5;
}

.my-skip-modal-footer {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 16px;
}

.my-skip-modal-button {
    appearance: none;
    min-width: 110px;
    height: 36px;
    border: 1px solid #ddd;
    border-radius: 8px;
    background: #f7f7f7;
    color: #333;
    font-weight: bold;
    cursor: pointer;
}

.my-skip-modal-button:hover {
    filter: brightness(0.97);
}

.my-skip-save-button {
    border-color: #c72452;
    background: #c72452;
    color: #fff;
}

.my-skip-reset-button {
    margin-right: auto;
    color: #c72452;
    border-color: #c72452;
    background: #fff;
}

@media (max-width: 900px) {
    .my-skip-button {
        min-width: 68px;
        height: 36px;
        font-size: 13px;
        line-height: 36px;
        padding: 0 7px;
    }

    .my-skip-key-table {
        grid-template-columns: 1fr;
    }

    .my-skip-key-row {
        grid-template-columns: 72px 14px 1fr 96px 68px;
    }

    .my-skip-hint {
        font-size: 11px;
    }
}

/* The themes are scoped to the extension, not the radiko player. */
.my-skip-buttons, .my-skip-modal-overlay {
    color-scheme: light;
    --r-bg: #fff;
    --r-fg: #222;
    --r-muted: #555;
    --r-surface: #f5f5f5;
    --r-hover: #e9e9e9;
    --r-border: #737373;
    --r-accent: #a91d46;
    --r-action: #a91d46;
    --r-forward: #b5224c;
    --r-action-text: #fff;
    --r-focus: #005fcc;
}
.my-skip-buttons[data-theme="dark"], .my-skip-modal-overlay[data-theme="dark"] {
    color-scheme: dark;
    --r-bg: #202124;
    --r-fg: #f1f3f4;
    --r-muted: #c6c8cc;
    --r-surface: #303236;
    --r-hover: #414349;
    --r-border: #a2a4aa;
    --r-accent: #ffa4bb;
    --r-action: #97193b;
    --r-forward: #a91d46;
    --r-action-text: #fff;
    --r-focus: #8ac7ff;
}
@media (prefers-color-scheme: dark) {
    .my-skip-buttons[data-theme="auto"], .my-skip-modal-overlay[data-theme="auto"] {
        color-scheme: dark;
        --r-bg: #202124;
        --r-fg: #f1f3f4;
        --r-muted: #c6c8cc;
        --r-surface: #303236;
        --r-hover: #414349;
        --r-border: #a2a4aa;
        --r-accent: #ffa4bb;
        --r-action: #97193b;
        --r-forward: #a91d46;
        --r-action-text: #fff;
        --r-focus: #8ac7ff;
    }
}
.my-skip-buttons, .my-skip-buttons.my-skip-floating, .my-skip-main, .my-skip-modal {
    background: var(--r-bg);
    color: var(--r-fg);
}
.my-skip-direction-line, .my-skip-position-controls, .my-skip-bottom-row, .my-skip-modal-footer {
    flex-wrap: wrap;
    gap: 6px;
}
.my-skip-direction-line, .my-skip-modal-title, .my-skip-hint-flash {
    color: var(--r-accent);
}
.my-skip-hint, .my-skip-modal-desc, .my-skip-colon, .my-skip-key-label, .my-skip-note {
    color: var(--r-muted);
    opacity: 1;
    white-space: normal;
    overflow-wrap: anywhere;
}
.my-skip-hint { flex-basis: 180px; overflow: visible; }
.my-skip-hint.my-skip-hint-flash { color: var(--r-accent); }
.my-skip-buttons button, .my-skip-modal button, .my-skip-buttons select, .my-skip-modal select {
    box-sizing: border-box;
    min-height: 28px;
    max-width: 100%;
    color: var(--r-fg);
    border: 1px solid var(--r-border);
    background: var(--r-surface);
}
.my-skip-buttons button:hover, .my-skip-modal button:hover { background: var(--r-hover); filter: none; }
.my-skip-buttons .my-skip-button, .my-skip-modal .my-skip-save-button {
    background: var(--r-action);
    color: var(--r-action-text);
    border: 1px solid var(--r-border);
}
.my-skip-buttons .my-skip-forward { background: var(--r-forward); }
.my-skip-buttons .my-skip-button:hover, .my-skip-modal .my-skip-save-button:hover {
    background: var(--r-action);
    text-decoration: underline;
}
.my-skip-theme-control { display: inline-flex; align-items: center; gap: 4px; color: var(--r-fg); }
.my-skip-theme-select { font: inherit; border-radius: 5px; padding: 3px; }
.my-skip-buttons :focus-visible, .my-skip-modal :focus-visible {
    outline: 3px solid var(--r-focus);
    outline-offset: 2px;
}
.my-skip-modal-overlay {
    margin: 0;
    border: 0;
    width: 100%;
    max-width: none;
    height: 100%;
    max-height: none;
    padding: 8px;
}
.my-skip-modal-overlay::backdrop { background: transparent; }
.my-skip-modal-overlay:not([open]) { display: none; }
.my-skip-modal { max-width: 100%; max-height: 100%; padding: 16px; }
.my-skip-key-table { grid-template-columns: minmax(0, 1fr); }
.my-skip-key-row {
    grid-template-columns: 84px 18px minmax(0, 1fr) 110px 76px;
    background: var(--r-bg);
    border-color: var(--r-border);
}
.my-skip-key-name { color: var(--r-fg); }
.my-skip-key-row.my-skip-unassigned { opacity: 1; }
.my-skip-enable-row { background: var(--r-surface); border-color: var(--r-border); flex-wrap: wrap; }
.my-skip-enable-row input { accent-color: var(--r-action); }
.my-skip-default-badge { color: var(--r-accent); background: var(--r-bg); border-color: var(--r-accent); }
.my-skip-select { min-width: 0; font: inherit; }
.my-skip-modal-button { min-width: 0; padding: 4px 12px; }
@media (max-width: 520px) {
    .my-skip-key-row { grid-template-columns: minmax(0, 1fr) auto; }
    .my-skip-colon, .my-skip-key-name { display: none; }
    .my-skip-key-label { grid-column: 1 / -1; grid-row: 1; }
    .my-skip-key-row select { grid-column: 1; grid-row: 2; }
    .my-skip-small-button { grid-column: 2; grid-row: 2; }
    .my-skip-buttons, .my-skip-main { padding: 6px; }
}
@media (forced-colors: active) {
    .my-skip-buttons, .my-skip-buttons[data-theme], .my-skip-modal-overlay, .my-skip-modal-overlay[data-theme] {
        --r-bg: Canvas; --r-fg: CanvasText; --r-muted: CanvasText;
        --r-surface: ButtonFace; --r-hover: ButtonFace; --r-border: ButtonText;
        --r-accent: CanvasText; --r-action: ButtonFace; --r-forward: ButtonFace;
        --r-action-text: ButtonText; --r-focus: Highlight;
    }
    .my-skip-buttons, .my-skip-modal { border: 1px solid CanvasText; box-shadow: none; }
    .my-skip-modal-overlay::backdrop { background: Canvas; }
}
`;

        document.head.appendChild(style);
    }

})();
