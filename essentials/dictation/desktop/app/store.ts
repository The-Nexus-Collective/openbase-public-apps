import { create } from "zustand";
import { commands, events, type EngineChoice, type OpenbaseState } from "@/bindings";
import { syncLanguageFromSettings } from "@/i18n";
import { useSettingsStore } from "@/stores/settingsStore";

type Answer = Awaited<ReturnType<typeof commands.openbaseState>>;

interface OpenbaseStore {
  /** `null` until the program has answered once. */
  state: OpenbaseState | null;
  /** The workspace was asked at least once: before that, `cloud` and `app` mean nothing yet. */
  checked: boolean;
  /** A command is running; its controls wait. */
  busy: boolean;
  /** The last command did not go through. */
  failed: boolean;
  signIn: () => Promise<boolean>;
  chooseWorkspace: (id: string) => Promise<boolean>;
  refresh: () => Promise<boolean>;
  setEngine: (engine: EngineChoice) => Promise<boolean>;
  setCleanup: (on: boolean) => Promise<boolean>;
}

export const useOpenbase = create<OpenbaseStore>()((set) => {
  const run = async (command: () => Promise<Answer>, asksWorkspace: boolean) => {
    set({ busy: true, failed: false });
    try {
      const answer = await command();
      if (answer.status === "error") {
        set({ failed: true });
        return false;
      }
      set({ state: answer.data });
      return true;
    } catch (e) {
      console.warn("An OpenBase.one command failed:", e);
      set({ failed: true });
      return false;
    } finally {
      set(asksWorkspace ? { busy: false, checked: true } : { busy: false });
    }
  };
  return {
    state: null,
    checked: false,
    busy: false,
    failed: false,
    signIn: () => run(() => commands.openbaseSignIn(), true),
    chooseWorkspace: (id) => run(() => commands.openbaseChooseWorkspace(id), true),
    refresh: () => run(() => commands.openbaseRefresh(), true),
    setEngine: async (engine) => {
      const ok = await run(() => commands.openbaseSetEngine(engine), false);
      if (ok) await useSettingsStore.getState().refreshSettings();
      return ok;
    },
    setCleanup: (on) => run(() => commands.openbaseSetCleanup(on), false),
  };
});

let started = false;

const REFRESH_AFTER_MS = 60_000;

/** The account's language arrives with the workspace's answer; the program takes it over in its settings. */
const takeOver = (state: OpenbaseState) => {
  useOpenbase.setState({ state });
  if (state.signedIn) void syncLanguageFromSettings();
};

/** Reads the state the program already has, then asks the workspace. Runs once, before the first render. */
export const startOpenbase = () => {
  if (started) return;
  started = true;
  events.openbaseState
    .listen((event) => takeOver(event.payload))
    .catch((e) => console.warn("Could not follow the OpenBase.one state:", e));
  // Words and snippets are edited in the browser: read them again when the person comes back.
  let asked = Date.now();
  window.addEventListener("focus", () => {
    if (useOpenbase.getState().busy) return;
    if (Date.now() - asked < REFRESH_AFTER_MS) {
      // Another OpenBase.one program may have changed the account: that is known here at once.
      commands
        .openbaseState()
        .then((answer) => answer.status === "ok" && takeOver(answer.data))
        .catch((e) => console.warn("Could not read the OpenBase.one state:", e));
      return;
    }
    asked = Date.now();
    void useOpenbase.getState().refresh();
  });
  commands
    .openbaseState()
    .then((answer) => {
      if (answer.status === "ok") useOpenbase.setState((s) => ({ state: s.state ?? answer.data }));
    })
    .catch((e) => console.warn("Could not read the OpenBase.one state:", e))
    .finally(() => void useOpenbase.getState().refresh());
};

export const useEngine = (): EngineChoice | null => useOpenbase((s) => s.state?.engine ?? null);
