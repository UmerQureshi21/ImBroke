/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL?: string
  readonly VITE_AUTO_EMAIL?: string
  readonly VITE_AUTO_PASSWORD?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
