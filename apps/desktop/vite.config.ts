import { defineConfig } from "vite";
import { fileURLToPath, URL } from "node:url";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  clearScreen: false,
  plugins: [tailwindcss()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    rollupOptions: {
      // 多页构建：index.html 主应用；overlay.html agent 覆盖层；pet.html 桌面宠物。
      // 各页隔离，宠物窗口不引主应用 bundle。
      input: {
        main: "index.html",
        overlay: "overlay.html",
        pet: "pet.html",
      },
      output: {
        manualChunks(id) {
          if (id.includes("node_modules/monaco-editor") || id.includes("node_modules/@monaco-editor")) {
            return "monaco";
          }
          if (id.includes("node_modules/react-markdown") || id.includes("node_modules/remark-") || id.includes("node_modules/rehype-")) {
            return "markdown";
          }
        }
      }
    }
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      react: fileURLToPath(new URL("./node_modules/react", import.meta.url)),
      // 目录别名会绕过 react-dom 的 package exports 条件导出：
      // "react-dom/server" 必须落 browser 版本，否则 CJS server.js 引到
      // server.node.js，浏览器里 util.TextEncoder 不存在，
      // @extend-ai/react-docx 的 renderToString 预构建会直接失败。
      "react-dom/server": fileURLToPath(new URL("./node_modules/react-dom/server.browser.js", import.meta.url)),
      "react-dom": fileURLToPath(new URL("./node_modules/react-dom", import.meta.url))
    },
    dedupe: ["react", "react-dom"]
  },
  server: {
    port: 1420,
    strictPort: true,
    // 本环境 FSEvents 高负载（cargo/rustc 并行 + launchd 每 15min 清 target）下系统性
    // 丢 watcher 事件（实锤 7 次：磁盘新代码、服务旧版）。社区共识：awaitWriteFinish
    // 只合并连写不治丢事件，治丢事件唯一可靠解 = usePolling 轮询兜底（fsevents 全程旁路）。
    // 代价是 CPU：因此必须配 Tauri 官方模板同款 ignored——src-tauri（含 target/ 数万
    // 编译产物）不进轮询面，轮询只扫真实源码。
    watch: {
      ignored: ["**/src-tauri/**"],
      usePolling: true,
      interval: 300,
      awaitWriteFinish: {
        stabilityThreshold: 300,
        pollInterval: 50,
      },
    },
    proxy: {
      "/api": {
        target: "http://127.0.0.1:5100",
        changeOrigin: true,
      },
      // The web preview talks to the Remote Repo Service through Vite instead
      // of calling it cross-origin. Set REMOTE_REPO_SERVICE_URL in the dev
      // environment; production should use VITE_REMOTE_REPO_SERVICE_URL or a
      // same-origin reverse-proxy route.
      "/remote-repo-service": {
        target: process.env.REMOTE_REPO_SERVICE_URL || "http://127.0.0.1:8765",
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/remote-repo-service/, ""),
      },
    },
  }
});
