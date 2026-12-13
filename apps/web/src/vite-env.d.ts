/// <reference types="vite/client" />

declare const __SITE_BUILD_DATE__: string

declare module 'virtual:engine-worker-url' {
  const url: string
  export default url
}
