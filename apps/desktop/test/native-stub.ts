/** Preload: stand in for the native layer, so the real main process can run without a display. */
import { plugin } from "bun";

class Native {
  webview = { loadURL: (url: string) => console.log(`window opens ${url}`) };
  constructor(options: { url?: string }) {
    if (options.url) console.log(`window opens ${options.url}`);
  }
  on() {}
  show() {}
  setTitle() {}
  setMenu() {}
  remove() {}
}

plugin({
  name: "native-stub",
  setup(build) {
    build.module("electrobun/bun", () => ({
      loader: "object",
      exports: {
        BrowserWindow: Native,
        Tray: Native,
        Utils: { paths: { userData: process.env.APP_DATA }, showMessageBox: async () => ({ response: 0 }) },
      },
    }));
  },
});
