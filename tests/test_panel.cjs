const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require(process.env.JSDOM_MODULE || 'jsdom');

const source = fs.readFileSync(path.join(__dirname, '..', 'radiko-player-enhancer.user.js'), 'utf8');
const key = 'radiko_skip_panel_position_v1';
const optsKey = 'radiko_skip_options_v1';

function fixture(saved = null, theme = null) {
    const dom = new JSDOM('<!doctype html><div id="stream-player"><a class="play-radio btn--play">play</a></div>',
        { url: 'https://radiko.test/', runScripts: 'outside-only' });
    const w = dom.window, d = w.document;
    const observers = [];
    const MutationObserver = w.MutationObserver;
    w.MutationObserver = class extends MutationObserver {
        constructor(callback) { super(callback); observers.push(this); }
    };
    let width = 1440, height = 900, seek = 0, play = 0;
    const rect = (x, y, width, height) => ({ left:x, top:y, x, y, width, height, right:x+width, bottom:y+height });
    Object.defineProperties(d.documentElement, {
        clientWidth: { get: () => width },
        clientHeight: { get: () => height }
    });
    w.HTMLElement.prototype.getBoundingClientRect = function () {
        const panel = this.closest('.my-skip-buttons');
        if (!panel) return rect(0,0,0,0);
        const floating = panel.classList.contains('my-skip-floating');
        const x = floating ? parseFloat(panel.style.left) || 0 : 24;
        const y = floating ? parseFloat(panel.style.top) || 0 : 180;
        const pw = floating ? Math.min(980,width-16) : width-48;
        if (this.classList.contains('my-skip-drag-handle')) return rect(x+pw/2-30,y+10,60,24);
        return rect(x,y,pw,Math.min(130,height-16));
    };
    w.localStorage.setItem(optsKey, JSON.stringify({ autoPlay:false, rememberVolume:false, keyboardEnabled:true }));
    if (saved !== null) w.localStorage.setItem(key, saved);
    if (theme !== null) w.localStorage.setItem('radiko_skip_panel_theme_v1', theme);
    const knob = { length:1, is:()=>false, position:()=>({left:400}), css:()=>{} };
    w.unsafeWindow = w;
    w.$ = () => ({ length:1, find:()=>knob, width:()=>900 });
    w.$.Radiko = { Player:{ View:{ seekBarView:{onDragSeekKnob:()=>seek++} } } };
    w.player = {totm:()=>900000,fttm:()=>0};
    d.querySelector('.play-radio').addEventListener('click',()=>play++);
    const ticks = [];
    w.setInterval = f => { ticks.push(f); return ticks.length; };
    w.clearInterval = () => {};
    w.eval(source);
    ticks.forEach(f => f());
    const panel = d.querySelector('.my-skip-buttons');
    const handle = () => panel.querySelector('.my-skip-drag-handle');
    const position = () => JSON.parse(w.localStorage.getItem(key));
    const isFloating = () => panel.classList.contains('my-skip-floating');
    function pointer(target,type,x,y,buttons=1,pointerId=1) {
        const e = new w.MouseEvent(type,{bubbles:true,cancelable:true,button:0,buttons,clientX:x,clientY:y});
        Object.defineProperties(e,{pointerId:{value:pointerId},pointerType:{value:'mouse'},isPrimary:{value:true}});
        target.dispatchEvent(e);
        return e;
    }
    function drag(dx,dy,finish=true) {
        const r = handle().getBoundingClientRect();
        const x = r.x+r.width/2, y = r.y+r.height/2;
        pointer(handle(),'pointerdown',x,y);
        pointer(d,'pointermove',x+dx,y+dy);
        if (finish) pointer(d,'pointerup',x+dx,y+dy,0);
    }
    function keyboard(target,key,shiftKey=false) {
        target.dispatchEvent(new w.KeyboardEvent('keydown',{bubbles:true,cancelable:true,key,shiftKey}));
    }
    return {dom,w,d,panel,handle,position,isFloating,pointer,drag,keyboard,
        seek:()=>seek,play:()=>play,resize:(x,y)=>{width=x;height=y;w.dispatchEvent(new w.Event('resize'));},
        close:()=>{observers.forEach(observer=>observer.disconnect());w.close();}};
}

test('initial dock, no movement on click, existing seek works', () => {
    const f = fixture();
    try {
        assert.equal(f.panel.parentNode.id,'stream-player');
        f.drag(0,0);
        assert.equal(f.isFloating(),false);
        assert.equal(f.position(),null);
        assert.equal(f.panel.querySelectorAll('.my-skip-button').length,10);
        f.panel.querySelector('.my-skip-button').click();
        assert.equal(f.seek(),1);
    } finally {f.close();}
});

test('drag commits only on pointerup and survives reload; reset preserves options', () => {
    const f = fixture();
    let g;
    try {
        f.drag(160,100,false);
        assert.equal(f.isFloating(),true);
        assert.equal(f.position(),null);
        assert.equal(f.panel.parentNode,f.d.body);
        assert.equal(f.seek(),0);
        f.pointer(f.d,'pointerup',1000,400,0);
        const saved = f.position();
        assert.ok(saved.x>=8 && saved.y>=8);
        g = fixture(JSON.stringify(saved));
        assert.equal(g.isFloating(),true);
        assert.equal(g.panel.style.left,saved.x+'px');
        assert.equal(g.panel.style.top,saved.y+'px');
        const options = g.w.localStorage.getItem(optsKey);
        g.panel.querySelector('.my-skip-position-reset').click();
        assert.equal(g.panel.parentNode.id,'stream-player');
        assert.equal(g.position(),null);
        assert.equal(g.w.localStorage.getItem(optsKey),options);
    } finally { f.close(); if(g)g.close(); }
});

test('viewport clamping does not overwrite remembered position', () => {
    const f = fixture();
    try {
        f.drag(800,650);
        const saved=f.position();
        const r=f.panel.getBoundingClientRect();
        assert.ok(r.right<=1440 && r.bottom<=900);
        f.resize(580,360);
        const small=f.panel.getBoundingClientRect();
        assert.ok(small.right<=580 && small.bottom<=360);
        assert.deepEqual(f.position(),saved);
        f.resize(1440,900);
        assert.equal(f.panel.style.left,saved.x+'px');
    } finally {f.close();}
});

test('cancel, other pointer and blur never save or activate playback', () => {
    const f=fixture();
    try {
        f.drag(100,70,false);
        f.pointer(f.d,'pointerup',0,0,0,2);
        assert.equal(f.position(),null);
        f.pointer(f.d,'pointercancel',0,0,0);
        assert.equal(f.isFloating(),false);
        assert.equal(f.d.documentElement.classList.contains('my-skip-panel-dragging'),false);
        f.drag(100,70,false);
        f.w.dispatchEvent(new f.w.Event('blur'));
        assert.equal(f.isFloating(),false);
        assert.equal(f.position(),null);
        assert.equal(f.seek(),0);
        assert.equal(f.play(),0);
    } finally {f.close();}
});

test('settings save redraws panel but position persists; playback keys still work', () => {
    const f=fixture();
    try {
        f.drag(100,70);
        const saved=f.position();
        f.panel.querySelector('.my-skip-setting-button').click();
        f.d.querySelector('.my-skip-save-button').click();
        assert.equal(f.isFloating(),true);
        assert.deepEqual(f.position(),saved);
        f.panel.querySelector('.my-skip-button').click();
        f.keyboard(f.d.body,'ArrowRight');
        f.keyboard(f.d.body,' ');
        assert.equal(f.seek(),2);
        assert.equal(f.play(),1);
    } finally {f.close();}
});

test('focused move handle arrows move only the panel', () => {
    const f=fixture();
    try {
        f.keyboard(f.handle(),'ArrowDown');
        const saved=f.position();
        assert.equal(f.isFloating(),true);
        f.keyboard(f.handle(),'ArrowDown',true);
        assert.equal(f.position().y,saved.y+50);
        assert.equal(f.seek(),0);
        assert.equal(f.play(),0);
    } finally {f.close();}
});

test('dock survives player replacement and malformed storage falls back safely', async () => {
    const f=fixture('not json');
    try {
        assert.equal(f.isFloating(),false);
        f.d.querySelector('#stream-player').outerHTML='<div id="stream-player"></div>';
        await Promise.resolve();
        assert.equal(f.panel.parentNode.id,'stream-player');
        assert.equal(f.d.querySelectorAll('.my-skip-buttons').length,1);
    } finally {f.close();}
});

test('theme is independent, persisted, invalid value defaults to auto', () => {
    const f=fixture(null,'invalid'); let g;
    try {
        const select=f.panel.querySelector('.my-skip-theme-select');
        assert.equal(select.value,'auto');
        assert.equal(f.panel.dataset.theme,'auto');
        const options=f.w.localStorage.getItem(optsKey);
        select.value='dark';
        select.dispatchEvent(new f.w.Event('change',{bubbles:true}));
        assert.equal(f.panel.dataset.theme,'dark');
        assert.equal(f.w.localStorage.getItem(optsKey),options);
        g=fixture(null,f.w.localStorage.getItem('radiko_skip_panel_theme_v1'));
        assert.equal(g.panel.dataset.theme,'dark');
        g.panel.querySelector('.my-skip-setting-button').click();
        assert.equal(g.d.querySelector('dialog').dataset.theme,'dark');
    } finally {f.close();if(g)g.close();}
});

test('native controls preserve Space and arrow behavior; seek buttons have meaningful names', () => {
    const f=fixture();
    try {
        const buttons=[...f.panel.querySelectorAll('.my-skip-button')];
        assert.equal(buttons[0].getAttribute('aria-label'),'5分戻る');
        assert.equal(buttons[9].getAttribute('aria-label'),'5分進む');
        assert.equal(f.panel.getAttribute('role'),'group');
        for(const el of [buttons[0],f.panel.querySelector('.my-skip-theme-select'),f.d.querySelector('.play-radio')]){
            const e=new f.w.KeyboardEvent('keydown',{key:' ',bubbles:true,cancelable:true});
            el.dispatchEvent(e);
            assert.equal(e.defaultPrevented,false);
        }
        f.keyboard(f.panel.querySelector('.my-skip-theme-select'),'ArrowDown');
        assert.equal(f.play(),0);
        assert.equal(f.seek(),0);
        f.keyboard(f.d.body,' ');
        assert.equal(f.play(),1);
    } finally {f.close();}
});

test('settings dialog labels, focus wrapping, Escape, save and shortcut isolation', () => {
    const f=fixture();
    try {
        const opener=f.panel.querySelector('.my-skip-setting-button');
        opener.focus(); opener.click();
        const dialog=f.d.querySelector('dialog');
        const first=dialog.querySelector('input');
        const last=dialog.querySelector('.my-skip-save-button');
        assert.equal(dialog.getAttribute('aria-labelledby'),'my-skip-modal-title');
        assert.equal(dialog.getAttribute('aria-modal'),'true');
        assert.equal(f.d.activeElement,first);
        assert.ok([...dialog.querySelectorAll('select')].every(el=>el.getAttribute('aria-label')));
        assert.ok([...dialog.querySelectorAll('.my-skip-small-button')].every(el=>el.getAttribute('aria-label')));
        f.keyboard(first,'Tab',true);
        assert.equal(f.d.activeElement,last);
        f.keyboard(last,'Tab');
        assert.equal(f.d.activeElement,first);
        f.keyboard(f.d.body,'ArrowLeft');
        f.keyboard(last,' ');
        assert.equal(f.seek(),0);
        assert.equal(f.play(),0);
        f.keyboard(first,'Escape');
        assert.equal(f.d.querySelector('dialog'),null);
        assert.equal(f.d.activeElement,opener);
        opener.click();
        f.d.querySelector('.my-skip-save-button').click();
        assert.equal(f.d.activeElement,opener);
    } finally {f.close();}
});
