import { useMemo, useState, type MutableRefObject } from "react";
import type { EditorState } from "lexical";
import { isRemoteWorkspaceIdentity, ZCODE_CUA_OFFICIAL_PLUGIN_ID } from "@zcode/shared";
import { useOptionalPlatform } from "./usePlatform.js";
import { useZCodeIntl } from "@/i18n/IntlProvider.js";
import { ComputerApplicationPicker } from "@/prompt-editor/ComputerApplicationPicker.js";
import {
  computerApplicationMention,
  hasComputerApplication,
} from "@/lib/computerApplicationContext.js";
import type { LexicalChatInputHandle } from "@/LexicalChatInput.js";

export function useComputerApplicationAttachment({
  workspacePath,
  workspaceIdentity,
  sessionId,
  remoteSessionId,
  disabled,
  inputApiRef,
  selectionStateRef,
}: {
  workspacePath: string;
  workspaceIdentity?: string;
  sessionId: string | null;
  remoteSessionId?: string;
  disabled?: boolean;
  inputApiRef: MutableRefObject<LexicalChatInputHandle | null>;
  selectionStateRef: MutableRefObject<EditorState | undefined>;
}) {
  const platform = useOptionalPlatform();
  const { intl } = useZCodeIntl();
  const scope = useMemo(
    () => ({}),
    [workspacePath, workspaceIdentity, sessionId, remoteSessionId, disabled],
  );
  const [openedScope, setOpenedScope] = useState<object | null>(null);
  const available =
    platform?.isDesktopRuntime === true &&
    Boolean(platform.listComputerApplications) &&
    !remoteSessionId &&
    !(workspaceIdentity?.trim() && isRemoteWorkspaceIdentity(workspaceIdentity.trim()));
  const close = () => {
    setOpenedScope(null);
    inputApiRef.current?.focus();
  };
  return {
    available,
    open: () => setOpenedScope(scope),
    picker:
      openedScope === scope && available && !disabled ? (
        <ComputerApplicationPicker
          onClose={close}
          onSelect={(app) => {
            const input = inputApiRef.current;
            if (!input) return;
            const prompt = input.getText();
            if (!hasComputerApplication(prompt, app)) {
              input.insertMention(computerApplicationMention(app), selectionStateRef.current);
              if (!prompt.includes(`(plugin://${ZCODE_CUA_OFFICIAL_PLUGIN_ID})`)) {
                input.insertMention({
                  id: `plugin:${ZCODE_CUA_OFFICIAL_PLUGIN_ID}`,
                  category: "plugins",
                  label: intl.formatMessage({ id: "chat.apps.computerUse" }),
                  value: ZCODE_CUA_OFFICIAL_PLUGIN_ID,
                  markdown: `[@Computer Use](plugin://${ZCODE_CUA_OFFICIAL_PLUGIN_ID})`,
                  data: { pluginId: ZCODE_CUA_OFFICIAL_PLUGIN_ID },
                });
              }
            }
            close();
          }}
        />
      ) : null,
  };
}
