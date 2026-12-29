// Offline browser verification of both variants; no radiko account or audio needed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const html = `<!doctype html><meta charset="UTF-8"><meta name="viewport" content="width=device-width">
<style>body{margin:0}#stream-player{margin:8px} .play-radio{display:inline-block;width:100px;height:30px}</style>
<div id="stream-player"><p class="live-detail__play"><a class="play-radio btn--play" data-elabel="play">play</a></p><audio></audio></div>
<script>
window.unsafeWindow=window;
window.seekCalls=0; window.playCalls=0;
const knob={length:1,is:()=>false,position:()=>({left:400}),css:()=>{}};
window.$=()=>({length:1,find:()=>knob,width:()=>900});
$.Radiko={Player:{View:{seekBarView:{onDragSeekKnob:()=>seekCalls++}}}};
window.player={totm:()=>900000,fttm:()=>0};
document.querySelector('.play-radio').onclick=()=>playCalls++;
Object.defineProperty(document.querySelector('audio'),'duration',{value:900});
document.querySelector('audio').currentTime=300;
localStorage.setItem('radiko_skip_options_v1',JSON.stringify({autoPlay:false,rememberVolume:false,keyboardEnabled:true}));
</script>`;

for (const variant of [
    { file:'radiko-player-enhancer.user.js', panel:'.my-skip-buttons', surface:'.my-skip-main', button:'5分戻る', seek:1 },
    { file:'radiko-seekbar-enhancer.user.js', panel:'#radiko-seek-enhancer-host-v44', surface:'.box', button:'60秒戻る', seek:240 }
]) {
    test(variant.file + ' themes, keyboard accessibility and narrow layout',async()=>{
        const browser=await chromium.launch({channel:process.env.TEST_BROWSER_CHANNEL || 'chrome',headless:true});
        try {
            const page=await browser.newPage({viewport:{width:1280,height:800}, colorScheme:'light'});
            await page.route('https://radiko.test/**',route=>route.fulfill({contentType:'text/html; charset=utf-8',body:html}));
            await page.goto('https://radiko.test/');
            await page.addScriptTag({path:path.join(__dirname,'..',variant.file)});
            const panel=page.locator(variant.panel);
            const surface=panel.locator(variant.surface);
            const theme=page.getByRole('combobox',{name:'操作パネルの表示テーマ'});
            await theme.waitFor();
            assert.equal(await theme.inputValue(),'auto');
            const color=()=>surface.evaluate(el=>getComputedStyle(el).backgroundColor);
            async function checkContrast(){
                const results=await surface.evaluate(el=>{
                    function luminance(color){
                        const rgb=color.match(/[\d.]+/g).slice(0,3).map(v=>Number(v)/255)
                            .map(v=>v<=0.04045?v/12.92:Math.pow((v+0.055)/1.055,2.4));
                        return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722;
                    }
                    return [...el.querySelectorAll('button,select')].filter(v=>v.getClientRects().length)
                        .map(v=>{
                            const s=getComputedStyle(v), a=luminance(s.color), b=luminance(s.backgroundColor);
                            return {label:v.getAttribute('aria-label')||v.textContent,ratio:(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)};
                        });
                });
                assert.ok(results.length>=7);
                for(const item of results)assert.ok(item.ratio>=4.5,item.label+': '+item.ratio);
            }
            assert.equal(await color(),'rgb(255, 255, 255)');
            await checkContrast();
            await page.emulateMedia({colorScheme:'dark'});
            assert.equal(await color(),'rgb(32, 33, 36)');
            await checkContrast();
            await theme.selectOption('light');
            assert.equal(await color(),'rgb(255, 255, 255)');
            await theme.selectOption('dark');
            assert.equal(await color(),'rgb(32, 33, 36)');
            await theme.focus();
            await page.keyboard.press('Tab');
            const button=page.getByRole('button',{name:variant.button,exact:true});
            await button.focus();
            await page.keyboard.press('Space');
            assert.equal(await page.evaluate(()=>playCalls),0);
            assert.equal(await page.evaluate(is10=>is10?seekCalls:document.querySelector('audio').currentTime,
                variant.seek===1),variant.seek);
            assert.equal(await button.evaluate(el=>getComputedStyle(el).outlineStyle),'solid');
            await page.setViewportSize({width:320,height:400});
            const bounds=await panel.boundingBox();
            assert.ok(bounds.x>=0 && bounds.x+bounds.width<=321);
            assert.ok(await surface.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
            if(variant.seek===1){
                const opener=page.getByRole('button',{name:'⚙ キー設定'});
                await opener.click();
                const dialog=page.getByRole('dialog',{name:'キー割り当て設定'});
                await dialog.waitFor();
                assert.equal(await dialog.evaluate(el=>el.matches(':modal')),true);
                assert.ok(await dialog.locator('.my-skip-modal').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
                await page.keyboard.press('Escape');
                assert.equal(await opener.evaluate(el=>el===document.activeElement),true);
            }
            await page.emulateMedia({forcedColors:'active'});
            const forced=await surface.evaluate(el=>getComputedStyle(el).getPropertyValue('--r-bg').trim());
            assert.equal(forced.toLowerCase(),'canvas');
        } finally {await browser.close();}
    });
}
