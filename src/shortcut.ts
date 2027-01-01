import { UserError } from "./errors.js";
import { type Variant, VARIANTS } from "./devices.js";

type Value = string | number | boolean | Value[] | { [key: string]: Value };

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function plist(value: Value): string {
  if (typeof value === "string") return `<string>${escape(value)}</string>`;
  if (typeof value === "number") return `<integer>${value}</integer>`;
  if (typeof value === "boolean") return value ? "<true/>" : "<false/>";
  if (Array.isArray(value)) return `<array>${value.map(plist).join("")}</array>`;
  return `<dict>${Object.entries(value).map(([key, item]) => `<key>${escape(key)}</key>${plist(item)}`).join("")}</dict>`;
}

const PLACES = { lock: "Lock Screen", home: "Home Screen" };
const IDS = {
  lock: ["11111111-3F13-440F-8E56-7BC698D32DC1", "22222222-3F13-440F-8E56-7BC698D32DC2"],
  home: ["33333333-3F13-440F-8E56-7BC698D32DC3", "44444444-3F13-440F-8E56-7BC698D32DC4"],
} as const;

export function buildShortcut(address: string, app: string, variants: readonly Variant[] = VARIANTS): string {
  const url = URL.canParse(address) ? new URL(address) : undefined;
  if (url?.protocol !== "https:" || url.username || url.password || url.search || url.hash || !/\/[A-Za-z0-9_-]{20,}\/?$/.test(url.pathname)) {
    throw new UserError("the address must be the one of your web app, like https://edge.example/<view key>/");
  }
  const id = app.replace(/^com\.apple\.WebKit\.PushBundle\./, "").replaceAll("-", "").toUpperCase();
  if (!/^[0-9A-F]{32}$/.test(id)) throw new UserError("the web app identifier must have 32 letters and numbers, as displayIdentifier shows it");
  const base = url.href.replace(/\/$/, "");
  const actions = variants.flatMap((variant): Value[] => {
    const [download, set] = IDS[variant];
    return [
      { WFWorkflowActionIdentifier: "is.workflow.actions.downloadurl", WFWorkflowActionParameters: { UUID: download, WFURL: `${base}/${variant}` } },
      {
        WFWorkflowActionIdentifier: "is.workflow.actions.wallpaper.set",
        WFWorkflowActionParameters: {
          UUID: set,
          WFInput: { Value: { OutputName: "Contents of URL", OutputUUID: download, Type: "ActionOutput" }, WFSerializationType: "WFTextTokenAttachment" },
          WFWallpaperLegibilityBlur: false, WFWallpaperLocation: [PLACES[variant]], WFWallpaperShowPreview: false, WFWallpaperSmartCrop: false,
        },
      },
    ];
  });
  const workflow: Value = {
    WFQuickActionSurfaces: [],
    WFWorkflowActions: actions,
    WFWorkflowClientVersion: "5206.0.6.502",
    WFWorkflowHasOutputFallback: false,
    WFWorkflowHasShortcutInputVariables: false,
    WFWorkflowIcon: { WFWorkflowIconGlyphNumber: 61440, WFWorkflowIconStartColor: -20702977 },
    WFWorkflowImportQuestions: [],
    WFWorkflowInputContentItemClasses: [],
    WFWorkflowMinimumClientVersion: 900,
    WFWorkflowMinimumClientVersionString: "900",
    WFWorkflowOutputContentItemClasses: [],
    WFWorkflowTriggers: [{
      WFTriggerIdentifier: "WFNotificationTrigger",
      WFTriggerSerializedParameters: { SelectedApps: { BundleIdentifier: `com.apple.WebKit.PushBundle.${id}`, Name: "Undersky", TeamIdentifier: "0000000000" } },
      WFTriggerUUID: "5554CC12-2B2A-4619-974E-74DC35F8D121",
    }],
    WFWorkflowTypes: ["WFWorkflowTypeShowInSearch"],
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">${plist(workflow)}</plist>\n`;
}
