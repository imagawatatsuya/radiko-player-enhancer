const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require(process.env.JSDOM_MODULE || 'jsdom');

const source = fs.readFileSync(path.join(__dirname, '..', 'radiko-seekbar-enhancer.user.js'), 'utf8');
const other = fs.readFileSync(path.join(__dirname, '..', 'radiko-player-enhancer.user.js'), 'utf8');
const key = 'radiko_seek_panel_position_v1';
const firstKey = 'radiko_skip_panel_position_v1';
const hostId = 'radiko-seek-enhancer-host-v44';

function fixture(saved = null, firstPosition = null, theme = null) {
    const dom = new JSDOM('<!doctype html><div id="stream-player"><p class="live-detail__play"><a class="play-radio btn--play" data-elabel="play">play</a></p><audio></audio></div>',
        { url: 'https://radiko.test/', runScripts: 'outside-only' });
    const w = dom.window, d = w.document;
    let width=1440,height=900,play=0;
    const rect = (x,y,width,height) => ({left:x,top:y,x,y,width,height,right:x+width,bottom:y+height});
    Object.defineProperties(d.documentElement,{
        clientWidth:{get:()=>width},clientHeight:{get:()=>height}
    });
    w.HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.id === hostId) {
            const reset = this.shadowRoot.querySelector('.position-reset');
            const pw = Math.min(reset.hidden ? 330 : 410,width-24);
            return rect(parseFloat(this.style.left)||width-pw-12,
                parseFloat(this.style.top)||height-46-12,pw,46);
        }
        if (this.classList.contains('drag-handle')) {
            const r=this.getRootNode().host.getBoundingClientRect();
            return rect(r.x+6,r.y+6,60,34);
        }
        if (this.classList.contains('play-radio')) return rect(20,20,100,30);
        return rect(0,0,0,0);
    };
    const audio=d.querySelector('audio');
    Object.defineProperty(audio,'duration',{value:900});
    audio.currentTime=300;
    d.querySelector('.play-radio').addEventListener('click',()=>play++);
    w.unsafeWindow=w;
    if(saved!==null) w.localStorage.setItem(key,saved);
    if(firstPosition!==null) w.localStorage.setItem(firstKey,firstPosition);
    if(theme!==null) w.localStorage.setItem('radiko_seek_panel_theme_v1',theme);
    const ticks=[];
    w.setInterval=f=>{ticks.push(f);return ticks.length;};
    w.clearInterval=()=>{};
    w.eval(source);
    if(d.readyState==='loading')d.dispatchEvent(new w.Event('DOMContentLoaded'));
    const host=()=>d.getElementById(hostId);
    const handle=()=>host().shadowRoot.querySelector('.drag-handle');
    const reset=()=>host().shadowRoot.querySelector('.position-reset');
    const position=()=>JSON.parse(w.localStorage.getItem(key));
    function pointer(target,type,x,y,buttons=1,pointerId=1) {
        const e=new w.MouseEvent(type,{bubbles:true,composed:true,cancelable:true,button:0,buttons,clientX:x,clientY:y});
        Object.defineProperties(e,{pointerId:{value:pointerId},pointerType:{value:'mouse'},isPrimary:{value:true}});
        target.dispatchEvent(e);
        return e;
    }
    function drag(dx,dy,release=true) {
        const r=handle().getBoundingClientRect();
        const x=r.x+r.width/2,y=r.y+r.height/2;
        pointer(handle(),'pointerdown',x,y);
        pointer(d,'pointermove',x+dx,y+dy);
        if(release)pointer(d,'pointerup',x+dx,y+dy,0);
    }
    function keyboard(target,key,code=key,shiftKey=false) {
        target.dispatchEvent(new w.KeyboardEvent('keydown',{bubbles:true,composed:true,cancelable:true,key,code,shiftKey}));
    }
    return {w,d,host,handle,reset,position,pointer,drag,keyboard,audio,play:()=>play,
        resize:(x,y)=>{width=x;height=y;w.dispatchEvent(new w.Event('resize'));},
        tick:()=>ticks.forEach(f=>f()),close:()=>w.close()};
}

test('default bottom-right, simple click does not move, six seek buttons work',()=>{
    const f=fixture();
    try {
        assert.equal(f.host().style.bottom,'12px');
        assert.equal(f.reset().hidden,true);
        f.drag(0,0);
        assert.equal(f.position(),null);
        const buttons=[...f.host().shadowRoot.querySelectorAll('button')].filter(b=>!b.className);
        assert.equal(buttons.length,6);
        buttons[0].click();
        assert.equal(f.audio.currentTime,240);
    } finally {f.close();}
});

test('drag stores only at pointerup, restores after reload, resets independently',()=>{
    const f=fixture(null,'{"x":50,"y":80}'); let g;
    try {
        f.drag(-280,-160,false);
        assert.equal(f.reset().hidden,false);
        assert.equal(f.position(),null);
        f.pointer(f.d,'pointerup',500,300,0);
        const p=f.position();
        assert.ok(p.x>=12&&p.y>=12);
        assert.equal(f.audio.currentTime,300);
        assert.equal(f.play(),0);
        g=fixture(JSON.stringify(p),f.w.localStorage.getItem(firstKey));
        assert.equal(g.host().style.left,p.x+'px');
        assert.equal(g.host().style.top,p.y+'px');
        g.reset().click();
        assert.equal(g.position(),null);
        assert.equal(g.host().style.right,'12px');
        assert.equal(g.host().style.bottom,'12px');
        assert.equal(g.w.localStorage.getItem(firstKey),'{"x":50,"y":80}');
    } finally {f.close();if(g)g.close();}
});

test('resize clamps whole panel without replacing stored coordinates',()=>{
    const f=fixture();
    try {
        f.drag(-100,-30);
        const p=f.position();
        f.resize(520,320);
        const r=f.host().getBoundingClientRect();
        assert.ok(r.x>=0&&r.y>=0&&r.right<=520&&r.bottom<=320);
        assert.deepEqual(f.position(),p);
        f.resize(1440,900);
        assert.equal(f.host().style.left,p.x+'px');
    } finally {f.close();}
});

test('cancel and blur do not save, another pointer cannot end drag',()=>{
    const f=fixture();
    try {
        f.drag(-100,-50,false);
        f.pointer(f.d,'pointerup',0,0,0,2);
        f.pointer(f.d,'pointercancel',0,0,0);
        assert.equal(f.position(),null);
        assert.equal(f.reset().hidden,true);
        f.drag(-100,-50,false);
        f.w.dispatchEvent(new f.w.Event('blur'));
        assert.equal(f.position(),null);
        assert.equal(f.reset().hidden,true);
        assert.equal(f.audio.currentTime,300);
    } finally {f.close();}
});

test('handle arrows never seek, native playback and seek keys are unchanged',()=>{
    const f=fixture();
    try {
        f.keyboard(f.handle(),'ArrowUp');
        const saved=f.position();
        assert.ok(saved);
        f.keyboard(f.handle(),'ArrowUp','ArrowUp',true);
        assert.equal(f.position().y,saved.y-50);
        assert.equal(f.audio.currentTime,300);
        f.keyboard(f.d.body,'ArrowRight');
        assert.equal(f.audio.currentTime,310);
        f.keyboard(f.d.body,'Process','Space');
        assert.equal(f.play(),1);
    } finally {f.close();}
});

test('SPA host recreation restores the same position and one panel only',()=>{
    const f=fixture();
    try {
        f.drag(-100,-60);
        const p=f.position();
        const old=f.host();
        old.remove();
        f.tick();
        assert.notEqual(f.host(),old);
        assert.equal(f.host().style.left,p.x+'px');
        assert.equal(f.d.querySelectorAll('#'+hostId).length,1);
        f.drag(-50,-30);
        assert.notDeepEqual(f.position(),p);
    } finally {f.close();}
});

test('invalid storage falls back and both enabled cannot double-register shortcuts',()=>{
    const f=fixture('not json');
    try {
        assert.equal(f.reset().hidden,true);
        f.w.eval(other);
        f.tick();
        assert.equal(f.d.querySelectorAll('.my-skip-buttons').length,0);
        assert.equal(f.w.__radikoEnhancerActive,'seekbar-controller');
        f.keyboard(f.d.body,'ArrowRight');
        assert.equal(f.audio.currentTime,310);
    } finally {f.close();}
});

test('theme is persisted independently and restored on SPA recreation',()=>{
    const f=fixture(null,null,'invalid'); let g;
    try {
        const theme=()=>f.host().shadowRoot.querySelector('.theme-select');
        assert.equal(theme().value,'auto');
        assert.equal(f.host().dataset.theme,'auto');
        f.w.localStorage.setItem('radiko_skip_panel_theme_v1','light');
        theme().value='dark';
        theme().dispatchEvent(new f.w.Event('change',{bubbles:true}));
        assert.equal(f.host().dataset.theme,'dark');
        assert.equal(f.w.localStorage.getItem('radiko_skip_panel_theme_v1'),'light');
        f.host().remove();
        f.tick();
        assert.equal(theme().value,'dark');
        g=fixture(null,null,f.w.localStorage.getItem('radiko_seek_panel_theme_v1'));
        assert.equal(g.host().dataset.theme,'dark');
    } finally {f.close();if(g)g.close();}
});

test('Shadow DOM native controls do not trigger global playback/seek shortcuts',()=>{
    const f=fixture();
    try {
        const root=f.host().shadowRoot;
        const buttons=[...root.querySelectorAll('button')].filter(b=>!b.className);
        assert.equal(root.querySelector('.box').getAttribute('role'),'group');
        assert.equal(buttons[0].getAttribute('aria-label'),'60秒戻る');
        assert.equal(buttons[5].getAttribute('aria-label'),'60秒進む');
        for(const el of [buttons[0],root.querySelector('.theme-select'),f.d.querySelector('.play-radio')]){
            const e=new f.w.KeyboardEvent('keydown',{key:' ',code:'Space',composed:true,bubbles:true,cancelable:true});
            el.dispatchEvent(e);
            assert.equal(e.defaultPrevented,false);
        }
        f.keyboard(root.querySelector('.theme-select'),'ArrowDown');
        assert.equal(f.play(),0);
        assert.equal(f.audio.currentTime,300);
        f.keyboard(f.d.body,'Process','Space');
        assert.equal(f.play(),1);
    } finally {f.close();}
});
