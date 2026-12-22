import {execSync as x} from 'node:child_process';import {writeFileSync,mkdirSync} from 'node:fs';
const [name,apk]=process.argv.slice(2),P='ua.opivnochi.metrogo';mkdirSync('out',{recursive:true});
const sh=c=>x(c,{maxBuffer:1e8}).toString().trim(),z=ms=>new Promise(r=>setTimeout(r,ms));
const shot=n=>writeFileSync(`out/${name}-${n}.png`,x('adb exec-out screencap -p',{maxBuffer:1e8}));
const log={name};
try{
try{sh(`adb uninstall ${P}`)}catch{}
sh(`adb install -r ${apk}`);sh('adb logcat -c');sh(`adb shell am start -W -n ${P}/.MainActivity`);await z(12000);shot('1-start');
const pid=sh(`adb shell pidof ${P}`);sh(`adb forward tcp:9333 localabstract:webview_devtools_remote_${pid}`);
let ws,id=0;const conn=async()=>{const l=await (await fetch('http://127.0.0.1:9333/json')).json();const t=l.find(q=>q.type==='page');ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise((r,j)=>{ws.onopen=r;ws.onerror=j})};
const ev=e=>new Promise((r,j)=>{const i=++id;const h=m=>{const d=JSON.parse(m.data);if(d.id===i){ws.removeEventListener('message',h);r(d.result?.result?.value??d.result)}};ws.addEventListener('message',h);ws.send(JSON.stringify({id:i,method:'Runtime.evaluate',params:{expression:`(async()=>{${e}})()`,awaitPromise:true,returnByValue:true}}));setTimeout(()=>j(Error('timeout '+e.slice(0,40))),15000)});
await conn();
log.plugins=await ev(`const C=Capacitor;const o={};for(const n of ['App','Filesystem','Haptics','Preferences','Share','StatusBar','FilePicker','SystemBars'])o[n]=C.isPluginAvailable(n);await C.Plugins.Preferences.set({key:'metro_tour_done',value:'1'});o.pref=(await C.Plugins.Preferences.get({key:'metro_tour_done'})).value;try{await C.Plugins.Filesystem.writeFile({path:'t.txt',data:'привіт',directory:'CACHE',encoding:'utf8'});o.fs=(await C.Plugins.Filesystem.readFile({path:'t.txt',directory:'CACHE',encoding:'utf8'})).data}catch(e){o.fs='ERR '+e.message}return o`);
await ev('location.reload()').catch(()=>{});await z(7000);await conn();
const met=`const s=getComputedStyle(document.documentElement);const d=document.querySelector('.bottom-nav-dock')?.getBoundingClientRect();const p=document.createElement('div');p.style.cssText='position:fixed;padding-top:env(safe-area-inset-top);padding-bottom:env(safe-area-inset-bottom)';document.body.append(p);const c=getComputedStyle(p);const e=[c.paddingTop,c.paddingBottom];p.remove();return {ua:navigator.userAgent.match(/Chrome.[0-9]+/)?.[0],inner:[innerWidth,innerHeight],dpr:devicePixelRatio,vars:[s.getPropertyValue('--safe-area-inset-top'),s.getPropertyValue('--safe-area-inset-bottom')],env:e,dock:d&&[d.top,d.bottom],theme:document.documentElement.dataset.theme}`;
log.dark=await ev(met);shot('2-map');
await ev(`document.querySelector('[aria-label="Станція Хрещатик"]').dispatchEvent(new MouseEvent('click',{bubbles:true}))`);await z(1500);shot('3-card');
await ev(`document.getElementById('stationClose')?.click();await Capacitor.Plugins.Preferences.set({key:'metro_theme',value:'light'})`);await ev('location.reload()').catch(()=>{});await z(7000);await conn();log.light=await ev(met);shot('4-light');
await ev(`document.getElementById('searchBtnTop').click()`);await z(1200);sh('adb shell input tap 400 400');shot('5-search');
sh('adb shell settings put system accelerometer_rotation 0');sh('adb shell settings put system user_rotation 1');await z(3000);shot('6-land');sh('adb shell settings put system user_rotation 0');await z(2000);shot('7-back');
log.back=await ev(met);
}catch(e){log.error=e.message.slice(0,500);try{shot('9-err')}catch{}}
try{log.crash=sh('adb logcat -d -b crash | tail -25');log.sb=sh("adb logcat -d | grep -iE 'Capacitor' | grep -iE 'error|warn| E | W ' | tail -12 || true")}catch{}
writeFileSync(`out/${name}.json`,JSON.stringify(log,null,1));console.log(JSON.stringify(log,null,1));process.exit(0);
