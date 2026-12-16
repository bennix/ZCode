function normalizeCuaToolName(value: string | null | undefined): string {
  return value?.trim().toLowerCase().replace(/-/g, "_") ?? "";
}

export function readCuaToolName(value: string | null | undefined): string | null {
  const normalized = normalizeCuaToolName(value);
  // cua server key 段为 computer_use（feat）或 plugin namespace 里的 computer_use（main v3.5.3）。
  if (!normalized.includes("computer_use")) return null;
  // action = 最后一个 "__" 之后的段。兼容两种命名：
  //   feat:        mcp__computer_use__<action>
  //   main namesp: mcp__plugin_zcode_cua_computer_use__<action>
  // 都取尾部 <action>（get_app_state / left_click / type ...）。
  const lastSep = normalized.lastIndexOf("__");
  const shortName = lastSep >= 0 ? normalized.slice(lastSep + 2) : normalized;
  return /^[a-z0-9_]+$/u.test(shortName) ? shortName : null;
}

export const CUA_TOOL_SUMMARY_IDS: Record<string, string> = {
  request_access: "chat.toolCall.cua.requestAccess",
  list_apps: "chat.toolCall.cua.listApps",
  list_windows: "chat.toolCall.cua.listWindows",
  get_app_state: "chat.toolCall.cua.getAppState",
  screenshot: "chat.toolCall.cua.screenshot",
  zoom: "chat.toolCall.cua.zoom",
  open_application: "chat.toolCall.cua.openApplication",
  left_click: "chat.toolCall.cua.leftClick",
  double_click: "chat.toolCall.cua.doubleClick",
  triple_click: "chat.toolCall.cua.tripleClick",
  right_click: "chat.toolCall.cua.rightClick",
  middle_click: "chat.toolCall.cua.middleClick",
  scroll: "chat.toolCall.cua.scroll",
  left_click_drag: "chat.toolCall.cua.drag",
  mouse_move: "chat.toolCall.cua.mouseMove",
  type: "chat.toolCall.cua.type",
  set_value: "chat.toolCall.cua.setValue",
  select_text: "chat.toolCall.cua.selectText",
  key: "chat.toolCall.cua.key",
  hold_key: "chat.toolCall.cua.holdKey",
  perform_action: "chat.toolCall.cua.performAction",
  wait: "chat.toolCall.cua.wait",
  read_clipboard: "chat.toolCall.cua.readClipboard",
  write_clipboard: "chat.toolCall.cua.writeClipboard",
  stop_computer_control: "chat.toolCall.cua.stop",
};
