// Run after a Webpack build. Render the real client components with isolated action stubs.
// No Supabase client, environment variables, auth sessions or provider calls are loaded.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, readdirSync, mkdtempSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const require = createRequire(import.meta.url);
const chrome = process.env.CHROME_BIN || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

test("responsive library, workflow, themes, playground and media history", async () => {
  const dir = mkdtempSync(resolve(".next/ui-test-"));
  const write = (name, contents) => writeFileSync(resolve(dir,name),contents);
  for (const file of ["app/library.tsx","app/shell.tsx","app/theme.tsx","app/workspace.tsx","app/runs.tsx","lib/drafts.ts"]) {
    const input = readFileSync(file,"utf8").replace("@/lib/drafts","./drafts");
    write(file.split("/")[1].split(".")[0]+".js", ts.transpileModule(input, {
      compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    }).outputText);
  }
  write("actions.js",`
    export async function saveDraft(draft){
      window.saveCount=(window.saveCount||0)+1;
      window.lastSaved=draft;
      if(window.delaySave) await new Promise(resolve=>{window.finishSave=resolve});
      return {saved:{...draft,id:draft.id||crypto.randomUUID(),revision:draft.revision+1}};
    }
    export async function deleteDraft(){return {error:null}}
  `);
  write("run-actions.js",`
    const guide={title:"Browser fixture",description:"Test",totalCost:0,totalMinutes:15,
      stops:[{destination:"Park",neighborhood:"NYC",activity:"Walk",cost:0,minutes:15,walk:0}]};
    const attempts=[];
    const runs=Array.from({length:21},(_,i)=>({
      id:"row"+i,draft_id:i===0||i===2?"chain":"archived",
      name:i===0?"Park guide":i===2?"Original explorer":i===20?"First archived name":"Old chain",
      revision:i===0?2:i===2?1:21-i,
      started_at:new Date(Date.UTC(2026,10,30-i,14,23,17,123)).toISOString(),
      title:i===20?"Earliest walk":i?null:guide.title,status:!i||i===20?"Succeeded":"Failed"
    }));
    export const readHistory=async(_,page)=>{
      if (!page) window.historyLoads=(window.historyLoads||0)+1;
      return {history:{runs:attempts.length ? runs.slice(20*page,20*page+21) : [],
      chains:[{id:"archived",name:"Old chain"},{id:"chain",name:"Park guide"}]}};
    };
    export const readRun=async id=>{
      const row=runs.find(r=>r.id===id);
      return {detail:{snapshot:{name:row.name,revision:row.revision,steps:attempts.map(()=>({
        name:"Step",provider_key:"google",model_identifier:"gemini-test",temperature:0
      }))},
      started_at:row.started_at,request:"Walk",
      attempts:id==="row0"?attempts:[{...attempts[0],error:"Provider timed out."}],
      itinerary:id==="row0"?guide:null,error:id==="row0"?null:"Provider timed out."}};
    };
    export const startRun=async id=>{
      window.ran=id;
      window.starts=(window.starts||0)+1;
      return {id:"run"};
    };
    export async function runNext(id,n){
      window.calls=(window.calls||0)+1;
      await new Promise(resolve=>{window.resumeRun=resolve});
      const attempt={system:"Guide",user:"Walk",response:n===1 ? JSON.stringify({step:n,ok:true}) : "actual "+n,ms:1};
      if (window.failStep===n) attempt.error="Mock step failed";
      if (!attempt.error) attempts.push(attempt);
      return {attempt,error:attempt.error,result:n===3 ? guide : null};
    }
  `);
  write("entry.js",`
    import {createRoot} from "react-dom/client";
    import {createElement as h} from "react";
    import Workspace from "./workspace";

    const check=(ok,label)=>{if(!ok) throw Error(label)};
    const tick=()=>new Promise(resolve=>setTimeout(resolve,65));
    const find=s=>document.querySelector(s);
    function checkChevrons(fields) {
      for (const field of fields) {
        const style=getComputedStyle(field);
        const arrow=getComputedStyle(field.parentElement,"::after");
        check(field.offsetHeight===40 && arrow.right==="16px" &&
          parseFloat(style.paddingRight)>parseFloat(arrow.right)+parseFloat(arrow.width),"chevron clearance");
      }
    }
    async function checkUI(){
      const root=createRoot(find("#root"));
      function contrast(fg,bg,label){
        function luminance(rgb){
          const linear=rgb.match(/[0-9]+/g).slice(0,3).map(v=>{
            const c=Number(v)/255;
            return c<=0.04045?c/12.92:Math.pow((c+0.055)/1.055,2.4);
          });
          return linear[0]*0.2126+linear[1]*0.7152+linear[2]*0.0722;
        }
        const a=luminance(fg), b=luminance(bg);
        check((Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)>=4.5,label+" contrast");
      }
      function fits(label){
        check(document.documentElement.scrollWidth<=innerWidth,label+" overflow "+innerWidth);
      }
      async function navigate(index) {
        const button=document.querySelectorAll(".tabs button")[index];
        check(button.offsetWidth>0,"visible navigation");
        button.click();
        await tick();
        fits("tab "+index);
        check(find("h1").classList.contains("sr-only") && find("h1").textContent===button.textContent,"page heading");
        check(location.hash===["","#run-chain","#generated-media"][index],"tab URL "+index);
      }
      async function click(selector){
        const button=find(selector);
        check(button && button.offsetWidth && !button.disabled,"missing: "+selector);
        button.click();
        await tick();
      }
      async function change(selector,value){
        const field=find(selector);
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value").set.call(field,value);
        field.dispatchEvent(new Event(field.tagName==="SELECT"?"change":"input",{bubbles:true}));
        await tick();
      }
      // The parent survives real iframe reloads, while the workspace starts fresh.
      const harness=parent.document.body.dataset;
      if (harness.reload) {
        const step={name:"Plan",model_id:"a",temperature:null,user_template:"Plan",system_template:""};
        const initial={models:[{id:"a",provider:"google",identifier:"gemini-test",name:"Model",provider_name:"Google"}],
          drafts:["first","second"].map(id=>({id,name:id,revision:1,description:"",
            steps:[1,2,3].map(()=>({...step,id:crypto.randomUUID()}))}))};
        root.render(h(Workspace,{key:"reload",initial,issues:{}}));
        await tick();
        check(!window.ran && !window.resumeRun,"no automatic execution");
        if(harness.reload==="editor"){
          check(location.hash==="#chain/second" && find(".metadata input").value==="second" &&
            find(".save-status").innerText==="Saved" && !window.saveCount,"editor reload uses latest saved data");
          await navigate(0);
          check(!find(".editor") && document.querySelectorAll(".chain-card").length===2,"Prompt Chains opens library");
          history.back();
          await tick();
          check(find(".metadata input").value==="second","Back reopens saved editor");
          history.forward();
          await tick();
          check(!find(".editor") && !location.hash,"Forward returns to library");
          history.replaceState(null,"",new URL("#chain/first",location.href));
          harness.reload="direct";
          return location.reload();
        }
        if(harness.reload==="direct"){
          check(find(".metadata input").value==="first" && !window.saveCount,"direct editor link");
          await change(".metadata input","Edit to discard");
          await click(".tabs button");
          await click("dialog button");
          check(location.hash==="#chain/first" && find(".metadata input").value==="Edit to discard","main tab protects edits");
          await click(".toolbar button:nth-of-type(2)");
          await click("dialog .danger");
          check(location.hash==="#chain/first" && find(".metadata input").value==="first","discard keeps editor URL");
          await click(".back");
          check(!location.hash && !find(".editor"),"Library clears editor URL");
          await click('[title="Delete chain"]');
          await click("dialog .danger");
          history.back();
          await tick();
          check(!location.hash && !find(".editor") && find(".chain-card h2").textContent==="second","deleted chain history fallback");
          history.replaceState(null,"",new URL("#chain/%invalid",location.href));
          harness.reload="invalid";
          return location.reload();
        }
        if(harness.reload==="invalid"){
          check(!find(".editor") && !location.hash && find(".library") &&
            find("fieldset [role=status]").textContent.includes("no longer available"),"invalid editor fallback");
          window.delaySave=true;
          await click('[title="Duplicate chain"]');
          await navigate(2);
          await navigate(0);
          window.finishSave();
          await tick();
          check(!find(".editor") && !location.hash && document.querySelectorAll(".chain-card").length===3,"late save stays in library");
          await change(".library-tools input","second");
          harness.reload="library";
          return location.reload();
        }
        if(harness.reload==="library"){
          check(find(".tabs [aria-current]").textContent==="Prompt Chains" && !find(".editor") &&
            !find(".library-tools input").value,"reset library");
          await navigate(1);
          await change(".playground select","second");
          await change("#itinerary-request","Transient request");
          await click(".playground .primary");
          for(let i=0;i<3;i++){window.resumeRun();await tick();}
          check(window.ran==="second" && find(".guide"),"run before reload");
          harness.reload="run";
          return location.reload();
        }
        if(harness.reload==="run"){
          check(find(".tabs [aria-current]").textContent==="Run Chain" && find(".playground select").value==="first" &&
            !find("#itinerary-request").value && !find(".guide") && !find(".trace-state"),"fresh Run Chain "+location.href);
          await navigate(2);
          await change(".filters select","second");
          await change(".filters input","Transient search");
          harness.reload="media";
          return location.reload();
        }
        check(find(".tabs [aria-current]").textContent==="Generated Media" && !find(".filters select").value &&
          !find(".filters input").value && window.historyLoads===1,"fresh Generated Media");
        parent.document.title="passed "+innerWidth;
        return;
      }
      root.render(h(Workspace,{initial:{drafts:[],models:[]},issues:{},email:"admin@example.test"}));
      await tick();
      await click(".avatar");
      check(find(".identity").innerText.includes("admin@example.test"),"signed in identity");
      check(find("#account").matches(":popover-open") && find("#account form").getAttribute("action")==="/auth/signout","account controls");
      await click(".avatar");
      const tabs=document.querySelectorAll(".tabs button");
      check(tabs.length===3,"tabs");
      check(document.querySelectorAll(".library-tools .primary").length===1,"new");
      find(".library-tools .primary").click();
      await tick();
      const name=find("fieldset input");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(name,"Draft");
      name.dispatchEvent(new Event("input",{bubbles:true}));
      await tick();
      for(const [i,mode] of ["dark","light","system"].entries()){
        if(i!==0) await navigate(i);
        find('[data-mode='+mode+']').click();
        await tick();
        const dark=mode==="dark" || (mode==="system" && matchMedia("(prefers-color-scheme: dark)").matches);
        const canvas=getComputedStyle(document.body).backgroundColor;
        check(canvas===(dark?"rgb(25, 22, 20)":"rgb(246, 238, 226)"),"canvas "+canvas);
        contrast(getComputedStyle(find(".brand-name small")).color,canvas,"secondary text");
        contrast(getComputedStyle(find(".studio")).color,canvas,"body");
        const field=getComputedStyle(find(".metadata input"));
        contrast(field.color,field.backgroundColor,"field");
        check(field.fontSize==="16px" && getComputedStyle(find(".studio")).fontSize==="13px" && getComputedStyle(find(".metadata textarea")).fontSize==="13px","type scale");
        check(getComputedStyle(find(".topbar")).backgroundColor===canvas,"bar");
        check(find('[data-mode='+mode+']').getAttribute("aria-pressed")==="true","theme state");
        check(document.documentElement.dataset.theme===mode && localStorage.getItem("theme")===mode,"theme");
        check(tabs[i].getAttribute("aria-current")==="page","selection");
        check(document.documentElement.scrollWidth<=innerWidth,"overflow "+innerWidth);
        if(i===2) check(document.body.innerText.includes("No runs"),"history");
      }
      await click(".brand-name");
      await click("dialog button");
      check(tabs[2].getAttribute("aria-current")==="page","cancel return from media");
      history.back();
      await tick();
      check(tabs[1].getAttribute("aria-current")==="page","Back from media with unsaved edits");
      history.forward();
      await tick();
      check(tabs[2].getAttribute("aria-current")==="page","Forward to media with unsaved edits");
      await click(".tabs button");
      await click("dialog button");
      check(find("fieldset input").value==="Draft","unsaved edits");
      find(".add").click();
      await tick();
      check(find(".step-toggle").getAttribute("aria-expanded")==="true" && find(".step-name").offsetWidth && document.documentElement.scrollWidth<=innerWidth,"step editor");
      await click(".back");
      await click("dialog button");
      check(find(".metadata input").value==="Draft","cancel discard");
      const desc=find(".metadata textarea");
      check(desc.clientHeight>=2*parseFloat(getComputedStyle(desc).lineHeight)+20,"two-line description");
      await change(".metadata textarea","Edited description");
      check(desc.value==="Edited description","edit description");
      await click(".brand-name");
      await click("dialog .danger");
      check(find(".library-tools") && !find(".editor"),"confirmed library return");
      for (const mode of ["light","dark"]) {
        const savedBefore=window.saveCount||0;
        const model={id:crypto.randomUUID(),provider:"google",identifier:"gemini-test",name:"Model",provider_name:"Google",supports_temperature:true};
        const groq={...model,id:crypto.randomUUID(),provider:"groq",provider_name:"Groq",identifier:"long-model-identifier-for-overflow-testing"};
        root.render(h(Workspace,{key:mode,initial:{drafts:[],models:[model,groq]},issues:{[groq.id]:"Groq credentials are missing."}}));
        await tick();
        await click("[data-mode="+mode+"]");
        await click(".library-tools .primary");
        const description=("A long chain description that should wrap naturally. ".repeat(8)+String.fromCharCode(10)).repeat(2);
        await change(".metadata input","Workflow test");
        const nameBox=find(".metadata input").getBoundingClientRect();
        const initialBox=find(".metadata textarea").getBoundingClientRect();
        check(nameBox.height===initialBox.height,"equal initial field heights");
        check(innerWidth >= 840 ? nameBox.top===initialBox.top : nameBox.left===initialBox.left && nameBox.width===initialBox.width,"aligned metadata fields");
        await change(".metadata textarea",description);
        const descriptionBox=find(".metadata textarea");
        check(descriptionBox.offsetHeight>initialBox.height && descriptionBox.scrollHeight<=descriptionBox.clientHeight+1,"description grew");
        check(find(".metadata input").offsetHeight===nameBox.height,"chain name keeps initial height");
        check(find(".workflow-head h2 + p.text-muted").textContent==="Create, edit and reorder steps to build your prompt chain.","workflow explanation");
        check(!find(".workflow-head").innerText.includes("previous_output"),"compact workflow heading");
        const active=".step:has([aria-expanded=true]) ";
        const done=active+".step-footer button";
        const changed=()=>find(".save-status").innerText==="Unsaved changes";
        function checkPosition() {
          const bar=find(".toolbar").getBoundingClientRect();
          const header=find(".topbar").getBoundingClientRect();
          const field=find(active+".step-name").getBoundingClientRect();
          check(bar.top>=header.bottom-1 && bar.top<=header.bottom+15,"toolbar below navigation");
          check(field.top>=bar.bottom && field.bottom<=innerHeight,"new field visible "+field.top+" "+bar.bottom);
          check(document.activeElement===find(active+".step-name"),"focus new step");
          fits("editor "+mode);
        }
        await click(".workflow-head .add");
        checkPosition();
        await change(active+".step-name","Plan");
        await change(active+".prompts label:first-child textarea","Keep this system prompt");
        check(document.querySelectorAll(".editor .add").length===1,"only one Add Step button");
        check(find(".flow > .endpoint:last-child").previousElementSibling.querySelector(".step-toggle"),"final step leads directly to itinerary");
        await click(".workflow-head .add");
        checkPosition();
        check(document.querySelectorAll(".step-toggle[aria-expanded=true]").length===1,"only new step expanded");
        await change(active+".step-name","Review");
        for (const choice of [groq,model]) {
          await change(active+"select",choice.provider);
          const fields=document.querySelectorAll(active+".settings select");
          check(fields[1].options.length===1 && fields[1].value===choice.id,"filtered models for "+choice.provider);
          check([...fields].every(field=>field.selectedOptions[0].text.includes("Unavailable")===(choice===groq)),"provider and model availability");
          check(Boolean(find(active+'[role="status"]'))===(choice===groq),"selected model warning");
          checkChevrons(fields);
          fits(choice.provider+" fields");
        }
        await change(active+".prompts label:last-child textarea","Review {{previous_output}}");
        await click(done);
        check(!find(active+".step-name") && changed() && (window.saveCount||0)===savedBefore,"Done keeps unsaved edits");
        await click(".step-toggle");
        check(find(active+".step-name").value==="Plan" && find(active+"textarea").value==="Keep this system prompt","incomplete step retained");
        await change(active+"select","google");
        await change(active+"input[type=number]","0");
        await change(active+".prompts label:last-child textarea","Plan {{request}}");
        await click(done);
        await click(".toolbar .primary");
        const savedHash=location.hash;
        check(savedHash==="#chain/"+find(".playground select").value && find(".editor"),"first save links new chain");
        check(saveCount===savedBefore+1 && lastSaved.steps.length===2 && lastSaved.steps[0].temperature===0 &&
          lastSaved.steps[1].user_template==="Review {{previous_output}}" && find(".save-status").innerText==="Saved","single complete save");
        await click(".back");
        await click(".chain-card h2 button");
        check(find(".metadata textarea").value===description && find(".metadata textarea").scrollHeight<=find(".metadata textarea").clientHeight+1,"saved description visible");
        await click(".step-toggle");
        await change(active+".step-name","Updated plan");
        await click(".step-footer button");
        check(changed() && saveCount===savedBefore+1,"Done on existing step does not save");
        await click(".step-toggle");
        await click('.step[aria-label="Step 2"] .step-toggle');
        check(document.querySelectorAll(".step-toggle[aria-expanded=true]").length===2,"manual multi-expand");
        window.scrollTo(0,document.documentElement.scrollHeight);
        await tick();
        check(scrollY>0 && Math.abs(find(".toolbar").getBoundingClientRect().top-find(".topbar").getBoundingClientRect().bottom)<2,"sticky toolbar");
        await click(".workflow-head .add");
        checkPosition();
        check(document.querySelectorAll(".step-toggle[aria-expanded=true]").length===1,"collapse all on add");
        await change(active+".step-name","Finish");
        await change(active+"select","google");
        await change(active+".prompts label:last-child textarea","Finish");
        await click(done);
        check(changed() && saveCount===savedBefore+1,"no autosave");
        await click(".toolbar .primary");
        check(location.hash===savedHash && find(".editor"),"update stays in same editor");
        check(lastSaved.steps.map(s=>s.name).join(",")==="Updated plan,Review,Finish" && lastSaved.revision===1 &&
          saveCount===savedBefore+2 && find(".save-status").innerText==="Saved","updated chain saved together");
        await navigate(0);
      }
      const initial={models:[{id:"a",provider:"google",identifier:"gemini-test",name:"Model",provider_name:"Google"}],
        drafts:[{id:"chain",name:"Personalized NYC SideQuest Generator",description:"An afternoon exploring Brooklyn",revision:3,
        updated_at:"2026-01-01T00:00:00Z",steps:[1,2,3].map(n=>({
          id:crypto.randomUUID(),name:"Step "+n,user_template:"Plan",system_template:"",model_id:"a",temperature:null}))}]};
      const blocked={...initial,models:[{...initial.models[0],provider:"groq",provider_name:"Groq",identifier:"openai/gpt-oss-20b"}]};
      root.render(h(Workspace,{key:"blocked",initial:blocked,issues:{a:"Groq credentials are missing."}}));
      await tick();
      await click(".chain-card .primary");
      await change(".run-grid textarea","Walk");
      check(find(".run-grid .primary").disabled && find(".playground").innerText.includes("Step 1 (openai/gpt-oss-20b) · Groq credentials are missing."),"blocked Groq run");
      await navigate(0);
      root.render(h(Workspace,{key:"saved",initial,issues:{}}));
      await tick();
      check(find(".chain-card time") && !find(".editor"),"library default");
      const numbers=[...document.querySelectorAll(".sequence li span")];
      check(numbers.map(el=>el.textContent).join("")==="123" && numbers.every(el=>el.offsetTop===numbers[0].offsetTop),"horizontal numbered preview");
      check(numbers[1].offsetWidth===25 && numbers[1].getAttribute("aria-label").includes("Step 2"),"compact accessible numbers");
      fits("library");
      await change(".search input","absent");
      check(!find(".chain-card"),"filtered library");
      await change(".search input","Brooklyn");
      await click(".chain-card h2 button");
      check(location.hash==="#chain/chain","stable editor URL");
      history.back();
      await tick();
      check(!location.hash && !find(".editor"),"Back to library");
      history.forward();
      await tick();
      check(location.hash==="#chain/chain" && find(".editor"),"Forward to editor");
      check(find(".step-toggle").getAttribute("aria-expanded")==="false","collapsed");
      await click(".step-toggle");
      check(find(".step-name").offsetWidth,"step editor");
      await click('[title="Move step down"]');
      check(find(".editor .step-info strong").textContent==="Step 2","reorder");
      history.back();
      await tick();
      await click("dialog button");
      check(location.hash==="#chain/chain" && find(".editor .step-info strong").textContent==="Step 2","Back cancel keeps edits");
      await click(".back");
      await click("dialog .danger");
      await click('[title="Duplicate chain"]');
      check(location.hash==="#chain/"+find(".playground select").value,"duplicate links its own editor");
      check(lastSaved.id===null && lastSaved.revision===0 && lastSaved.steps[0].id!==initial.drafts[0].steps[0].id
        && lastSaved.steps[0].name==="Step 1","independent copy");
      await click(".back");
      check(document.querySelectorAll(".chain-card").length===2,"copy saved");
      await click('[title="Delete chain"]');
      await click('dialog button');
      check(document.querySelectorAll(".chain-card").length===2,"cancel delete");
      const defaultId=find(".playground select").value;
      check(defaultId!=="chain","distinct default chain");
      await navigate(1);
      await change("#itinerary-request","Prior request");
      await navigate(0);
      await change(".library-tools input","Brooklyn");
      await click(".chain-card:last-child h2 button");
      await click(".toolbar [title='Open playground']");
      check(location.hash==="#run-chain" && find(".playground select").value==="chain" &&
        !find("#itinerary-request").value,"editor opens fresh selected chain");
      await navigate(0);
      check(!find(".editor") && !find(".library-tools input").value && document.querySelectorAll(".chain-card").length===2,"saved editor returns to library");
      await click(".chain-card:last-child .primary");
      checkChevrons([find(".playground select")]);
      check(find(".playground select").value==="chain","run preselection");
      check(document.querySelectorAll(".trace li").length===3 && !find(".trace-state"),"preview without statuses");
      check(!find(".playground .link"),"empty request hides Clear");
      await change(".run-grid textarea","Walk");
      await navigate(0);
      await navigate(0);
      history.back();
      await tick();
      check(location.hash==="#run-chain" && find(".playground").offsetWidth &&
        !find("#itinerary-request").value && find(".playground select").value===defaultId,"Back to fresh Run Chain");
      history.forward();
      await tick();
      check(!location.hash && find(".library-tools").offsetWidth,"Forward to library");
      await navigate(1);
      check(!find("#itinerary-request").value && find(".playground select").value===defaultId,"main tab defaults");
      await change("#itinerary-request","Walk");
      await change(".playground select","chain");
      check(find("#itinerary-request").value==="Walk","change chain retains request");
      await click(".run-grid .primary");
      check(find(".playground .link").disabled,"Clear disabled during run");
      await navigate(0);
      await navigate(1);
      check(window.starts===1 && window.calls===1 && find("#itinerary-request").value==="Walk","active run survives tab return");
      check([...document.querySelectorAll(".trace-state")].map(s=>s.textContent).join(",")==="Running,Waiting,Waiting","live statuses");
      for (const expected of ["Completed,Running,Waiting","Completed,Completed,Running"]) {
        window.resumeRun();
        await tick();
        check([...document.querySelectorAll(".trace-state .badge")].map(b=>b.textContent).join(",")===expected,"active badges "+expected);
        check([...document.querySelectorAll(".trace details")].every(d=>d.querySelector(".trace-state small")?.textContent==="1 ms"),"completed step times");
      }
      await navigate(2);
      window.resumeRun();
      await tick();
      await navigate(0);
      await navigate(1);
      check(window.starts===1 && window.calls===3 && find("#itinerary-request").value==="Walk","background completion retained exactly once");
      check(!find(".trace .badge") && document.querySelectorAll(".trace-state small").length===3,"times only after execution");
      check(window.ran==="chain" && find(".guide") && document.querySelectorAll(".trace details").length===3,"run result");
      await click(".playground .link");
      check(!find("#itinerary-request").value && !find(".playground .link") && find(".guide") &&
        !find(".trace .badge") && find(".trace-state small").textContent==="1 ms","Clear preserves timed results");
      await click(".trace summary");
      const raw=find(".trace pre.raw");
      check(raw.innerText.includes(String.fromCharCode(10)) && getComputedStyle(raw).fontFamily.includes("monospace"),"formatted JSON");
      check(!find(".trace button") && JSON.parse(raw.textContent).ok,"raw response without copy controls");
      fits("timeline");
      await navigate(0);
      await navigate(1);
      check(!find(".guide") && !find(".trace-state") && find(".playground select").value===defaultId,"completed run resets on exit");
      window.failStep=1;
      await change("#itinerary-request","Retry this");
      await click(".playground .primary");
      window.resumeRun();
      await tick();
      check(find(".playground [role=alert]") && find(".trace [data-status=Failed]") &&
        find("#itinerary-request").value==="Retry this","failed run retained");
      await change(".playground select","chain");
      check(!find(".playground [role=alert]") && !find(".trace-state") && find("#itinerary-request").value==="Retry this","change chain clears prior failure");
      await click(".playground .primary");
      await navigate(0);
      window.resumeRun();
      await tick();
      await navigate(1);
      check(find(".trace [data-status=Failed]") && window.starts===3 && window.calls===5,"background failure retained exactly once");
      await navigate(0);
      await navigate(1);
      check(!find(".trace-state") && !find(".playground [role=alert]") && !find("#itinerary-request").value,"failed run resets on exit");
      window.failStep=0;
      const beforeMedia=window.historyLoads||0;
      await navigate(2);
      check(window.historyLoads===beforeMedia+1,"load history on entry");
      check(find(".filters").children.length===2 && find(".filters .search + label select"),"search and chain filter only");
      checkChevrons(document.querySelectorAll(".filters select"));
      const table=find(".media table");
      const widths=row=>[...row.cells].map(cell=>Math.round(cell.getBoundingClientRect().width));
      const header=widths(table.rows[0]), body=widths(table.rows[1]);
      const layout=getComputedStyle(table).tableLayout, display=getComputedStyle(table.rows[1]).display;
      parent.document.body.dataset.measure=[layout,display,table.offsetWidth,"header",...header,"body",...body].join(" ");
      if (innerWidth>=1024) {
        check(display==="table-row" && header.every((w,i)=>w===body[i]),"aligned desktop columns");
        const expected=[40,32,18,10];
        check(body.every((w,i)=>Math.abs(100*w/table.offsetWidth-expected[i])<(innerWidth>=1280 ? 0.5 : 3)),"desktop media proportions");
        check(find(".media .badge").offsetHeight<32,"single-line status");
      } else {
        check(display==="grid" && body.every(w=>w===body[0]),"stacked media fields");
      }
      check([...document.querySelectorAll(".media th")].map(th=>th.textContent).join("|")==="Itinerary|Prompt chain|Generated|Status" &&
        [...document.querySelectorAll(".media tbody tr")].every(row=>row.cells.length===4),"four media columns");
      check(find(".media-row").textContent.includes("Browser fixture"),"newest first");
      check(find(".media [data-status=Succeeded]").textContent==="Completed" && find(".media [data-status=Failed]").textContent==="Failed","both statuses visible");
      const currentName=initial.drafts[0].name;
      check(find('.filters option[value="chain"]').textContent===currentName,"current filter name");
      for(let page=0;page<3;page++){
        const rows=document.querySelectorAll(".media tbody tr");
        check(rows.length===(page===2?1:10),"history page size");
        rows.forEach((row,index)=>{
          const i=page*10+index;
          const name=i===0||i===2?currentName:i===20?"First archived name":"Old chain";
          const version=i===0?2:i===2?1:21-i;
          const generated=new Date(Date.UTC(2026,10,30-i,14,23,17,123));
          const time=row.querySelector("time");
          check(row.cells[1].textContent===name+" · v"+version,"display name and original revision "+i);
          check(time.dateTime===generated.toISOString() && time.textContent===generated.toLocaleString(),"original timestamp "+i);
          check(row.cells[3].textContent===(i===0||i===20?"Completed":"Failed"),"original status "+i);
        });
        if(page<2) await click(".media > div:last-child button:last-child");
      }
      await change(".filters input","personalized nyc");
      check(document.querySelectorAll(".media-row").length===2,"current name finds both revisions");
      await change(".filters input","original explorer");
      check(document.querySelectorAll(".media-row").length===1 && find(".media tbody td:nth-child(2)").textContent===currentName+" · v1","snapshot name finds renamed chain");
      await change(".filters input","first archived name");
      check(document.querySelectorAll(".media-row").length===1 && find(".media-row").textContent.includes("Earliest"),"deleted chain snapshot search");
      await change('[aria-label="Search media"]',"Earliest");
      check(find(".media-row").textContent.includes("Earliest"),"search across pages");
      await change('[aria-label="Search media"]',"");
      await click(".media tbody tr:nth-child(2) .media-row");
      check(document.body.innerText.includes("Provider timed out"),"failure details");
      check(find(".trace [data-status=Failed]") && find(".trace [data-status='Not run']"),"failed and unexecuted steps");
      await click(".studio > section:not([hidden]) button, .studio > button");
      await change('[aria-label="Prompt chain"]',"chain");
      check(document.querySelectorAll(".media-row").length===2,"chain ID filter includes both revisions");
      await change('[aria-label="Search media"]',"missing");
      check(!find(".media-row"),"search results");
      await change('[aria-label="Search media"]',"fixture");
      await click(".media-row");
      await click(".studio > button");
      check(find(".filters select").value==="chain" && find(".filters input").value==="fixture","Back to media retains filters");
      await click(".media-row");
      check(window.historyLoads===beforeMedia+1,"local filtering and detail navigation");
      await navigate(1);
      await navigate(2);
      check(window.historyLoads===beforeMedia+2,"reload on tab re-entry");
      check(!find(".request-card") && !find(".filters select").value && !find(".filters input").value,"media return resets detail and filters");
      await click(".media-row");
      check(document.body.innerText.includes("Browser fixture"),"media");
      const card=find(".request-card");
      const badge=card.querySelector(".badge");
      const heading=card.querySelector("h2");
      check(badge.textContent==="Completed" && badge.offsetTop===heading.offsetTop &&
        badge.offsetLeft>heading.offsetLeft && heading.textContent==="Park guide · v2","snapshot name and version in request header");
      check(card.querySelector("p").textContent===new Date(Date.UTC(2026,10,30,14,23,17,123)).toLocaleString(),"snapshot timestamp");
      check(card.querySelector("pre").textContent==="Walk" && !card.querySelector("button"),"original request");
      const detail=".request-card + div ";
      check(!find(detail+".trace .badge") && find(detail+".trace-state small").textContent==="1 ms","completed step duration");
      await click(detail+".trace summary");
      const step=find(detail+"details[open]");
      check(step.innerText.includes("gemini-test · Temperature 0") && !step.querySelector("button") &&
        [...step.querySelectorAll("pre")].map(p=>p.textContent).slice(0,2).join("|")==="Guide|Walk" &&
        JSON.parse(step.querySelector(".raw").textContent).ok,"expanded historical prompts and response");
      const values=[...document.querySelectorAll(detail+".guide-summary dd")];
      check(values.map(v=>v.textContent).join("|")==="$0.00|15 min|1" && values.every(v=>v.offsetTop===values[0].offsetTop)
        && find(detail+".guide li").innerText.includes("Park"),"compact itinerary summary and stops");
      fits("detail");
      await navigate(0);
      const longChain={...initial.drafts[0],id:"second",steps:Array.from({length:30},(_,i)=>({...initial.drafts[0].steps[0],id:String(i),name:"Action "+(i+1)}))};
      root.render(h(Workspace,{key:"long",initial:{models:[],drafts:[longChain]},issues:{}}));
      await tick();
      check(find(".sequence").querySelectorAll("li").length===30 && find(".sequence li:last-child span").textContent==="30","wrapped numbered sequence");
      fits("long chain");
      await change(".library-tools input","Personalized");
      await click(".chain-card h2 button");
      check(location.hash==="#chain/second","editor before reload");
      const saves=window.saveCount;
      await change(".metadata input","Unsaved edit");
      const unload=new Event("beforeunload",{cancelable:true});
      window.dispatchEvent(unload);
      check(unload.defaultPrevented && window.saveCount===saves,"unsaved reload guarded without saving");
      harness.reload="editor";
      location.reload();
    }
    checkUI().catch(e=>parent.document.title="failed "+e.message);
  `);
  const { webpack } = require("next/dist/compiled/webpack/webpack");
  await new Promise((ok,fail) => webpack({
    module:{rules:[{include:dir,type:"javascript/auto"}]},mode:"production",entry:resolve(dir,"entry.js"),output:{path:dir,filename:"ui.js"},
    optimization:{minimize:false},
  },(err,stats)=>err || stats.hasErrors() ? fail(err ?? Error(stats.toString({all:false,errors:true}))) : ok()));
  const css = readdirSync(".next/static/css").filter(f=>f.endsWith(".css"))
    .map(f=>readFileSync(resolve(".next/static/css", f),"utf8")).join("").replaceAll("/_next/static/","../static/");
  const font = css.match(/\.([\w-]+)\{font-family:[^}]+Jakarta[^}]+\}/)?.[1];
  assert.ok(font, "Workspace font compiled");
  write("fixture.css", css);
  const fixture = '<!doctype html><html class="'+font+'"><link rel="stylesheet" href="fixture.css"><div id="root"></div><script src="ui.js"></script>';
  for (const width of [1600,1440,1280,1024,840,390,320]) {
    const height = width <= 390 ? 740 : 900;
    write("viewport.html", '<!doctype html><title>waiting</title><style>body{margin:0}iframe{border:0}</style><iframe width="'+width+'" height="'+height+'" srcdoc="'+fixture.replaceAll('"','&quot;')+'"></iframe>');
    const html = execFileSync(chrome,["--headless","--no-first-run","--disable-background-networking",
      "--user-data-dir="+resolve(dir,"profile"),"--window-size="+width+","+height,"--virtual-time-budget=18000",
      "--dump-dom",pathToFileURL(resolve(dir,"viewport.html")).href], {encoding:"utf8",timeout:25000,stdio:["ignore","pipe","pipe"]});
    console.log(width,html.match(/data-measure="([^"]+)"/)?.[1]);
    assert.equal(html.match(/<title>(.*?)<\/title>/)?.[1],"passed "+width, "Chrome " + width + " " + html.match(/<title>(.*?)<\/title>/)?.[1]);
  }
});
