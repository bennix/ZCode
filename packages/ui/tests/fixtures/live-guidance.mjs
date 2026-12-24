import { build } from "esbuild";
import { readFile, readdir } from "node:fs/promises";
export async function startContinuousVoice(page) {
  const live = (name) => page.getByTestId("live-" + name);
  await page.clock.install();
  // 保留真实的 React 监听和收音生命周期，按音频采样数驱动分句，避免依赖墙钟或真实麦克风。
  await page.evaluate(() => {
    const create = AudioContext.prototype.createScriptProcessor;
    AudioContext.prototype.createScriptProcessor = function (...args) {
      const node = create.apply(this, args);
      Object.defineProperty(node, "onaudioprocess", { value: null, writable: true });
      window.feed = (voiced, n) => {
        const data = new Float32Array(1024).fill(voiced ? 0.16 : 0);
        for (let i = 0; i < n; i++)
          node.onaudioprocess?.({ inputBuffer: { getChannelData: () => data } });
      };
      return node;
    };
    changeLocale("zh-CN");
  });
  await live("system-start").click();
  await live("wave").waitFor();
  const say = async (words) =>
    page.evaluate((text) => {
      window.finalWords = text;
      feed(true, 8);
      feed(false, 80);
    }, words);
  const sent = async (n) => page.waitForFunction((n) => stats.sent.length === n, n);
  const queue = async (text, n, active) => {
    await say("延迟回执" + n);
    await sent(n);
    await say(text);
    await page.waitForFunction((n) => stats.finals === 2 * n, n);
    await page.evaluate((active) => busy(active), active);
    await page.waitForFunction((active) => stats.busy === active, active);
    await page.evaluate(() => {
      window.ack();
      window.ack = null;
    });
  };
  return { live, say, sent, queue };
}

export async function installGuidanceFixture(page) {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
import React,{useState} from "react";
import {createRoot} from "react-dom/client";
import {useSkyDiveLauncher,useSkyDiveTarget} from "./packages/ui/src/hooks/useSkyDiveLauncher.ts";
import {LiveGuidance} from "./packages/ui/src/v4/composer/LiveGuidance.tsx";
import {useZCodeIntl,ZCodeIntlProvider} from "./packages/ui/src/i18n/IntlProvider.tsx";
import {PlatformProvider} from "./packages/ui/src/hooks/usePlatform.tsx";
window.stats={tracks:[],sent:[],uploads:0,stops:0,released:0,queries:0,asr:0};
const s=window.stats;
const platform={isDesktopRuntime:true,get builtinSkyfall(){return window.translateSkyfall},onOpenSkyDive:cb=>{window.launch=cb;return ()=>window.launch=null},setGuidanceWindow:async({mode})=>{s.mode=mode;return true},listGuidanceWindows:async()=>{s.queries++;return [{id:"window:44:0",name:"Fixture document"}]},
  prepareGuidanceAccess:async(action,id)=>{
    (s.permissionChecks??=[]).push(action);
    if(action==="control"&&(!id||id!==window.stopToken))throw Error("missing lease");
    if(window.holdPermission)await new Promise(resolve=>window.releasePermission=resolve);
    return window.missing?.[action]??null;
  },
  claimGuidanceStop:async(id)=>{window.stopToken=id;if(window.delayLease)await new Promise(r=>window.granted=r);return !window.conflict},releaseGuidanceStop:()=>s.released++,onGuidanceStop:(f)=>{window.hotkey=f;return ()=>window.hotkey=null;}};
if(window.useLocal)platform.funAsr=async r=>{
 if(r.op==="start")s.localId=r.id;
 if(r.id!==s.localId)throw Error("stale stream");
 if(r.op==="stop")s.localId=null;
 if(r.op==="chunk"){
   if(!(r.pcm instanceof Int16Array))throw Error("expected PCM16");
   if(r.final)s.finals=(s.finals??0)+1;
   return {state:"ready",text:r.final?(window.finalWords??"打开日历"):"中间结果"};
 }
 return {state:"ready"};
};
if(window.openStream){
 platform.openGuidanceStream=window.openStream;
 platform.sendGuidanceStream=window.writeStream;
 platform.openCuaPermissionOnboarding=()=>{};
 platform.onGuidanceStream=cb=>{window.packet=cb;return ()=>window.packet=null};
 platform.releaseGuidanceStop=id=>window.closeStream(id);
}
const target=(window.openStream||window.testZenMux)?window.open('about:blank','isolated','width=640,height=400'):null;
if(target)target.document.title="Isolated blue button";
const canvas=(target?.document??document).createElement('canvas'); canvas.width=640;canvas.height=400;
const ctx=canvas.getContext('2d');ctx.fillStyle="#23717b";ctx.fillRect(0,0,640,400);
ctx.fillStyle="white";ctx.font="24px sans-serif";ctx.fillText("Fixture document",30,55);
window.setInterval(()=>ctx.fillRect(0,0,1,1),100);window.paint=()=>ctx.fillRect(0,65,300,100);
if(target){
 target.document.body.append(canvas);
 ctx.fillStyle="#1876ed";ctx.fillRect(50,80,280,100);
 ctx.fillStyle="#fff";ctx.fillText("Press the blue button",60,135);
 canvas.onclick=event=>{
   if(!event.isTrusted||event.offsetX<50||event.offsetX>330||event.offsetY<80||event.offsetY>180)throw Error("invalid fixture click");
   s.clicks=(s.clicks??0)+1;window.paint();target.document.title="Pressed "+s.clicks;};

}
const ac=new AudioContext();const gain=ac.createGain();gain.gain.value=0;
const dest=ac.createMediaStreamDestination();const oscillator=ac.createOscillator();
oscillator.connect(gain);gain.connect(dest);oscillator.start();
window.synthetic=async(data)=>{
 await ac.resume();
 const sample=ac.createBufferSource();
 sample.buffer=await ac.decodeAudioData(Uint8Array.from(atob(data),c=>c.charCodeAt(0)).buffer);
 sample.connect(dest);
 await new Promise(resolve=>{sample.onended=resolve;sample.start()});
};
const start=AudioBufferSourceNode.prototype.start;
const stop=AudioBufferSourceNode.prototype.stop;
AudioBufferSourceNode.prototype.start=function(...args){if(this.context!==ac)s.played=(s.played??0)+1;return start.call(this,...args)};
AudioBufferSourceNode.prototype.stop=function(...args){if(this.context!==ac)s.cleared=(s.cleared??0)+1;return stop.call(this,...args)};
window.speak=async(text)=>{window.word=text; await ac.resume();gain.gain.value=0.22;await new Promise(r=>setTimeout(r,430));gain.gain.value=0;};
Object.defineProperty(navigator,"mediaDevices",{value:{getUserMedia:async(opts)=>{
  if(window.micDenied&&opts.audio)throw new DOMException("blocked","NotAllowedError");
  if(opts.video && opts.video.mandatory.chromeMediaSourceId!=="window:44:0")throw Error('unexpected screen');
  const stream=opts.video?canvas.captureStream(3):dest.stream.clone();s.tracks.push(...stream.getTracks());return stream;
}}});
window.asr=async(data)=>{s.asr++;const word=window.word;if(window.testZenMux)return window.testZenMux(data);if(word==="noise")return {error:"empty"};if(atob(data).slice(0,4)!=="RIFF")throw Error("not wave");if(window.late)await new Promise(r=>window.resume=r);return {text:word}};
const submission={mode:"build",planEnabled:false,modelSelection:{providerId:window.openStream?"fixture":"zenmux",modelId:"openai/gpt-6.3-astra"}};
if(!window.openStream){
 platform.openGuidanceStream=async()=>{throw Error("unexpected native transport")};
 Object.defineProperty(window,"SpeechSynthesisUtterance",{value:class {constructor(text){this.text=text}}});
 Object.defineProperty(window,"speechSynthesis",{value:{getVoices:()=>[{localService:true,lang:"en-US"}],cancel:()=>s.cancelled=true,speak:u=>{s.read=u.text;window.finishReading=()=>u.onend()}}});
}
function Locale(){window.changeLocale=useZCodeIntl().setLocale;return null}
function Demo(){
const [session,change]=useState("session");window.change=change;
const [visible,show]=useState(!window.launchOnly);
useSkyDiveLauncher(true,()=>{s.blocked=true});
const reveal=useSkyDiveTarget(session!=="blocked",()=>show(true));
const [draft,setDraft]=useState(submission); window.setVoiceDraft=patch=>setDraft(d=>({...d,...patch}));
const [taskMode,setTaskMode]=useState("build");window.setTaskMode=setTaskMode;
const [busy,setBusy]=useState(false);window.busy=setBusy;
React.useLayoutEffect(()=>{s.busy=busy},[busy]);
const [rows,setRows]=useState([]);window.work=(token,state="running",status="running")=>setRows([
 {kind:"turnHeader",turnId:"other",sourceCommandId:"other",state:"completedSuccess"},
 {kind:"toolCall",turnId:"other",toolName:"Unrelated",status:"success"},
 {kind:"turnHeader",turnId:"this",sourceCommandId:token,state},
 {kind:"toolCall",turnId:"this",toolName:"computer.move",status:"success"},
 {kind:"toolCall",turnId:"this",toolName:"mcp__plugin_zcode-cua_computer-use__left_click",status,input:"private input"},
 {kind:"reasoning",turnId:"this",text:"private reasoning",state:"complete"}]);
window.complete=(token,reply)=>setRows([{kind:"turnHeader",turnId:"this",sourceCommandId:token,state:"completedSuccess"},{kind:"assistantText",turnId:"this",state:"complete",text:reply}]);
window.rejectInstant=(token,at)=>setRows([{kind:"turnHeader",turnId:"this",sourceCommandId:token,state:"failed",endedAt:at}]);
const snapshot={config:{mode:taskMode},rows:{window:rows},sessionId:session,logEpoch:"epoch",inputRouting:{mode:busy?"enqueue":"startNow"},control:{lastError:window.failure,canStop:busy,activeWorks:busy?[{kind:"primaryTurn",foregroundExecutionId:"id"}]:[]}};
return <ZCodeIntlProvider initialLocale="en-US"><Locale/>
<div className="bg-background text-foreground" style={{maxWidth:690,padding:8}}>
{visible&&<LiveGuidance initialText={session==="created"?s.handoff:undefined}
 onCreateTask={text=>{s.handoff=text;change("created")}} reveal={reveal} speechRecognition={window.useLocal?"funasr":"zenmux"} key={session} workspacePath="/fixture" sessionId={session} snapshot={snapshot} submission={draft.modelSelection?draft:null} canSubmit={!!draft.modelSelection}
 models={{
   state:draft.catalog??{status:"ready",view:{providers:["other","zenmux"].map(providerId=>({
     providerId,providerName:providerId,config:{},models:[{modelId:submission.modelSelection.modelId,config:{optionSpecs:{reasoningLevel:{values:["high"]}}}}]
   }))}},
   choose:(providerId,modelId)=>{s.selection={providerId,modelId};window.setVoiceDraft({modelSelection:s.selection})},
   reload:()=>window.setVoiceDraft({catalog:{status:"ready",view:{providers:[]}}}),
   openSettings:()=>s.settings=true
 }}
 onSwitchMode={mode=>window.setVoiceDraft(mode==="plan-off"?{planEnabled:false}:{mode})}
 onStop={()=>s.stops++} onClose={()=>show(false)} insert={t=>s.inserted=t}
 attachmentPut={async p=>{if(p.mime!=="image/jpeg")throw Error();s.uploads++;return {ref:"test"}}}
 onSendText={async(t,o)=>{if(window.blockSend)return "blocked";if(window.failSend)throw Error("unconfirmed");s.sent.push({t,a:o.attachments?.length??0,d:o.requestedDelivery,target:o.liveGuidance.target});
   if(t.includes("Press the blue button"))await window.actOnFixture?.();
   if(window.delayAck){await new Promise(r=>window.ack=r);o.liveGuidance.onStarted(()=>s.ackStop=true)}
   if(!window.delayAck&&o.liveGuidance.target.kind==="idle")o.liveGuidance.onStarted(()=>{},"voice-"+s.sent.length);
   return "sent"}}/>}
</div></ZCodeIntlProvider>}
createRoot(document.getElementById('root')).render(<PlatformProvider platform={platform}><Demo/></PlatformProvider>);`,
    },
    bundle: true,
    write: false,
    platform: "browser",
    jsx: "automatic",
    tsconfig: "packages/ui/tsconfig.json",
    plugins: [
      {
        name: "fixture",
        setup(b) {
          b.onResolve({ filter: /hooks\/useProviderSettingsView\.js$/ }, () => ({
            path: "settings",
            namespace: "mock",
          }));
          b.onResolve({ filter: /hooks\/useServices\.js$/ }, () => ({
            path: "services",
            namespace: "mock",
          }));
          b.onResolve({ filter: /store\/pluginManagementStore\.js$/ }, () => ({
            path: "plugins",
            namespace: "mock",
          }));
          b.onLoad({ filter: /.*/, namespace: "mock" }, ({ path }) => ({
            contents:
              path === "settings"
                ? 'export const useProviderSettingsView=()=>({state:{status:"ready",view:{providers:window.openStream?["https://api.openai.com/v1","https://generativelanguage.googleapis.com"].map(url=>({enabled:true,effectiveConfig:{api:{baseUrl:url}}})):[{enabled:true,providerId:"zenmux",templateId:"zenmux",effectiveConfig:{api:{baseUrl:"https://zenmux.ai/api/v1"}}}]}}})'
                : path === "services"
                  ? "export const useOptionalServices=()=>({zcodeAgentService:{setMode:async p=>{window.stats.restore=p;if(window.rejectRestore)throw Error();window.setTaskMode(p.mode)},generateWorkspaceText:p=>window.translateSkyfall(p)},providerSettingsService:{transcribeDictation:window.asr}})"
                  : 'export const usePluginManagementStore=f=>f({workspacePath:"/fixture",plugins:[{id:"computer-use@zcode-plugins-official",enabled:true}]})',
          }));
        },
      },
    ],
  });
  await page.route("https://fixture.test/", (route) =>
    route.fulfill({ contentType: "text/html", body: "<html></html>" }),
  );
  await page.goto("https://fixture.test/");
  await page.setContent('<html><body style="margin:0"><div id="root"></div></body></html>');
  const assetDir = process.env.ZEN_LIVE_ASSETS ?? "packages/desktop/out/renderer/assets";
  const css = (await readdir(assetDir)).find((n) => n.startsWith("styles-") && n.endsWith(".css"));
  if (css)
    await page.addStyleTag({
      content: await readFile(assetDir + "/" + css, "utf8"),
    });
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
}
