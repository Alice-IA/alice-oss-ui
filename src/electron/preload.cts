import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";
import type { AppBridge, AppEvent, AppRequests, AppearancePreferences } from "./types.js" with { "resolution-mode": "import" };

const METHODS = [
  "checkAuthSession",
  "authLogin",
  "authLogout",
  "getSettings",
  "listComputers",
  "getConversationEnv",
  "getAllConversationEnvs",
  "getAgentLayout",
  "agentRailStatus",
  "listMonitors",
  "getConversationSystem",
  "testComposioConnection",
  "listComposioToolkits",
  "listComposioConnectedAccounts",
  "getComposioSessionState",
  "toggleComposioToolkit",
  "setComposioMasterEnabled",
  "connectComposioToolkit",
  "cancelComposioConnect",
  "attachComposioToAgent",
  "listAgentMcpServers",
  "addCustomMcpServer",
  "setAgentLayout",
  "setConversationEnv",
  "getExecutionMode",
  "getRemoteEnvName",
  "listRemoteDirectory",
  "clearBrowseCache",
  "listSchedules",
  "createSchedule",
  "listScheduleRuns",
  "updateSchedule",
  "createScheduleConversation",
  "schedulesByConversation",
  "pauseSchedule",
  "resumeSchedule",
  "deleteSchedule",
  "triggerSchedule",
  "selectImages",
  "getPinnedConversations",
  "togglePinnedConversation",
  "getConversationIcons",
  "setConversationIcon",
  "getReadCursors",
  "markConversationRead",
  "markAllConversationsRead",
  "getOsNotifications",
  "setOsNotifications",
  "getGeneralPreferences",
  "updateGeneralPreferences",
  "getAppearancePreferences",
  "updateAppearancePreferences",
  "pickBackgroundImage",
  "removeBackgroundImage",
  "pickUserPicture",
  "removeUserPicture",
  "getDefaultDirectory",
  "getTargetFolder",
  "setTargetFolder",
  "getConversationCwd",
  "setRemoteEnvName",
  "setExecutionMode",
  "getRemoteEnvStatus",
  "getRemoteAdoption",
  "getRemoteHandover",
  "getRemoteAuth",
  "openRemoteAuthUrl",
  "adoptRemoteEnv",
  "updateSettings",
  "listSavedConnections",
  "saveCurrentConnection",
  "switchSavedConnection",
  "deleteSavedConnection",
  "getConnection",
  "reconnect",
  "listAgents",
  "createAgent",
  "getAgent",
  "updateAgent",
  "deleteAgent",
  "getAgentAvatar",
  "getToolsetPreference",
  "updateToolsetPreference",
  "listAgentSecrets",
  "setAgentSecret",
  "deleteAgentSecret",
  "getReflectionSettings",
  "setReflectionSettings",
  "listModels",
  "listProviders",
  "connectProvider",
  "disconnectProvider",
  "listMemory",
  "readMemoryFile",
  "writeMemoryFile",
  "deleteMemoryFile",
  "listMemoryHistory",
  "listMemoryActivity",
  "readMemoryCommitDiff",
  "readMemoryFileAt",
  "listSkills",
  "deleteSkill",
  "listSkillCollection",
  "installSkillFromGitHub",
  "cancelSkillInstall",
  "getAvailableSkills",
  "syncDeviceStatus",
  "skillEnable",
  "skillDisable",
  "listDirectory",
  "readTextFile",
  "readBinaryFile",
  "listConversations",
  "listConversationsFirstPage",
  "listArchivedConversations",
  "loadHistory",
  "renameConversation",
  "archiveConversation",
  "restoreConversation",
  "sendMessage",
  "stopTurn",
  "respondApproval",
  "openImageAttachment",
  "selectDirectory",
] as const satisfies readonly (keyof AppRequests)[];

// Fails to compile if a request is added to AppRequests but not listed above.
type Missing = Exclude<keyof AppRequests, (typeof METHODS)[number]>;
const exhaustive: Missing extends never ? true : never = true;
void exhaustive;

type Reply = { ok: true; value: unknown } | { ok: false; error: string };

const requests = Object.fromEntries(
  METHODS.map((method) => [
    method,
    async (...args: unknown[]) => {
      const reply = (await ipcRenderer.invoke(`app:${method}`, ...args)) as Reply;
      if (!reply.ok) throw new Error(reply.error);
      return reply.value;
    },
  ]),
);

let initialAppearance: AppearancePreferences | undefined;
try {
  initialAppearance = (ipcRenderer.sendSync("app:getAppearanceSync") ?? undefined) as AppearancePreferences | undefined;
} catch {
  initialAppearance = undefined;
}

const bridge = {
  ...requests,
  onEvent: (listener: (event: AppEvent) => void) => {
    const handler = (_: IpcRendererEvent, event: AppEvent) => listener(event);
    ipcRenderer.on("app:event", handler);
    return () => {
      ipcRenderer.off("app:event", handler);
    };
  },
  platform: process.platform,
} as AppBridge;

contextBridge.exposeInMainWorld("bridge", bridge);
if (initialAppearance) {
  contextBridge.exposeInMainWorld("initialAppearance", initialAppearance);
}
