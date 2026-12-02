import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { readFile, readdir } from "node:fs/promises";

test("application picker: explicit discovery, keyboard selection, canonical draft, retry and remote isolation", async () => {
  const result = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `
    import React,{useState,useRef} from 'react';import {createRoot} from 'react-dom/client';
    import {createEditor,$getRoot,$createParagraphNode,$createTextNode} from 'lexical';
    import {PromptMentionNode,$createPromptMentionNode} from './packages/ui/src/mentions/nodes/PromptMentionNode.ts';
    import {$restorePromptMentionNodes} from './packages/ui/src/mentions/restorePromptMentions.ts';
    import {$getPromptMarkdown} from './packages/ui/src/mentions/promptSerialization.ts';
    import {ChatPromptActionMenu} from './packages/ui/src/prompt-editor/ChatPromptActionMenu.tsx';
    import {buildRemoteWorkspaceIdentity} from './packages/shared/src/remote-workspace-identity.ts';
    import {PlatformProvider} from './packages/ui/src/hooks/usePlatform.tsx';
    import {ZCodeIntlProvider} from './packages/ui/src/i18n/IntlProvider.tsx';
    import {TooltipProvider} from './packages/ui/src/components/ui/tooltip.tsx';
    window.calls=0;window.fail=false;window.late=false;
    const platform={isDesktopRuntime:true,listComputerApplications:async()=>{window.calls++;if(window.fail)throw Error('fixture');if(window.late)await new Promise(r=>window.resolve=r);return [{name:'Brave Browser',pid:10,platform:'darwin',bundleId:'com.brave.Browser',capturedAt:123456},{name:'Editor with a long translated application title',pid:11,platform:'linux',capturedAt:123457}];},getApplicationIcon:async()=>null};
    const editor=createEditor({nodes:[PromptMentionNode],onError:e=>{throw e}});
    editor.update(()=>{$getRoot().append($createParagraphNode())},{discrete:true});
    window.editor=editor;
    window.restore=()=>{const before=editor.getEditorState().read(()=>$getPromptMarkdown());editor.update(()=>{$getRoot().getLastChild().clear().append(...$restorePromptMentionNodes(before,true));},{discrete:true});return editor.getEditorState().read(()=>({prompt:$getPromptMarkdown(),types:$getRoot().getLastChild().getChildren().map(n=>n.getType())}));};
    function App(){const [text,setText]=useState('');const [locale,setLocale]=useState('zh-CN');const [remote,setRemote]=useState(false);
      const api=useRef({getText:()=>editor.getEditorState().read(()=>$getPromptMarkdown()),getEditorState:()=>editor.getEditorState(),focus:()=>{},insertMention:mention=>{editor.update(()=>{$getRoot().getLastChild().append($createPromptMentionNode(mention),$createTextNode(' '))},{discrete:true});setText(editor.getEditorState().read(()=>$getPromptMarkdown()));}});
      return <ZCodeIntlProvider key={locale} initialLocale={locale}><PlatformProvider platform={platform}><TooltipProvider>
        <div className="bg-background text-foreground p-4" style={{marginTop:300}}>
        <button onClick={()=>setLocale(locale==='zh-CN'?'en-US':'zh-CN')}>Language</button>
        <button onClick={()=>setRemote(!remote)}>Remote</button>
        <button onClick={()=>{editor.update(()=>{$getRoot().getLastChild().clear()},{discrete:true});setText('')}}>Remove</button>
        <ChatPromptActionMenu actionMenuTitle="Context" inputApiRef={api} workspacePath="/fixture" workspaceIdentity={remote?buildRemoteWorkspaceIdentity('/work',{kind:'ssh',host:'host',username:'user'}):undefined} sessionId="fixture" container={null} showPlugins={false}/>
        <output data-testid="prompt">{text}</output></div>
      </TooltipProvider></PlatformProvider></ZCodeIntlProvider>}
    createRoot(document.getElementById('root')).render(<App/>);
  `,
    },
    bundle: true,
    write: false,
    loader: { ".png": "dataurl", ".svg": "dataurl", ".woff2": "dataurl" },
    platform: "browser",
    jsx: "automatic",
    tsconfig: "packages/ui/tsconfig.json",
    plugins: [
      {
        name: "fixture-boundaries",
        setup(b) {
          const mocks = [
            [
              /providers\/fileMentionProvider\.js$/,
              'export const useFileMentionProvider=()=>({items:[],loading:false,error:null,title:"Files",emptyText:""});',
            ],
            [
              /providers\/sessionsMentionProvider\.js$/,
              'export const useSessionsMentionProvider=()=>({items:[],loading:false,error:null,title:"Sessions",emptyText:""});',
            ],
            [
              /providers\/pluginsMentionProvider\.js$/,
              'export const usePluginsMentionProvider=()=>({items:[],loading:false,error:null,title:"Plugins",emptyText:""});',
            ],
            [/activeTaskProvider\.js$/, "export const useChatViewActiveTaskProvider=()=>null;"],
            [/hooks\/useSlashCommands\.js$/, "export const useSlashCommands=()=>[];"],
            [
              /lib\/fileDisplay\.js$/,
              'export const FileDisplayInline=()=>null;export const resolveFileDisplayDescriptor=()=>({fileName:"fixture"});export const DOCUMENT_FILE_ICON_SRC="";export const FOLDER_FILE_ICON_SRC="";export const INLINE_FALLBACK_FILE_ICON_SRC="";',
            ],
          ];
          for (const [filter, contents] of mocks) {
            const path = String(filter);
            b.onResolve({ filter }, () => ({ path, namespace: "fixture" }));
            b.onLoad({ filter: /.*/, namespace: "fixture" }, (args) =>
              args.path === path ? { contents, loader: "js" } : undefined,
            );
          }
        },
      },
    ],
  });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.setContent('<html><body><div id="root"></div></body></html>');
    const css = (await readdir("packages/desktop/out/renderer/assets")).find(
      (n) => n.startsWith("styles-") && n.endsWith(".css"),
    );
    if (css)
      await page.addStyleTag({
        content: await readFile("packages/desktop/out/renderer/assets/" + css, "utf8"),
      });
    await page.addScriptTag({ content: result.outputFiles[0].text });
    await page.getByRole("button", { name: "Context", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.calls), 0);
    const open = async (label = "附加应用") => {
      await page.getByRole("button", { name: "Context", exact: true }).click();
      await page.getByRole("option", { name: label, exact: true }).click();
    };
    await open();
    await page.getByRole("button", { name: "附加 Brave Browser", exact: true }).waitFor();
    assert.equal(await page.evaluate(() => window.calls), 1);
    await page.screenshot({
      animations: "disabled",
      path: "/tmp/zencode-application-picker-wide.png",
    });
    await page.getByRole("textbox", { name: "搜索应用名称" }).fill("Brave");
    await page.getByRole("textbox", { name: "搜索应用名称" }).press("Tab");
    await page.keyboard.press("Enter");
    await page.getByTestId("prompt").filter({ hasText: "computer-app://target?" }).waitFor();
    const prompt = await page.getByTestId("prompt").textContent();
    assert.ok(prompt.includes("pid=10"));
    assert.ok(prompt.includes("plugin://computer-use@zcode-plugins-official"));
    assert.ok(!prompt.includes("pid=11"));
    const restored = await page.evaluate(() => window.restore());
    assert.equal(restored.prompt, prompt);
    assert.equal(restored.types.filter((type) => type === "prompt-mention").length, 2);
    await open();
    await page.getByRole("button", { name: "附加 Brave Browser", exact: true }).click();
    assert.equal(await page.getByTestId("prompt").textContent(), prompt);
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    assert.equal(await page.getByTestId("prompt").textContent(), "");
    await page.evaluate(() => (window.fail = true));
    await open();
    await page.getByRole("alert").waitFor();
    await page.evaluate(() => (window.fail = false));
    await page.getByRole("button", { name: "重试", exact: true }).click();
    await page.getByRole("button", { name: "附加 Brave Browser", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Language", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 800 });
    await page.evaluate(() => document.documentElement.classList.add("dark"));
    await open("Attach application");
    await page.getByRole("button", { name: "Attach Brave Browser", exact: true }).waitFor();
    await page.screenshot({
      animations: "disabled",
      path: "/tmp/zencode-application-picker-mobile-dark.png",
    });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
      true,
    );
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Remote", exact: true }).click();
    await page.getByRole("button", { name: "Context", exact: true }).click();
    assert.equal(
      await page.getByRole("option", { name: "Attach application", exact: true }).count(),
      0,
    );
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Remote", exact: true }).click();
    await page.evaluate(() => {
      window.late = true;
    });
    await open("Attach application");
    await page.getByRole("status").filter({ hasText: "Finding running" }).waitFor();
    await page.keyboard.press("Escape");
    await page.evaluate(() => {
      window.resolve();
      window.late = false;
    });
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'));
    await open("Attach application");
    await page.getByRole("button", { name: "Attach Brave Browser", exact: true }).waitFor();
    await page.keyboard.press("Escape");
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});
