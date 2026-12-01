/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_APP_NAME?: string;
  readonly VITE_DEFAULT_SERVER_URL?: string;
  readonly VITE_DEV_PROXY_TARGET?: string;
  readonly VITE_LINUX_DESKTOP_WEBRTC_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
